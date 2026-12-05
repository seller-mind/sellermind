import { supabaseAdmin } from './supabase'

const FREE_LIMIT = 3

// S1 修复（第一部分）：身份串校验。
//
// 这个系统的"用户身份"就是前端 localStorage 里的一个 email 字符串，服务端
// 无法验证归属 —— 换一个 email 就是一个全新的"3 次免费"用户，填别人的付费
// email 就直接拿到 unlimited。彻底修需要 magic-link 或签名 cookie，属产品
// 级改动（涉及前端流程 + 邮件通道），不在本次范围。
//
// 但原代码有两处可以立刻堵死、且零风险：
//   1. email 为空串时会被当成合法用户，落一行 email='' 的共享记录 ——
//      所有人共用它的 3 次额度，一个人用完全站 403。
//   2. email 长度无上限，可以把超长串写进 DB 主键。
//
// 剩下的"换 email 刷额度"由全局限额兜住（lib/security.ts 的
// GLOBAL_DAILY_CAP，S7 已改成原子自增），单日总花费被硬性封顶。
const MAX_EMAIL_LEN = 254 // RFC 5321 上限
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const e = raw.trim().toLowerCase()
  if (e.length === 0 || e.length > MAX_EMAIL_LEN) return null
  if (!EMAIL_RE.test(e)) return null
  return e
}

interface UsageData {
  monthly_count: number
  monthly_reset_date: string
  total_lifetime_count: number
  subscription_status: string
}

function getDefaultUsage(): UsageData {
  const now = new Date()
  return {
    monthly_count: 0,
    monthly_reset_date: new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString(),
    total_lifetime_count: 0,
    subscription_status: 'free',
  }
}

function isMonthExpired(resetDate: string): boolean {
  return new Date() >= new Date(resetDate)
}

/**
 * 订阅是否已过期。
 *
 * S5 修复：闸门原先只看 subscription_status === 'active'，从不比较 current_period_end，
 * 一旦漏掉一次 subscription.expired webhook（webhook 重试耗尽 / KV 写失败），
 * 该用户就是永久 Pro，没有任何兜底。
 *
 * current_period_end 为空时不判过期：历史 Creem 行可能没写这个字段，
 * 误判会把真实付费用户踢下线。这种情况走全局日限额兜底。
 */
function isSubscriptionExpired(currentPeriodEnd: string | null | undefined): boolean {
  if (!currentPeriodEnd) return false
  const end = new Date(currentPeriodEnd)
  if (Number.isNaN(end.getTime())) return false
  return end < new Date()
}

export async function checkAndIncrementUsage(rawEmail: string): Promise<{
  allowed: boolean
  remaining: number
  totalUsed: number
  isSubscribed: boolean
}> {
  // S1 修复：非法/空 email 直接拒绝，绝不建行。
  // 原代码只判 `!email`，格式随便、长度无限；空串虽然被挡，但
  // " " 这种只有空格的会通过 trim 前判断落进 DB。
  const email = normalizeEmail(rawEmail)
  if (!email) {
    return { allowed: false, remaining: 0, totalUsed: 0, isSubscribed: false }
  }

  try {
    const { data: user, error } = await supabaseAdmin
      .from('sellermind_users')
      .select('*')
      .eq('email', email)
      .single()

    // S6 修复：只有"0 行"(PGRST116) 才算新用户。Supabase 超时 / 5xx / 同 email 多行
    // 时 .single() 同样返回 error，原代码把这两种情况混为一谈，走 upsert 覆盖已有行
    // → 付费用户被改成 free、total_lifetime_count 从 N 清成 1。
    if (error && error.code !== 'PGRST116') {
      throw new Error(`[usage] lookup failed: ${error.code || ''} ${error.message}`)
    }

    if (!user) {
      // New user - create record
      const newUsage = getDefaultUsage()
      newUsage.monthly_count = 1
      newUsage.total_lifetime_count = 1

      // 不写 subscription_status：upsert 的 payload 只更新列出的字段，
      // 一旦带上 'free' 就会把并发创建的付费行覆盖掉。
      await supabaseAdmin
        .from('sellermind_users')
        .upsert({
          email,
          monthly_count: newUsage.monthly_count,
          monthly_reset_date: newUsage.monthly_reset_date,
          total_lifetime_count: newUsage.total_lifetime_count,
        }, { onConflict: 'email' })

      return {
        allowed: true,
        remaining: FREE_LIMIT - 1,
        totalUsed: 1,
        isSubscribed: false,
      }
    }

    // Subscribed user = unlimited
    // S5 修复：必须同时未过期，否则漏掉一次 subscription.expired 就是永久 Pro。
    if (user.subscription_status === 'active' && !isSubscriptionExpired(user.current_period_end)) {
      return { allowed: true, remaining: -1, totalUsed: -1, isSubscribed: true }
    }

    // Check if monthly reset needed
    let monthlyCount = user.monthly_count || 0
    let resetDate = user.monthly_reset_date

    if (isMonthExpired(resetDate)) {
      monthlyCount = 0
      const now = new Date()
      resetDate = new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString()
    }

    // Check limit
    if (monthlyCount >= FREE_LIMIT) {
      return {
        allowed: false,
        remaining: 0,
        totalUsed: monthlyCount,
        isSubscribed: false,
      }
    }

    // Increment usage
    const newMonthlyCount = monthlyCount + 1
    const newTotalCount = (user.total_lifetime_count || 0) + 1

    await supabaseAdmin
      .from('sellermind_users')
      .update({
        monthly_count: newMonthlyCount,
        monthly_reset_date: resetDate,
        total_lifetime_count: newTotalCount,
        updated_at: new Date().toISOString(),
      })
      .eq('email', email)

    return {
      allowed: true,
      remaining: FREE_LIMIT - newMonthlyCount,
      totalUsed: newMonthlyCount,
      isSubscribed: false,
    }
  } catch (error) {
    console.error('Usage check error:', error)
    // On error, allow usage to avoid blocking users
    return { allowed: true, remaining: -1, totalUsed: 0, isSubscribed: false }
  }
}

export async function getUsageInfo(rawEmail: string): Promise<{
  remaining: number
  totalUsed: number
  isSubscribed: boolean
  freeLimit: number
}> {
  // S1 修复：与 checkAndIncrementUsage 一致地做身份串校验/小写化。
  //
  // 2026-12-05 线上复测补漏：非法身份串这里原先返回 remaining: FREE_LIMIT（3），
  // 而 checkAndIncrementUsage 对同样的串返回 allowed:false / remaining:0 ——
  // 前端会显示"还剩 3 次"，用户点三次全部 403。两处必须一致，按不可用处理。
  const email = normalizeEmail(rawEmail)
  if (!email) {
    return { remaining: 0, totalUsed: 0, isSubscribed: false, freeLimit: FREE_LIMIT }
  }

  try {
    const { data: user, error } = await supabaseAdmin
      .from('sellermind_users')
      .select('*')
      .eq('email', email)
      .single()

    if (error && error.code !== 'PGRST116') {
      throw new Error(`[usage] getUsageInfo lookup failed: ${error.code || ''} ${error.message}`)
    }
    if (!user) {
      return { remaining: FREE_LIMIT, totalUsed: 0, isSubscribed: false, freeLimit: FREE_LIMIT }
    }

    if (user.subscription_status === 'active' && !isSubscriptionExpired(user.current_period_end)) {
      return { remaining: -1, totalUsed: -1, isSubscribed: true, freeLimit: FREE_LIMIT }
    }

    let monthlyCount = user.monthly_count || 0
    if (isMonthExpired(user.monthly_reset_date)) {
      monthlyCount = 0
    }

    return {
      remaining: Math.max(0, FREE_LIMIT - monthlyCount),
      totalUsed: monthlyCount,
      isSubscribed: false,
      freeLimit: FREE_LIMIT,
    }
  } catch (error) {
    console.error('Get usage info error:', error)
    return { remaining: -1, totalUsed: 0, isSubscribed: false, freeLimit: FREE_LIMIT }
  }
}

export async function getSubscriptionStatus(rawEmail: string): Promise<{
  isSubscribed: boolean
  plan?: string
  currentPeriodEnd?: string
}> {
  const email = normalizeEmail(rawEmail)
  if (!email) return { isSubscribed: false }

  try {
    const { data: user } = await supabaseAdmin
      .from('sellermind_users')
      .select('subscription_status, subscription_plan, current_period_end')
      .eq('email', email)
      .single()

    if (!user || user.subscription_status !== 'active') {
      return { isSubscribed: false }
    }

    // Check if subscription has expired
    if (user.current_period_end && new Date(user.current_period_end) < new Date()) {
      // Subscription period ended, but status might not be updated yet
      return { isSubscribed: false }
    }

    return {
      isSubscribed: true,
      plan: user.subscription_plan,
      currentPeriodEnd: user.current_period_end,
    }
  } catch {
    return { isSubscribed: false }
  }
}

// ============================================================
// Payment-provider 兼容辅助（2026-06-15 Dodo 迁移）
//
// 历史：所有用户解析靠 `email`（webhook 入库时带 email，前端 localStorage 也按 email 跟踪）。
// Dodo 切换后：webhook 给的 customer_id 是 Dodo 自家的 cus_xxx；旧 Creem 老订阅 30 天兜底窗口内
// 仍可能有事件带 Creem 的 cus_xxx 反查（极少数情况，如手动退款对账）。
//
// 设计：以下函数严格按"先 dodo_customer_id，再 creem_customer_id"的顺序回查用户。
// 业务主链路（usage.ts 上方的 checkAndIncrementUsage / getUsageInfo / getSubscriptionStatus）
// 仍走 email；这些 helper 仅在运营/退款排障时按 customer_id 反查会用到。
// ============================================================

export interface UserRow {
  email: string
  subscription_status: string | null
  subscription_plan: string | null
  current_period_end: string | null
  payment_provider?: string | null
  dodo_customer_id?: string | null
  creem_customer_id?: string | null
  [k: string]: unknown
}

/**
 * 按 customer_id 回查 sellermind_users。先按 dodo_customer_id 命中，
 * 再 fallback 到 creem_customer_id（30 天兜底窗口内仍可能命中）。
 * 列若不存在（migration 未跑），自动跳过那一步而不抛异常。
 */
export async function resolveUserByCustomerId(
  customerId: string,
): Promise<UserRow | null> {
  if (!customerId) return null
  // 先 Dodo
  try {
    const { data, error } = await supabaseAdmin
      .from('sellermind_users')
      .select('*')
      .eq('dodo_customer_id', customerId)
      .maybeSingle()
    if (!error && data) return data as UserRow
  } catch {
    // dodo_customer_id 列还没加（migration 未跑）；安静降级
  }
  // 再 Creem
  try {
    const { data, error } = await supabaseAdmin
      .from('sellermind_users')
      .select('*')
      .eq('creem_customer_id', customerId)
      .maybeSingle()
    if (!error && data) return data as UserRow
  } catch {
    // creem 列向来在；理论不会进这里
  }
  return null
}

/**
 * 按 email 回查并附带支付渠道信息。
 * 优先返回 dodo_customer_id，次之 creem_customer_id；payment_provider 优先取行内字段，
 * 缺失时按 customer_id 哪一边有值反推（dodo > creem > unknown）。
 */
export async function getCustomerLinkByEmail(email: string): Promise<{
  dodoCustomerId: string | null
  creemCustomerId: string | null
  preferredCustomerId: string | null
  paymentProvider: 'dodo' | 'creem' | 'unknown'
}> {
  const empty = {
    dodoCustomerId: null,
    creemCustomerId: null,
    preferredCustomerId: null,
    paymentProvider: 'unknown' as const,
  }
  if (!email) return empty
  const normalized = normalizeEmail(email)
  if (!normalized) return empty
  const { data: user } = await supabaseAdmin
    .from('sellermind_users')
    .select('*')
    .eq('email', normalized)
    .maybeSingle()
  if (!user) return empty

  const dodoCustomerId =
    typeof (user as Record<string, unknown>).dodo_customer_id === 'string'
      ? ((user as Record<string, unknown>).dodo_customer_id as string)
      : null
  const creemCustomerId =
    typeof (user as Record<string, unknown>).creem_customer_id === 'string'
      ? ((user as Record<string, unknown>).creem_customer_id as string)
      : null
  const declaredProviderRaw = (user as Record<string, unknown>).payment_provider
  const declaredProvider =
    typeof declaredProviderRaw === 'string' ? declaredProviderRaw : null

  let provider: 'dodo' | 'creem' | 'unknown' = 'unknown'
  if (declaredProvider === 'dodo' || declaredProvider === 'creem') {
    provider = declaredProvider
  } else if (dodoCustomerId) {
    provider = 'dodo'
  } else if (creemCustomerId) {
    provider = 'creem'
  }

  return {
    dodoCustomerId,
    creemCustomerId,
    preferredCustomerId: dodoCustomerId || creemCustomerId,
    paymentProvider: provider,
  }
}

