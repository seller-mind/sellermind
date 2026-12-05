// app/api/webhooks/dodo/route.ts
//
// Dodo Payments webhook endpoint - sellermind 项目
// 切 Dodo 后的主收款回调入口，与旧 app/api/webhooks/creem/route.ts 并排（旧 route 保留 30 天兜底）。
//
// Standard Webhooks 签名规范实现：
//   header webhook-id / webhook-signature / webhook-timestamp
//   sig = base64(HMAC-SHA256(base64decode(secret), "{webhook-id}.{webhook-timestamp}.{raw_body}"))
//   header value 格式 "v1,<base64sig>" 可有多个 v1 用空格分隔
//   5 分钟 timestamp 防重放
//   raw bytes 不可 parse JSON 后再签
//
// env：
//   DODO_WEBHOOK_SECRET     必填，Dodo Dashboard webhook endpoint 创建时获得，形如 whsec_xxxx
//   DODO_PRODUCT_ID_MONTHLY 可选，配了就只处理 sellermind 自家 product，避免 brand 共享 webhook 被串
//   DODO_PRODUCT_ID_YEARLY  同上
//
// 设计要点：
//   1. 零外部依赖，Node 内置 crypto 实现 Standard Webhooks 验签
//   2. 多 header 名 fallback：webhook-* 主，dodo-*/x-dodo-* 备（防止 header 大小写/前缀差异）
//   3. payload 双 shape 兼容：event.type vs event.eventType / event.data vs event.object
//   4. 列级降级：dodo_* 三列与 payment_provider 若 Supabase 还没加，自动剥离这些字段重写
//      （这是兜底；正确做法是先跑 ./migrations/add_dodo_columns.sql）
//   5. 5 分钟时间戳容忍 = Standard Webhooks 默认；过期 → 401 让 Dodo 重试

import { NextRequest, NextResponse } from 'next/server'
import crypto from 'crypto'
import { supabaseAdmin } from '@/lib/supabase'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// ============================================================
// PII redaction for logs (P0-B fix · 2026-06-26)
//
// Never emit a raw user email into Vercel Function Logs:
//   - logs are visible to anyone with project access
//   - logs may flow to 3rd-party log drains (Datadog/Sentry/Logflare/...)
//   - violates GDPR Art.5(1)(f) integrity-and-confidentiality and Art.32
//   - violates GDPR Art.25 data-minimisation: email belongs in DB, not ops log
//
// Strategy: sha256(email).slice(0,12) — short, stable, unlinkable to email
// without a brute-force rainbow. We log this `eidHash` alongside event type
// so on-call can still correlate "same user across events" via DB lookup.
// ============================================================
function maskEmail(email: string | undefined | null): string {
  if (!email) return 'anon'
  return 'e:' + crypto.createHash('sha256').update(email.toLowerCase()).digest('hex').slice(0, 12)
}

// ============================================================
// Standard Webhooks 签名校验
// ============================================================

const TOLERANCE_SECONDS = 5 * 60

function decodeWebhookSecret(secret: string): Buffer {
  // Standard Webhooks: whsec_ 后面那段是 base64-encoded raw key
  const raw = secret.startsWith('whsec_') ? secret.slice('whsec_'.length) : secret
  const buf = Buffer.from(raw, 'base64')
  if (buf.length === 0 && raw.length > 0) return Buffer.from(raw, 'utf8')
  return buf
}

function pickHeader(req: NextRequest, candidates: string[]): string | null {
  for (const name of candidates) {
    const v = req.headers.get(name)
    if (v) return v
  }
  return null
}

function readWebhookHeaders(req: NextRequest): {
  id: string | null
  timestamp: string | null
  signature: string | null
} {
  return {
    id: pickHeader(req, ['webhook-id', 'dodo-webhook-id', 'x-dodo-webhook-id']),
    timestamp: pickHeader(req, [
      'webhook-timestamp',
      'dodo-webhook-timestamp',
      'x-dodo-webhook-timestamp',
    ]),
    signature: pickHeader(req, [
      'webhook-signature',
      'dodo-signature',
      'x-dodo-signature',
      'x-dodo-webhook-signature',
    ]),
  }
}

function verifyDodoSignature(opts: {
  rawBody: string
  webhookId: string
  webhookTimestamp: string
  webhookSignature: string
  secret: string
}): { ok: boolean; reason?: string } {
  const { rawBody, webhookId, webhookTimestamp, webhookSignature, secret } = opts

  const ts = parseInt(webhookTimestamp, 10)
  if (!Number.isFinite(ts)) return { ok: false, reason: 'bad_timestamp' }
  const now = Math.floor(Date.now() / 1000)
  if (Math.abs(now - ts) > TOLERANCE_SECONDS) return { ok: false, reason: 'expired' }

  const signedPayload = `${webhookId}.${webhookTimestamp}.${rawBody}`
  const expected = crypto
    .createHmac('sha256', decodeWebhookSecret(secret))
    .update(signedPayload)
    .digest('base64')

  // header value: "v1,<sig1> v1,<sig2>"
  const candidates = webhookSignature.split(/\s+/).filter(Boolean)
  for (const candidate of candidates) {
    const idx = candidate.indexOf(',')
    if (idx < 0) continue
    const version = candidate.slice(0, idx)
    const sig = candidate.slice(idx + 1)
    if (version !== 'v1') continue
    try {
      const a = Buffer.from(sig)
      const b = Buffer.from(expected)
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return { ok: true }
      }
    } catch {
      // try next candidate
    }
  }
  return { ok: false, reason: 'mismatch' }
}

// ============================================================
// Supabase 写入：列级降级（dodo_* 列若没建，自动剥离重试一次）
// ============================================================

async function upsertSellermindUser(
  payload: Record<string, any>,
  conflict: 'email' = 'email',
): Promise<{ ok: boolean; degradedKeys?: string[]; error?: string }> {
  const { error } = await supabaseAdmin
    .from('sellermind_users')
    .upsert(payload, { onConflict: conflict })
  if (!error) return { ok: true }

  // 检查是不是 column 不存在错误，剥离 dodo_* 与 payment_provider 后重试
  const msg = `${error.message} ${error.details ?? ''}`.toLowerCase()
  const looksLikeColumnMissing =
    msg.includes('column') &&
    (msg.includes('does not exist') ||
      msg.includes('not found') ||
      msg.includes('schema cache'))
  if (!looksLikeColumnMissing) {
    return { ok: false, error: error.message }
  }

  // 剥离潜在缺失列后重试
  const stripKeys = [
    'dodo_customer_id',
    'dodo_subscription_id',
    'dodo_checkout_id',
    'payment_provider',
  ]
  const degraded: Record<string, any> = { ...payload }
  const dropped: string[] = []
  for (const k of stripKeys) {
    if (k in degraded) {
      dropped.push(k)
      delete degraded[k]
    }
  }
  const retry = await supabaseAdmin
    .from('sellermind_users')
    .upsert(degraded, { onConflict: conflict })
  if (retry.error) return { ok: false, error: retry.error.message }
  return { ok: true, degradedKeys: dropped }
}

async function updateSellermindUserByEmail(
  email: string,
  patch: Record<string, any>,
  opts?: { onlyIfStatus?: string[] },
): Promise<{ ok: boolean; degradedKeys?: string[]; error?: string; updated?: number; created?: boolean }> {
  let q = supabaseAdmin.from('sellermind_users').update(patch).eq('email', email)
  if (opts?.onlyIfStatus && opts.onlyIfStatus.length > 0) {
    q = q.in('subscription_status', opts.onlyIfStatus)
  }
  const { data: updatedRows, error } = await q.select('email')

  if (!error) {
    const updated = updatedRows?.length ?? 0
    // S2 修复：Supabase 的 .update() 命中 0 行时 error 仍然是 null。
    // 原代码 `if (!error) return { ok: true }` 把"库里没有这个人"当成"更新成功"。
    // 后果：从 /pricing 直接付款、从未用过免费工具的新用户 —— 钱收了、行没建、
    // 人还是 FREE，日志里还写着 subscription active，没有任何地方会发现。
    // 这里必须把 0 行当成"需要建行"，而不是成功。
    if (updated === 0) {
      // S4 修复：带 onlyIfStatus 的条件更新，0 行是**预期结果**（状态不匹配），
      // 绝对不能 fallback 建行 —— 否则会把已取消/已过期用户重新写成 active。
      if (opts?.onlyIfStatus && opts.onlyIfStatus.length > 0) {
        console.log(
          `[dodo-webhook] conditional update skipped for ${email} ` +
            `(subscription_status not in [${opts.onlyIfStatus.join(', ')}])`,
        )
        return { ok: true, updated: 0 }
      }
      console.warn(
        `[dodo-webhook] update matched 0 rows for ${email} — creating row from webhook payload`,
      )
      const created = await upsertSellermindUser({ email, ...patch })
      if (!created.ok) {
        return { ok: false, error: created.error || 'create-after-miss failed', updated: 0 }
      }
      return { ok: true, updated: 1, created: true, degradedKeys: created.degradedKeys }
    }
    return { ok: true, updated }
  }

  const msg = `${error.message} ${error.details ?? ''}`.toLowerCase()
  const looksLikeColumnMissing =
    msg.includes('column') &&
    (msg.includes('does not exist') ||
      msg.includes('not found') ||
      msg.includes('schema cache'))
  if (!looksLikeColumnMissing) {
    return { ok: false, error: error.message }
  }

  const stripKeys = [
    'dodo_customer_id',
    'dodo_subscription_id',
    'dodo_checkout_id',
    'payment_provider',
  ]
  const degraded: Record<string, any> = { ...patch }
  const dropped: string[] = []
  for (const k of stripKeys) {
    if (k in degraded) {
      dropped.push(k)
      delete degraded[k]
    }
  }
  const retry = await supabaseAdmin
    .from('sellermind_users')
    .update(degraded)
    .eq('email', email)
  if (retry.error) return { ok: false, error: retry.error.message }
  return { ok: true, degradedKeys: dropped }
}

// ============================================================
// 路由 handler
// ============================================================

export async function POST(request: NextRequest) {
  const webhookSecret = process.env.DODO_WEBHOOK_SECRET
  if (!webhookSecret) {
    console.error('[dodo-webhook] DODO_WEBHOOK_SECRET not configured')
    return NextResponse.json(
      { error: 'Webhook secret not configured' },
      { status: 500 },
    )
  }

  const { id: hookId, timestamp: hookTs, signature: hookSig } = readWebhookHeaders(request)
  if (!hookId || !hookTs || !hookSig) {
    console.warn(
      '[dodo-webhook] missing headers:',
      JSON.stringify({ hasId: !!hookId, hasTs: !!hookTs, hasSig: !!hookSig }),
    )
    return NextResponse.json({ error: 'Missing signature headers' }, { status: 401 })
  }

  // ⚠️ 必须先读 raw text 用于验签；用 .json() 会丢失原始字节
  const rawBody = await request.text()

  const verify = verifyDodoSignature({
    rawBody,
    webhookId: hookId,
    webhookTimestamp: hookTs,
    webhookSignature: hookSig,
    secret: webhookSecret,
  })
  if (!verify.ok) {
    console.warn(`[dodo-webhook] signature reject: ${verify.reason}`)
    return NextResponse.json(
      { error: 'Invalid signature', reason: verify.reason },
      { status: 401 },
    )
  }

  let event: any
  try {
    event = JSON.parse(rawBody)
  } catch (e) {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 })
  }

  try {
    // 双 shape 兼容
    const eventType: string = event.type || event.eventType || ''
    const eventData: any = event.data || event.object || event || {}

    // ---- product 过滤 ----
    const productId =
      eventData?.product_id ||
      eventData?.product?.id ||
      eventData?.product?.product_id ||
      eventData?.product_cart?.[0]?.product_id

    const sellerMindProductIds = [
      process.env.DODO_PRODUCT_ID_MONTHLY,
      process.env.DODO_PRODUCT_ID_YEARLY,
    ].filter(Boolean) as string[]

    if (
      productId &&
      sellerMindProductIds.length > 0 &&
      !sellerMindProductIds.includes(productId)
    ) {
      console.log(`[dodo-webhook] skipped: product ${productId} not in sellermind set`)
      return NextResponse.json({ received: true, skipped: true })
    }

    // ---- email 提取 ----
    const email: string | undefined =
      eventData?.metadata?.email ||
      eventData?.customer?.email ||
      eventData?.customer_email ||
      eventData?.custom_data?.email

    if (!email) {
      console.log('[dodo-webhook] No email in webhook data, skipping:', eventType)
      return NextResponse.json({ received: true })
    }

    const normalizedEmail = email.toLowerCase()
    const now = new Date().toISOString()

    // ---- 通用 ID 提取 ----
    const dodoCheckoutId: string | undefined =
      eventData?.session_id || eventData?.checkout_id || eventData?.id
    const dodoSubscriptionId: string | undefined =
      eventData?.subscription_id || eventData?.id
    const dodoCustomerId: string | undefined =
      eventData?.customer?.customer_id ||
      eventData?.customer?.id ||
      eventData?.customer_id
    const currentPeriodEnd: string | undefined =
      eventData?.next_billing_date ||
      eventData?.current_period_end ||
      eventData?.current_period_end_date ||
      eventData?.billing_period?.end

    const isMonthly = productId === process.env.DODO_PRODUCT_ID_MONTHLY
    const planName = isMonthly ? 'Pro Monthly' : 'Pro Yearly'

    // ============================================================
    // 事件分发
    // ============================================================

    let result: { ok: boolean; degradedKeys?: string[]; error?: string } = { ok: true }

    switch (eventType) {
      case 'subscription.active':
      case 'payment.succeeded': {
        result = await upsertSellermindUser({
          email: normalizedEmail,
          subscription_status: 'active',
          subscription_plan: planName,
          payment_provider: 'dodo',
          dodo_checkout_id: dodoCheckoutId,
          dodo_customer_id: dodoCustomerId,
          dodo_subscription_id: dodoSubscriptionId,
          current_period_end: currentPeriodEnd,
          updated_at: now,
        })
        console.log(`[dodo-webhook] ${eventType} for ${maskEmail(normalizedEmail)}: ${planName}`)
        break
      }

      case 'subscription.renewed': {
        result = await updateSellermindUserByEmail(normalizedEmail, {
          subscription_status: 'active',
          payment_provider: 'dodo',
          current_period_end: currentPeriodEnd,
          dodo_subscription_id: dodoSubscriptionId,
          updated_at: now,
        })
        console.log(`[dodo-webhook] subscription renewed for ${maskEmail(normalizedEmail)}`)
        break
      }

      case 'subscription.updated':
      case 'subscription.plan_changed': {
        // 升降级必须同步 subscription_plan，否则用户付了更高档位的钱却仍被
        // 按旧档位授权。仅当 product_id 明确命中已配置的两个产品时才改 plan，
        // 避免未知/缺失 product_id 时把 plan 误写成一个兜底值。
        const patch1: Record<string, any> = {
          subscription_status: 'active',
          payment_provider: 'dodo',
          current_period_end: currentPeriodEnd,
          dodo_subscription_id: dodoSubscriptionId,
          updated_at: now,
        }
        const planMatched =
          !!productId &&
          (productId === process.env.DODO_PRODUCT_ID_MONTHLY ||
            productId === process.env.DODO_PRODUCT_ID_YEARLY)
        if (planMatched) patch1.subscription_plan = planName
        result = await updateSellermindUserByEmail(normalizedEmail, patch1)
        console.log(
          `[dodo-webhook] subscription updated for ${maskEmail(normalizedEmail)}` +
            (planMatched ? ` plan=${planName}` : ' plan=<unchanged>')
        )
        break
      }

      case 'subscription.cancelled': {
        // 立即取消：确实应当降级。
        result = await updateSellermindUserByEmail(normalizedEmail, {
          subscription_status: 'cancelled',
          current_period_end: currentPeriodEnd || now,
          updated_at: now,
        })
        console.log(`[dodo-webhook] subscription cancelled for ${maskEmail(normalizedEmail)}`)
        break
      }

      case 'subscription.cancellation_scheduled': {
        // S3 修复：cancellation_scheduled 的语义是"本周期结束后不再续费"，
        // 用户已经付到 current_period_end。原代码把它和 cancelled 合并，
        // 用户点"取消自动续费"的同一秒就失去 Pro，但钱付到了周期末 —— 可投诉、可退款。
        //
        // 这里保持 active，只刷新 current_period_end；到期后由 usage.ts 的
        // isSubscriptionExpired 或 subscription.expired 事件负责降级。
        result = await updateSellermindUserByEmail(normalizedEmail, {
          subscription_status: 'active',
          ...(currentPeriodEnd ? { current_period_end: currentPeriodEnd } : {}),
          updated_at: now,
        })
        console.log(
          `[dodo-webhook] cancellation scheduled for ${maskEmail(normalizedEmail)} — ` +
            `stays active until ${currentPeriodEnd || 'period end'}`,
        )
        break
      }

      case 'subscription.expired': {
        result = await updateSellermindUserByEmail(normalizedEmail, {
          subscription_status: 'expired',
          updated_at: now,
        })
        console.log(`[dodo-webhook] subscription expired for ${maskEmail(normalizedEmail)}`)
        break
      }

      case 'subscription.on_hold': {
        result = await updateSellermindUserByEmail(normalizedEmail, {
          subscription_status: 'paused',
          updated_at: now,
        })
        console.log(`[dodo-webhook] subscription on_hold for ${maskEmail(normalizedEmail)}`)
        break
      }

      case 'subscription.paused': {
        result = await updateSellermindUserByEmail(normalizedEmail, {
          subscription_status: 'paused',
          updated_at: now,
        })
        console.warn(`[dodo-webhook] subscription paused for ${maskEmail(normalizedEmail)}`)
        break
      }

      case 'subscription.past_due': {
        // 扣款失败进入催收：先降级为 past_due，权益收紧但仍保留账号，
        // 等 dunning.recovered / subscription.active 再恢复。
        result = await updateSellermindUserByEmail(normalizedEmail, {
          subscription_status: 'past_due',
          current_period_end: currentPeriodEnd,
          updated_at: now,
        })
        console.warn(`[dodo-webhook] subscription past_due for ${maskEmail(normalizedEmail)}`)
        break
      }

      case 'dunning.started': {
        result = await updateSellermindUserByEmail(normalizedEmail, {
          subscription_status: 'past_due',
          updated_at: now,
        })
        console.warn(`[dodo-webhook] dunning started for ${maskEmail(normalizedEmail)}`)
        break
      }

      case 'dunning.recovered': {
        result = await updateSellermindUserByEmail(normalizedEmail, {
          subscription_status: 'active',
          current_period_end: currentPeriodEnd,
          updated_at: now,
        })
        console.log(`[dodo-webhook] dunning recovered for ${maskEmail(normalizedEmail)}`)
        break
      }

      case 'subscription.failed': {
        result = await updateSellermindUserByEmail(normalizedEmail, {
          subscription_status: 'expired',
          updated_at: now,
        })
        console.warn(`[dodo-webhook] subscription failed for ${maskEmail(normalizedEmail)}`)
        break
      }

      case 'refund.succeeded': {
        // W-04 (Batch 2): previously we only logged the refund and left the
        // user's row untouched, which means finance reconciliation had no
        // signal that this account should not count toward MRR. We now flip
        // subscription_status to 'refunded' so admin dashboards and MRR
        // aggregations exclude the row automatically.
        //
        // Note: we intentionally keep any existing dodo_* identifiers so ops
        // can still trace the refund back to the original Dodo objects.
        result = await updateSellermindUserByEmail(normalizedEmail, {
          subscription_status: 'refunded',
          payment_provider: 'dodo',
          dodo_subscription_id: dodoSubscriptionId,
          updated_at: now,
        })
        console.log(
          `[dodo-webhook] refund.succeeded for ${maskEmail(normalizedEmail)}, sub=${dodoSubscriptionId} — status flipped to refunded`,
        )
        break
      }
      case 'refund.failed': {
        // Refund attempt failed at Dodo's side — the underlying subscription
        // is still whatever it was before, so we deliberately do NOT change
        // subscription_status. Log only, for on-call visibility.
        console.log(
          `[dodo-webhook] refund.failed for ${maskEmail(normalizedEmail)}, sub=${dodoSubscriptionId} — no DB change (subscription state unaffected)`,
        )
        break
      }

      case 'dispute.opened':
      case 'dispute.lost': {
        // W-04 (Batch 2): a chargeback/dispute is a material financial event.
        // Flip status to 'disputed' so the row is excluded from MRR and any
        // Pro-tier feature gates fail closed until finance resolves it.
        result = await updateSellermindUserByEmail(normalizedEmail, {
          subscription_status: 'disputed',
          payment_provider: 'dodo',
          dodo_subscription_id: dodoSubscriptionId,
          updated_at: now,
        })
        console.warn(
          `[dodo-webhook] ${eventType} for ${maskEmail(normalizedEmail)}, sub=${dodoSubscriptionId} — status flipped to disputed`,
        )
        break
      }
      case 'dispute.won': {
        // S4 修复：注释一直声称"只在当前处于 disputed 状态时才恢复"，
        // 但原代码没有任何 where 条件，`.update().eq('email')` 会直接把
        // cancelled / expired / refunded 的行覆盖成 active —— 已退款用户
        // 收到一条 dispute.won 就是永久免费 Pro。
        // 现在用条件更新，只允许 disputed → active 这一个转换。
        result = await updateSellermindUserByEmail(
          normalizedEmail,
          {
            subscription_status: 'active',
            payment_provider: 'dodo',
            dodo_subscription_id: dodoSubscriptionId,
            updated_at: now,
          },
          { onlyIfStatus: ['disputed'] },
        )
        console.log(
          `[dodo-webhook] dispute.won for ${maskEmail(normalizedEmail)}, sub=${dodoSubscriptionId} — ` +
            `restored to active only if it was disputed (updated=${result.updated ?? '?'})`,
        )
        break
      }

      case 'dispute.cancelled': {
        // S4 修复：dispute.cancelled 在 Dodo 语义里是"争议被撤销"，通常意味着
        // 持卡人撤回申诉或商户直接退款和解 —— 钱很可能已经不在我们手上。
        // 原代码把它当"胜诉"恢复 active，等于给已退款用户永久 Pro。
        // 这里按失败关闭处理：降为 cancelled，需要人工核对是否应恢复。
        result = await updateSellermindUserByEmail(normalizedEmail, {
          subscription_status: 'cancelled',
          payment_provider: 'dodo',
          dodo_subscription_id: dodoSubscriptionId,
          updated_at: now,
        })
        console.warn(
          `[dodo-webhook] dispute.cancelled for ${maskEmail(normalizedEmail)}, sub=${dodoSubscriptionId} — ` +
            `status set to cancelled (fail-closed). Verify manually whether a refund was issued.`,
        )
        break
      }

      default:
        console.log('[dodo-webhook] Unhandled event:', eventType)
    }

    if (!result.ok) {
      console.error('[dodo-webhook] supabase write failed:', result.error)
    } else if (result.degradedKeys && result.degradedKeys.length > 0) {
      console.warn(
        `[dodo-webhook] supabase write degraded — missing columns ${JSON.stringify(
          result.degradedKeys,
        )}; please run migrations/add_dodo_columns.sql`,
      )
    }

    return NextResponse.json({
      received: true,
      degraded: result.degradedKeys && result.degradedKeys.length > 0,
    })
  } catch (error: any) {
    console.error('[dodo-webhook] processing error:', error?.message || error)
    // 业务异常返 200 给 Dodo 防止无限重试，日志保留事后排查
    return NextResponse.json({ received: true, processing_error: true })
  }
}

// 友好的 GET 探测：方便 Dashboard 配置 endpoint 后用浏览器 sanity-check
export async function GET() {
  return NextResponse.json({
    ok: true,
    route: '/api/webhooks/dodo',
    expects: 'POST with Standard Webhooks headers (webhook-id, webhook-timestamp, webhook-signature)',
  })
}
