"use client";

/**
 * SM Free Etsy SEO Checker — interactive client component.
 *
 * MODE: manual input (switched 2026-12-02).
 * The URL-fetch path is gone for good (Etsy DataDome blocks all cloud egress),
 * so the primary form now takes title / tags / description typed by the seller.
 * The bookmarklet flow stays as the "read my live listing" shortcut.
 *
 * Responsibility:
 *   - Collect title / tags / description (+ optional gallery info)
 *   - Submit to /api/etsy-audit
 *   - Render 4-dimension dashboard + top 3 priorities + before/after
 *   - Trigger PDF download via /api/etsy-audit/pdf
 *   - Accept a bookmarklet result via #r=<base64-json>
 *
 * Hardening:
 *   - All AuditResult string fields are React children (auto-escaped — XSS safe)
 *   - PDF download flow does its own POST instead of constructing a URL
 *   - No external fetch calls outside same origin
 */

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  AuditApiResponse,
  AuditResult,
  DimensionScore,
  Grade,
  ImpactLevel,
} from "@/lib/etsy-types";

const LOADING_PHASES: { ms: number; text: string }[] = [
  { ms: 0, text: "Reading your title, tags and description…" },
  { ms: 2200, text: "Scoring 4 SEO dimensions…" },
  { ms: 4500, text: "Drafting your prioritized fixes…" },
];

const ETSY_TITLE_LIMIT = 140;
const ETSY_TAG_LIMIT = 13;

const ALT_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "Not sure / skip" },
  { value: "1", label: "Every photo has alt text" },
  { value: "0.8", label: "Most of them do" },
  { value: "0.5", label: "About half" },
  { value: "0.2", label: "Only a few" },
  { value: "0", label: "None of them do" },
];

function gradeStyles(g: Grade): string {
  switch (g) {
    case "A":
      return "bg-emerald-500 text-white";
    case "B":
      return "bg-amber-400 text-stone-900";
    case "C":
      return "bg-orange-500 text-white";
    default:
      return "bg-red-600 text-white";
  }
}

function impactStyles(i: ImpactLevel): string {
  switch (i) {
    case "High":
      return "bg-red-100 text-red-800 border-red-300";
    case "Medium":
      return "bg-amber-100 text-amber-900 border-amber-300";
    default:
      return "bg-emerald-100 text-emerald-800 border-emerald-300";
  }
}

/** Must mirror the server's normalizeTags so the counter matches what we score. */
function parseTags(raw: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of raw.split(/[\n,]+/)) {
    const t = p.trim().replace(/^#/, "").trim();
    if (!t) continue;
    const key = t.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
    if (out.length === 20) break;
  }
  return out;
}

function DimensionCard({
  name,
  dim,
}: {
  name: string;
  dim: DimensionScore;
}) {
  const pct = Math.round((dim.score / 25) * 100);
  return (
    <div className="rounded-xl border border-stone-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-stone-800">{name}</h3>
        <span className="text-sm font-mono font-semibold text-[#E07A5F]">
          {dim.score} / 25
        </span>
      </div>
      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-stone-100">
        <div
          className="h-2 rounded-full bg-[#E07A5F] transition-all"
          style={{ width: `${pct}%` }}
        />
      </div>
      <p className="mt-3 text-sm text-stone-600">{dim.honest_take}</p>
      <p className="mt-2 text-sm font-medium text-stone-800">→ {dim.next_step}</p>
    </div>
  );
}

export default function EtsyAuditWidget() {
  const [title, setTitle] = useState("");
  const [tagsRaw, setTagsRaw] = useState("");
  const [description, setDescription] = useState("");
  const [imageCount, setImageCount] = useState("");
  const [altCoverage, setAltCoverage] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [phase, setPhase] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [audit, setAudit] = useState<AuditResult | null>(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  const resultRef = useRef<HTMLDivElement | null>(null);

  // === Bookmarklet result hash receiver ===
  // sm-bookmarklet.js POSTs to /api/etsy-audit-from-browser, then opens
  // /free-etsy-seo-checker?from=bm#r=<base64-json>. We decode it on mount.
  useEffect(() => {
    if (typeof window === "undefined") return;
    if (!window.location.hash.startsWith("#r=")) return;
    try {
      const b64 = window.location.hash.substring(3);
      const json = decodeURIComponent(escape(window.atob(b64)));
      const parsed = JSON.parse(json) as AuditResult;
      if (
        parsed &&
        typeof parsed.total_score === "number" &&
        parsed.dimensions &&
        parsed.dimensions.title
      ) {
        setAudit(parsed);
        // Strip the payload from the URL bar so refresh doesn't replay it.
        const { pathname, search } = window.location;
        window.history.replaceState(null, "", pathname + search);
      }
    } catch {
      /* malformed — ignore silently */
    }
  }, []);

  const tagList = useMemo(() => parseTags(tagsRaw), [tagsRaw]);

  const canSubmit =
    title.trim().length >= 3 &&
    description.trim().length >= 10 &&
    tagList.length >= 1;

  // Loading-phase rotator
  useEffect(() => {
    if (!submitting) {
      setPhase(0);
      return;
    }
    const start = Date.now();
    const timer = setInterval(() => {
      const elapsed = Date.now() - start;
      let idx = 0;
      for (let i = 0; i < LOADING_PHASES.length; i++) {
        if (elapsed >= LOADING_PHASES[i].ms) idx = i;
      }
      setPhase(idx);
    }, 400);
    return () => clearInterval(timer);
  }, [submitting]);

  // Scroll to result on success/failure
  useEffect(() => {
    if (audit || error) {
      setTimeout(() => {
        resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 100);
    }
  }, [audit, error]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit || submitting) return;
    setSubmitting(true);
    setError(null);
    setAudit(null);

    try {
      const res = await fetch("/api/etsy-audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: title.trim(),
          tags: tagList,
          description: description.trim(),
          imageCount: imageCount === "" ? undefined : Number(imageCount),
          altCoverage: altCoverage === "" ? undefined : Number(altCoverage),
        }),
      });
      const data = (await res.json()) as AuditApiResponse;
      if (!data.success) {
        const message =
          (data as { error?: { message?: string } }).error?.message || "";
        if (res.status === 429) {
          setError(
            message || "Slow down — please wait ~30 seconds between audits. — Haimo"
          );
        } else {
          setError(message || "Something went wrong. Please try again.");
        }
        return;
      }
      setAudit(data.data);
    } catch {
      setError("Network error — please try again in a moment.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDownloadPdf() {
    if (!audit || downloadingPdf) return;
    setDownloadingPdf(true);
    try {
      const res = await fetch("/api/etsy-audit/pdf", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ audit }),
      });
      if (!res.ok) {
        const txt = await res.text();
        setError("Couldn't generate the PDF right now. " + txt.slice(0, 120));
        return;
      }
      const blob = await res.blob();
      const objUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objUrl;
      a.download = `sellermind_etsy_audit_${audit.total_score}_${new Date()
        .toISOString()
        .slice(0, 10)}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(objUrl), 4000);
    } catch {
      setError("PDF download failed — please try again.");
    } finally {
      setDownloadingPdf(false);
    }
  }

  function handleReset() {
    setAudit(null);
    setError(null);
    setTitle("");
    setTagsRaw("");
    setDescription("");
    setImageCount("");
    setAltCoverage("");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  return (
    <div className="w-full">
      {/* ===== form card ===== */}
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm md:p-8"
      >
        <h2 className="text-xl font-bold text-stone-900">
          Check your listing copy
        </h2>
        <p className="mt-1 text-sm text-stone-600">
          Copy and paste straight from your Etsy listing editor. Nothing is
          fetched from Etsy and nothing is stored.
        </p>

        {/* --- Title --- */}
        <div className="mt-6">
          <label htmlFor="listing-title" className="block text-sm font-medium text-stone-800">
            Listing title
          </label>
          <input
            id="listing-title"
            type="text"
            autoComplete="off"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Handmade silver pendant necklace, minimalist gift for her"
            className="mt-2 w-full rounded-lg border border-stone-300 bg-white px-4 py-3 text-stone-900 placeholder:text-stone-400 focus:border-[#E07A5F] focus:outline-none focus:ring-2 focus:ring-[#E07A5F]/30"
            disabled={submitting}
            maxLength={500}
          />
          <p className="mt-1.5 text-xs text-stone-500">
            {title.trim().length} chars
            {title.trim().length > ETSY_TITLE_LIMIT && (
              <span className="text-amber-700">
                {" "}
                — over Etsy&apos;s {ETSY_TITLE_LIMIT}-char limit
              </span>
            )}
            {title.trim().length > 0 && title.trim().length < ETSY_TITLE_LIMIT && (
              <span className="text-stone-400">
                {" "}
                — Etsy allows up to {ETSY_TITLE_LIMIT}
              </span>
            )}
          </p>
        </div>

        {/* --- Tags --- */}
        <div className="mt-5">
          <label htmlFor="listing-tags" className="block text-sm font-medium text-stone-800">
            Tags
          </label>
          <textarea
            id="listing-tags"
            rows={3}
            value={tagsRaw}
            onChange={(e) => setTagsRaw(e.target.value)}
            placeholder={"silver necklace, minimalist jewelry, gift for her, handmade pendant"}
            className="mt-2 w-full rounded-lg border border-stone-300 bg-white px-4 py-3 text-stone-900 placeholder:text-stone-400 focus:border-[#E07A5F] focus:outline-none focus:ring-2 focus:ring-[#E07A5F]/30"
            disabled={submitting}
            maxLength={1_200}
          />
          <p className="mt-1.5 text-xs text-stone-500">
            {tagList.length} tag{tagList.length === 1 ? "" : "s"} detected
            {tagList.length > 0 && tagList.length < ETSY_TAG_LIMIT && (
              <span className="text-amber-700">
                {" "}
                — you can use {ETSY_TAG_LIMIT}
              </span>
            )}
            {tagList.length >= ETSY_TAG_LIMIT && (
              <span className="text-emerald-700"> — all {ETSY_TAG_LIMIT} slots used</span>
            )}
            <span className="text-stone-400"> · separate with commas or new lines</span>
          </p>
        </div>

        {/* --- Description --- */}
        <div className="mt-5">
          <label
            htmlFor="listing-description"
            className="block text-sm font-medium text-stone-800"
          >
            Description
          </label>
          <textarea
            id="listing-description"
            rows={7}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Paste your full listing description. The first two lines matter most — that's what buyers see before 'read more'."
            className="mt-2 w-full rounded-lg border border-stone-300 bg-white px-4 py-3 text-stone-900 placeholder:text-stone-400 focus:border-[#E07A5F] focus:outline-none focus:ring-2 focus:ring-[#E07A5F]/30"
            disabled={submitting}
            maxLength={5_000}
          />
          <p className="mt-1.5 text-xs text-stone-500">
            {description.trim().length} chars
            {description.trim().length > 0 && description.trim().length < 160 && (
              <span className="text-amber-700">
                {" "}
                — short. Aim for 160+ to give the scorer something to work with
              </span>
            )}
          </p>
        </div>

        {/* --- Gallery (optional) --- */}
        <div className="mt-5 rounded-lg border border-stone-200 bg-stone-50 p-4">
          <p className="text-sm font-medium text-stone-800">
            Photos <span className="font-normal text-stone-500">(optional)</span>
          </p>
          <p className="mt-1 text-xs text-stone-500">
            We can&apos;t see your gallery, so this is self-reported. Leave it blank
            and the Images dimension is scored neutral instead of guessed.
          </p>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="image-count"
                className="block text-xs font-medium text-stone-600"
              >
                How many photos?
              </label>
              <input
                id="image-count"
                type="number"
                min={0}
                max={20}
                value={imageCount}
                onChange={(e) => setImageCount(e.target.value)}
                placeholder="e.g. 8"
                className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 placeholder:text-stone-400 focus:border-[#E07A5F] focus:outline-none focus:ring-2 focus:ring-[#E07A5F]/30"
                disabled={submitting}
              />
            </div>
            <div>
              <label
                htmlFor="alt-coverage"
                className="block text-xs font-medium text-stone-600"
              >
                Alt text coverage
              </label>
              <select
                id="alt-coverage"
                value={altCoverage}
                onChange={(e) => setAltCoverage(e.target.value)}
                className="mt-1 w-full rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm text-stone-900 focus:border-[#E07A5F] focus:outline-none focus:ring-2 focus:ring-[#E07A5F]/30"
                disabled={submitting}
              >
                {ALT_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        <button
          type="submit"
          disabled={!canSubmit || submitting}
          className="mt-5 w-full rounded-lg bg-[#E07A5F] px-6 py-3 font-semibold text-white shadow-sm transition hover:bg-[#C96A52] disabled:cursor-not-allowed disabled:bg-stone-300"
        >
          {submitting ? LOADING_PHASES[phase].text : "Get my SEO score →"}
        </button>

        {!canSubmit && !submitting && (
          <p className="mt-2 text-center text-xs text-stone-500">
            Fill in title, at least one tag, and a description to unlock scoring.
          </p>
        )}

        <p className="mt-3 text-center text-xs text-stone-500">
          Free • No signup • Privacy-first • 5 audits/IP/day
        </p>
      </form>

      {/* ===== error / result region ===== */}
      <div ref={resultRef} className="mt-6">
        {error && (
          <div className="rounded-xl border border-red-200 bg-red-50 p-5 text-red-800">
            <p className="font-medium">We couldn&apos;t complete that audit.</p>
            <p className="mt-1 text-sm">{error}</p>
            <p className="mt-3 text-xs text-red-700/70">
              If this keeps happening, try again in a minute — the AI backend
              occasionally rate-limits.
            </p>
          </div>
        )}

        {audit && (
          <div className="space-y-6">
            {/* score header */}
            <div className="rounded-2xl bg-gradient-to-br from-[#FCEAE7] to-[#FFF5EE] p-6 md:p-8">
              <div className="flex flex-col items-start gap-4 md:flex-row md:items-center md:justify-between">
                <div>
                  <p className="text-xs uppercase tracking-wider text-stone-500">
                    Your listing score
                  </p>
                  <div className="mt-1 flex items-baseline gap-2">
                    <span className="text-6xl font-bold text-[#E07A5F]">
                      {audit.total_score}
                    </span>
                    <span className="text-2xl text-stone-400">/100</span>
                  </div>
                </div>
                <span
                  className={`rounded-full px-4 py-1.5 text-lg font-bold ${gradeStyles(
                    audit.overall_grade
                  )}`}
                >
                  Grade {audit.overall_grade}
                </span>
              </div>
              <blockquote className="mt-5 border-l-4 border-[#E07A5F] pl-4 italic text-stone-700">
                &ldquo;{audit.one_brutal_line}&rdquo;
              </blockquote>
            </div>

            {/* 4 dimensions */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <DimensionCard name="Title" dim={audit.dimensions.title} />
              <DimensionCard name="Tags" dim={audit.dimensions.tags} />
              <DimensionCard name="Description" dim={audit.dimensions.description} />
              <DimensionCard name="Images + Alt" dim={audit.dimensions.images_alt} />
            </div>

            {/* top 3 priorities */}
            <div className="rounded-2xl border border-stone-200 bg-white p-6">
              <h2 className="text-lg font-semibold text-stone-900">
                Top 3 priorities (start here)
              </h2>
              <ol className="mt-4 space-y-3">
                {audit.top_3_priorities.map((p, i) => (
                  <li key={i} className="flex items-start gap-3">
                    <span className="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#E07A5F] text-xs font-bold text-white">
                      {i + 1}
                    </span>
                    <div className="flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-medium text-stone-800">{p.issue}</p>
                        <span
                          className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-medium ${impactStyles(
                            p.impact
                          )}`}
                        >
                          {p.impact}
                        </span>
                      </div>
                      <p className="mt-1 text-sm text-stone-600">→ {p.fix}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>

            {/* title before / after */}
            <div className="rounded-2xl border border-stone-200 bg-[#E8F3ED] p-6">
              <h2 className="text-lg font-semibold text-stone-900">
                Title rewrite suggestion
              </h2>
              <div className="mt-3 space-y-3">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-stone-500">
                    Before
                  </p>
                  <p className="mt-1 text-sm text-stone-700">
                    {audit.title_before_after.current}
                  </p>
                </div>
                <div>
                  <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700">
                    After (suggested)
                  </p>
                  <p className="mt-1 text-sm font-medium text-stone-900">
                    {audit.title_before_after.improved}
                  </p>
                </div>
              </div>
            </div>

            {/* action row */}
            <div className="flex flex-col gap-3 sm:flex-row">
              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={downloadingPdf}
                className="flex-1 rounded-lg border border-stone-300 bg-white px-5 py-3 font-medium text-stone-800 transition hover:bg-stone-50 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {downloadingPdf ? "Generating PDF…" : "📄 Download PDF report"}
              </button>
              <button
                type="button"
                onClick={handleReset}
                className="flex-1 rounded-lg border border-stone-300 bg-white px-5 py-3 font-medium text-stone-800 transition hover:bg-stone-50"
              >
                Check another listing
              </button>
            </div>

            {/* CTA tail — single exit to main product */}
            <div className="rounded-2xl bg-[#3D405B] p-6 text-white md:p-8">
              <p className="text-lg font-medium">
                Need optimized copy for a whole batch of listings? The Pro plan
                unlocks the batch copy generator.
              </p>
              <a
                href="https://thesellermind.com/pricing?utm_source=etsy-seo-checker&utm_medium=micro_tool"
                className="mt-4 inline-block rounded-lg bg-[#E07A5F] px-6 py-3 font-semibold text-white shadow-sm transition hover:bg-[#C96A52]"
              >
                See Pro plan ($19.99/mo) →
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
