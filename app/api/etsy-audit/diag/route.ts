/**
 * TEMPORARY diagnostic endpoint — delete after use.
 * Reports why the Upstash REST calls are failing (the audit + pdf endpoints
 * both fail-closed, so the caller cannot tell "quota full" from "Upstash down").
 *
 * Gated by a throwaway key so it is not world-readable while it exists.
 */

import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const GATE = "diag-7f3a91c2";

export async function GET(req: Request) {
  if (new URL(req.url).searchParams.get("k") !== GATE) {
    return NextResponse.json({ ok: false }, { status: 404 });
  }

  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;

  const out: Record<string, unknown> = {
    configured: Boolean(url && token),
    tokenLen: token ? token.length : 0,
    urlLen: url ? url.length : 0,
  };
  if (!url || !token) return NextResponse.json(out);

  const base = url.replace(/\/$/, "");

  // 1) single command
  const t0 = Date.now();
  try {
    const res = await fetch(`${base}/ping`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(6_000),
    });
    out.pingStatus = res.status;
    out.pingBody = (await res.text()).slice(0, 200);
  } catch (e) {
    out.pingError = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  }
  out.pingMs = Date.now() - t0;

  // 2) pipeline (exactly the shape the limiter uses)
  const t1 = Date.now();
  try {
    const res = await fetch(`${base}/pipeline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([["PING"], ["SET", "sm_etsy:diag", "1", "EX", "60"]]),
      signal: AbortSignal.timeout(6_000),
    });
    out.pipeStatus = res.status;
    out.pipeBody = (await res.text()).slice(0, 300);
  } catch (e) {
    out.pipeError = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  }
  out.pipeMs = Date.now() - t1;

  // 3) current counters (read-only)
  const t2 = Date.now();
  try {
    const day = new Date().toISOString().slice(0, 10);
    const res = await fetch(`${base}/pipeline`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([["GET", `sm_etsy:global:${day}`]]),
      signal: AbortSignal.timeout(6_000),
    });
    out.globalCounterStatus = res.status;
    out.globalCounterBody = (await res.text()).slice(0, 200);
  } catch (e) {
    out.globalCounterError = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  }
  out.counterMs = Date.now() - t2;


  // 4) Cloudflare pg-ratelimit reachability (candidate replacement backend)
  const t3 = Date.now();
  try {
    const res = await fetch("https://pg-ratelimit.haimozhouqiu.workers.dev/health", {
      signal: AbortSignal.timeout(6_000),
    });
    out.pgStatus = res.status;
    out.pgBody = (await res.text()).slice(0, 200);
  } catch (e) {
    out.pgError = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
  }
  out.pgMs = Date.now() - t3;

  return NextResponse.json(out);
}
