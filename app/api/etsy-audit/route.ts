/**
 * SM Free Etsy SEO Checker — /api/etsy-audit POST handler.
 *
 * MODE: manual input (switched 2026-12-02).
 *
 * History: this route used to take an Etsy listing URL and fetch it server-side.
 * That path died permanently — Etsy fronts every listing with DataDome SaaS
 * anti-bot, which blocks all cloud egress (Vercel / Cloudflare Workers / AWS /
 * GCP alike; UA spoofing does not help). Confirmed 2026-06-30 via cf_ray logs.
 * Etsy's own v3 API would be the legitimate route, but Etsy closed mainland-China
 * developer signup in 2021-04 and has since removed China from the phone-country
 * list entirely.
 *
 * So: users paste their title / tags / description, we score that. No network
 * fetch, no anti-bot problem, and it works for drafts and listings that are not
 * public yet.
 *
 * Pipeline:
 *   1. Parse + validate body { title, tags, description, imageCount?, altCoverage? }
 *   2. Build an EtsyListingSnapshot from the user input (pure, no I/O)
 *   3. Three-layer rate limit (Upstash, fail-closed)
 *   4. Groq call (6s timeout, json_object response_format)
 *   5. Sanitize + clamp response → AuditResult
 *   6. Return success (no cache — every submission is unique user content)
 *
 * Security headers: no-store + CORS thesellermind.com whitelist.
 */

import { NextResponse } from "next/server";
import OpenAI from "openai";
import {
  checkEtsyRateLimit,
  extractClientIp,
  rateLimitBody,
  rollbackForIp,
} from "@/lib/etsy-rate-limit";
import {
  ETSY_AUDIT_SYSTEM_PROMPT,
  buildEtsyUserPrompt,
  sanitizeAuditResult,
} from "@/lib/etsy-prompt";
import type {
  AuditApiResponse,
  AuditResult,
  EtsyListingSnapshot,
} from "@/lib/etsy-types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const GROQ_TIMEOUT_MS = 10_000;
// Groq retired meta-llama/llama-4-scout-17b-16e-instruct for free/developer
// tiers on 2026-07-17 (calls now return 404 model_not_found). Groq names
// openai/gpt-oss-120b as the replacement. It is a reasoning model, so we pin
// reasoning_effort to "low": the scoring task is structured extraction, not
// deep reasoning, and reasoning tokens are billed as output.
const MODEL = "openai/gpt-oss-120b";
const REASONING_EFFORT = "low" as const;

const ALLOWED_ORIGINS = new Set([
  "https://thesellermind.com",
  "https://www.thesellermind.com",
]);

// ---- input bounds ----
const TITLE_MIN = 3;
const TITLE_MAX = 500;
const DESC_MIN = 10;
const DESC_MAX = 5_000;
const TAGS_MAX = 20;
const TAG_LEN_MAX = 80;
const IMAGE_COUNT_MAX = 20;

// ============ Helpers ============

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin") || "";
  if (ALLOWED_ORIGINS.has(origin)) {
    return {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
      "Access-Control-Max-Age": "600",
      Vary: "Origin",
    };
  }
  return { Vary: "Origin" };
}

function jsonResponse(
  body: AuditApiResponse,
  status: number,
  req: Request,
  extraHeaders: Record<string, string> = {}
) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      ...corsHeaders(req),
      ...extraHeaders,
    },
  });
}

// Anonymised log line (no title, no IP, no description).
function logAudit(payload: {
  status: number;
  parse_quality?: string;
  total_score?: number;
  grade?: string;
  cost_usd?: number;
  latency_ms: number;
  rate_limited?: string;
  title_len?: number;
  tag_count?: number;
  desc_len?: number;
}) {
  try {
    console.log(
      JSON.stringify({
        etsy_audit_log: true,
        ts: Date.now(),
        mode: "manual",
        ...payload,
      })
    );
  } catch {
    /* never throw from a logger */
  }
}

function badInput(
  req: Request,
  message: string,
  t0: number,
  extra: Record<string, unknown> = {}
) {
  logAudit({ status: 400, latency_ms: Date.now() - t0, ...extra });
  return jsonResponse(
    { success: false, error: { code: "INVALID_INPUT", message } },
    400,
    req
  );
}

/** Accepts an array of strings, or a newline / comma separated string. */
function normalizeTags(raw: unknown): string[] {
  let parts: string[] = [];
  if (Array.isArray(raw)) {
    parts = raw.filter((t): t is string => typeof t === "string");
  } else if (typeof raw === "string") {
    parts = raw.split(/[\n,]+/);
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const t = p.trim().replace(/^#/, "").trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t.slice(0, TAG_LEN_MAX));
    if (out.length === TAGS_MAX) break;
  }
  return out;
}

function optionalNumber(v: unknown, lo: number, hi: number): number | null {
  if (typeof v === "number" && Number.isFinite(v)) {
    return Math.max(lo, Math.min(hi, v));
  }
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v);
    if (Number.isFinite(n)) return Math.max(lo, Math.min(hi, n));
  }
  return null;
}

// ============ Handlers ============

export async function OPTIONS(req: Request) {
  return new NextResponse(null, {
    status: 204,
    headers: corsHeaders(req),
  });
}

export async function GET(req: Request) {
  // Anti-enumeration / debug surface — return 405.
  return jsonResponse(
    {
      success: false,
      error: { code: "INVALID_INPUT", message: "Method not allowed. Use POST." },
    },
    405,
    req,
    { Allow: "POST, OPTIONS" }
  );
}

export async function POST(req: Request) {
  const t0 = Date.now();
  let body: Record<string, unknown>;

  // ---- 1. body parse ----
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    logAudit({ status: 400, latency_ms: Date.now() - t0 });
    return jsonResponse(
      { success: false, error: { code: "INVALID_JSON", message: "Body must be valid JSON." } },
      400,
      req
    );
  }

  // ---- 2. validate manual input ----
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const description =
    typeof body.description === "string" ? body.description.trim() : "";
  const tags = normalizeTags(body.tags);

  if (title.length < TITLE_MIN) {
    return badInput(req, "Add your listing title first (at least a few words).", t0);
  }
  if (description.length < DESC_MIN) {
    return badInput(
      req,
      "Add your listing description — even a rough draft is fine, we just need something to score.",
      t0
    );
  }
  if (tags.length === 0) {
    return badInput(
      req,
      "Add at least one tag. Paste them separated by commas or new lines (up to 13 for a real listing).",
      t0
    );
  }

  const imageCountRaw = optionalNumber(body.imageCount, 0, IMAGE_COUNT_MAX);
  const altCoverageRaw = optionalNumber(body.altCoverage, 0, 1);

  // -1 means "not provided" — the prompt renders that honestly and the model is
  // told to keep the images dimension neutral instead of punishing the user.
  const snapshot: EtsyListingSnapshot = {
    url: "(manual input)",
    listing_id: "(manual input)",
    title: title.slice(0, TITLE_MAX),
    tags,
    description: description.slice(0, DESC_MAX),
    image_count: imageCountRaw === null ? -1 : Math.round(imageCountRaw),
    alt_coverage: altCoverageRaw === null ? -1 : altCoverageRaw,
    // The user typed this directly, so there is no extraction uncertainty.
    parse_quality: "high",
  };

  // ---- 3. rate limit ----
  const ip = extractClientIp(req);
  const rl = await checkEtsyRateLimit(ip);
  if (!rl.allowed) {
    logAudit({
      status: 429,
      latency_ms: Date.now() - t0,
      rate_limited: rl.layer,
    });
    const errBody = rateLimitBody(rl);
    return jsonResponse(errBody, 429, req, {
      ...(rl.retryAfterSeconds
        ? { "Retry-After": String(rl.retryAfterSeconds) }
        : {}),
    });
  }

  // ---- 4. Groq ----
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    await rollbackForIp(ip);
    logAudit({ status: 503, latency_ms: Date.now() - t0 });
    return jsonResponse(
      {
        success: false,
        error: {
          code: "AI_SERVICE_UNAVAILABLE",
          message: "AI backend is offline right now. Try again in a moment.",
        },
      },
      503,
      req
    );
  }

  const groq = new OpenAI({ apiKey, baseURL: "https://api.groq.com/openai/v1" });

  let analysis: AuditResult | null = null;
  try {
    const completion = await groq.chat.completions.create(
      {
        model: MODEL,
        temperature: 0.3,
        max_tokens: 2_000,
        response_format: { type: "json_object" },
        reasoning_effort: REASONING_EFFORT,
        messages: [
          { role: "system", content: ETSY_AUDIT_SYSTEM_PROMPT },
          { role: "user", content: buildEtsyUserPrompt(snapshot) },
        ],
      },
      { signal: AbortSignal.timeout(GROQ_TIMEOUT_MS) }
    );

    const content = completion.choices?.[0]?.message?.content || "";
    let parsed: unknown;
    try {
      parsed = JSON.parse(content);
    } catch {
      throw new Error("Groq returned non-JSON");
    }
    analysis = sanitizeAuditResult(parsed, snapshot);
    if (!analysis) throw new Error("Groq response failed schema validation");
  } catch (err) {
    await rollbackForIp(ip);
    console.error(
      "[etsy-audit] Groq failure:",
      err instanceof Error ? err.message : "unknown"
    );
    logAudit({
      status: 502,
      latency_ms: Date.now() - t0,
      title_len: snapshot.title.length,
      tag_count: snapshot.tags.length,
      desc_len: snapshot.description.length,
    });
    return jsonResponse(
      {
        success: false,
        error: {
          code: "AI_RESPONSE_INVALID",
          message: "AI returned an unexpected response. Please try again in 30s.",
        },
      },
      502,
      req
    );
  }

  // ---- 5. return ----
  // Rough Groq cost estimate for telemetry only (not user-facing).
  // gpt-oss-120b: $0.15/1M input + $0.60/1M output. ~1.65k in + ~1.1k out
  // (reasoning_effort=low keeps reasoning tokens near 200).
  const approxCost = 0.00091;
  logAudit({
    status: 200,
    parse_quality: snapshot.parse_quality,
    total_score: analysis.total_score,
    grade: analysis.overall_grade,
    cost_usd: approxCost,
    latency_ms: Date.now() - t0,
    title_len: snapshot.title.length,
    tag_count: snapshot.tags.length,
    desc_len: snapshot.description.length,
  });

  return jsonResponse({ success: true, data: analysis }, 200, req);
}
