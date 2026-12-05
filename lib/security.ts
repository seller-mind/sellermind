/**
 * Unified security gate for SellerMind AI routes.
 * Applied BEFORE checkAndIncrementUsage(email) in every API route that hits DeepSeek.
 *
 * Defense layers (in order, cheapest first):
 *   1. Abuse detection — block known bot User-Agents and empty UA
 *   2. Per-IP rate limit (in-memory, 10 req/min) — defends single instance
 *   3. Global daily cap (Supabase-backed) — last line: caps total DeepSeek spend
 *      Falls back to in-memory counter if Supabase table not yet provisioned.
 *
 * After this gate passes, the route still calls checkAndIncrementUsage(email)
 * which enforces the per-user freemium quota (3/month default).
 */

import { NextResponse } from "next/server";
import { supabaseAdmin } from "./supabase";

// ----- Tunables (env-overridable) -----
const RATE_LIMIT_PER_MIN = Number(process.env.SECURITY_RATE_LIMIT_PER_MIN) || 10;
const GLOBAL_DAILY_CAP = Number(process.env.SECURITY_GLOBAL_DAILY_CAP) || 1000;

// ----- In-memory state (per Vercel function instance) -----
const rateLimitMap = new Map<string, { count: number; resetTime: number }>();
let globalDailyCounter: { date: string; count: number } = { date: "", count: 0 };

// ----- Abuse heuristics -----
const BLOCKED_UA_PATTERNS: RegExp[] = [
  /python-requests/i,
  /curl\//i,
  /wget/i,
  /go-http-client/i,
  /headlesschrome/i,
  /phantomjs/i,
  /scrapy/i,
  /^bot/i,
  /(crawler|spider|scraper)\b/i,
  /libwww-perl/i,
  /httpclient/i,
  /okhttp/i,
];

export interface SecurityCheckResult {
  blocked: NextResponse | null;
  remaining?: number;
}

function detectAbuse(req: Request): { abuse: boolean; reason?: string } {
  const ua = req.headers.get("user-agent") || "";
  if (!ua) return { abuse: true, reason: "Missing User-Agent" };
  for (const p of BLOCKED_UA_PATTERNS) {
    if (p.test(ua)) return { abuse: true, reason: "Automated client blocked" };
  }
  return { abuse: false };
}

function checkRateLimit(ip: string): {
  allowed: boolean;
  remaining: number;
  resetIn: number;
} {
  const now = Date.now();
  const limit = rateLimitMap.get(ip);
  if (!limit || now > limit.resetTime) {
    rateLimitMap.set(ip, { count: 1, resetTime: now + 60_000 });
    return { allowed: true, remaining: RATE_LIMIT_PER_MIN - 1, resetIn: 60 };
  }
  if (limit.count >= RATE_LIMIT_PER_MIN) {
    return {
      allowed: false,
      remaining: 0,
      resetIn: Math.ceil((limit.resetTime - now) / 1000),
    };
  }
  limit.count++;
  return {
    allowed: true,
    remaining: RATE_LIMIT_PER_MIN - limit.count,
    resetIn: Math.ceil((limit.resetTime - now) / 1000),
  };
}

/**
 * S7 修复：原子自增。
 *
 * 原实现是「读 count → 写 count+1」，并发 N 个请求读到同一个值，各自写回
 * 同一个 dbCount+1，计数只涨 1。GLOBAL_DAILY_CAP 是限制总 DeepSeek 花费的
 * 最后一道线，在并发下被直接打穿 —— 与 #175 成本防护要求冲突。
 *
 * Supabase 的 PostgREST 不支持 `set count = count + 1` 这种表达式，也没有
 * 现成的 rpc，所以这里用 compare-and-swap：只有 count 仍等于读到的值时
 * 才写入 current+1，0 行就说明被并发抢先，重试。不需要改表结构。
 */
async function bumpGlobalCounter(
  today: string
): Promise<{ ok: boolean; count?: number }> {
  const MAX_CAS_ATTEMPTS = 5

  for (let attempt = 0; attempt < MAX_CAS_ATTEMPTS; attempt++) {
    const { data, error } = await supabaseAdmin
      .from("sellermind_global_usage")
      .select("count")
      .eq("day", today)
      .maybeSingle()

    if (error) return { ok: false }

    if (!data) {
      // 当天第一次。并发下可能撞唯一约束（23505），撞了就重试走 update 分支。
      const { error: insErr } = await supabaseAdmin
        .from("sellermind_global_usage")
        .insert({ day: today, count: 1 })
      if (!insErr) return { ok: true, count: 1 }
      if (insErr.code === "23505") continue
      return { ok: false }
    }

    const current = Number(data.count) || 0
    const { data: updated, error: upErr } = await supabaseAdmin
      .from("sellermind_global_usage")
      .update({ count: current + 1 })
      .eq("day", today)
      .eq("count", current)
      .select("count")

    if (upErr) return { ok: false }
    if (updated && updated.length > 0) return { ok: true, count: current + 1 }
    // 0 行 = 被其他实例抢先改了，重读重试
  }

  // CAS 连续失败说明热点争用，交给调用方降级到内存计数
  return { ok: false }
}

async function checkGlobalDailyCap(): Promise<{
  allowed: boolean;
  remaining: number;
}> {
  const today = new Date().toISOString().slice(0, 10);
  if (globalDailyCounter.date !== today) {
    globalDailyCounter = { date: today, count: 0 };
  }
  globalDailyCounter.count++;

  // Best-effort Supabase persistence. If the table doesn't exist yet
  // (migration not applied), we silently fall back to in-memory only.
  try {
    const bumped = await bumpGlobalCounter(today);
    if (bumped.ok && typeof bumped.count === "number") {
      if (bumped.count > GLOBAL_DAILY_CAP) {
        return { allowed: false, remaining: 0 };
      }
      return { allowed: true, remaining: GLOBAL_DAILY_CAP - bumped.count };
    }
  } catch {
    // Supabase unreachable or table missing — degrade to in-memory cap
  }

  if (globalDailyCounter.count > GLOBAL_DAILY_CAP) {
    return { allowed: false, remaining: 0 };
  }
  return {
    allowed: true,
    remaining: GLOBAL_DAILY_CAP - globalDailyCounter.count,
  };
}

/**
 * Pre-usage security gate. Call at the top of any AI route, BEFORE
 * checkAndIncrementUsage(email). Returns null if all checks pass; otherwise
 * returns a NextResponse the caller must return immediately.
 */
export async function applyPreUsageChecks(
  req: Request
): Promise<NextResponse | null> {
  // 1. Abuse detection (cheapest first, no I/O)
  const abuse = detectAbuse(req);
  if (abuse.abuse) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "FORBIDDEN",
          message: abuse.reason || "Request blocked.",
        },
      },
      { status: 403 }
    );
  }

  // 2. Per-IP rate limit (in-memory)
  // S7 修复：原代码取 X-Forwarded-For 的**第一个**值。客户端完全可以自带
  // `X-Forwarded-For: 1.2.3.4`，若平台是追加而非覆盖，首值就是攻击者自己写的，
  // 每 IP 10 req/min 直接失效。现在优先用 x-real-ip（Vercel 边缘写入，客户端
  // 不可覆盖），退而取 XFF 的**最后一个**值（最靠近我们的代理追加的那段）。
  const realIp = req.headers.get("x-real-ip")?.trim();
  const xffLast = req
    .headers.get("x-forwarded-for")
    ?.split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .pop();
  const ip = realIp || xffLast || "anonymous";
  const rl = checkRateLimit(ip);
  if (!rl.allowed) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "RATE_LIMIT_EXCEEDED",
          message: `Too many requests. Please wait ${rl.resetIn} seconds.`,
          retry_after_seconds: rl.resetIn,
        },
      },
      {
        status: 429,
        headers: {
          "Retry-After": String(rl.resetIn),
          "X-RateLimit-Limit": String(RATE_LIMIT_PER_MIN),
          "X-RateLimit-Remaining": "0",
          "X-RateLimit-Reset": String(rl.resetIn),
        },
      }
    );
  }

  // 3. Global daily cap (Supabase-persisted, last line of defense
  //    against catastrophic DeepSeek balance drain)
  const gcap = await checkGlobalDailyCap();
  if (!gcap.allowed) {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "SERVICE_THROTTLED",
          message:
            "We've hit today's service capacity to protect availability. " +
            "Please try again tomorrow.",
        },
      },
      { status: 503, headers: { "Retry-After": "3600" } }
    );
  }

  return null;
}

/**
 * Standard freemium-exceeded response for routes that call
 * checkAndIncrementUsage(email) directly.
 */
export function buildLimitExceededResponse(
  isSubscribed: boolean
): NextResponse {
  return NextResponse.json(
    {
      success: false,
      error: {
        code: isSubscribed ? "SUBSCRIPTION_EXPIRED" : "LIMIT_EXCEEDED",
        message: isSubscribed
          ? "Your subscription has expired. Please renew to continue."
          : "You've used your 3 free uses this month. Upgrade to Pro for unlimited access.",
        upgradeUrl: "/pricing",
      },
    },
    { status: 403 }
  );
}
