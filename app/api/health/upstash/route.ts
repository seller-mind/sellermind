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
    const body = (await res.text()).slice(0, 100);
    return NextResponse.json(
      { ok: res.ok, status: res.status, body, ts: new Date().toISOString() },
      { status: res.ok ? 200 : 503 }
    );
  } catch (e) {
    return NextResponse.json(
      {
        ok: false,
        error: e instanceof Error ? `${e.name}: ${e.message}` : String(e),
        ts: new Date().toISOString(),
      },
      { status: 503 }
    );
  }
}
