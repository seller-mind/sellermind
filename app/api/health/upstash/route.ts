/**
 * Keeps the free Upstash Redis instance alive.
 *
 * Upstash deletes free databases after 14 days without commands. That is
 * exactly how the previous instance (trusty-polecat-106618.upstash.io) died
 * in Oct 2026 — and because the Etsy limiter is fail-closed, that silently
 * took the whole checker offline for a month without anyone noticing.
 *
 * Vercel Cron hits this once a day. A single PING costs one command against
 * the 10k/day free quota, so this is effectively free.
 *
 * Public on purpose: it leaks nothing (no keys, no counts) and needs no gate.
 */

import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!url || !token) {
    return NextResponse.json(
      { ok: false, reason: "upstash_not_configured" },
      { status: 503 }
    );
  }

  try {
    const res = await fetch(`${url.replace(/\/$/, "")}/ping`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5_000),
    });
    // S11 修复：原代码把 Upstash 响应体前 100 字符直接回给匿名调用者。
    // 失败时 Upstash 的响应体可能带内部主机名/项目标识，属于信息泄露。
    // 对外只回 ok 布尔 + 时间戳；上游细节只写日志。
    if (!res.ok) {
      const upstreamBody = (await res.text()).slice(0, 200);
      console.error(
        `[health/upstash] ping failed status=${res.status} body=${upstreamBody}`,
      );
    }
    return NextResponse.json(
      { ok: res.ok, ts: new Date().toISOString() },
      { status: res.ok ? 200 : 503 }
    );
  } catch (e) {
    // 同上：DNS/连接类错误消息会带出 Redis 主机名
    // （如 "getaddrinfo ENOTFOUND xxx.upstash.io"），不能回给调用方。
    console.error(
      `[health/upstash] ping threw: ${
        e instanceof Error ? `${e.name}: ${e.message}` : String(e)
      }`,
    );
    return NextResponse.json(
      { ok: false, ts: new Date().toISOString() },
      { status: 503 }
    );
  }
}
