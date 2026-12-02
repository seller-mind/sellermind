import type { Metadata } from "next";
import Link from "next/link";
import {
  etsySeoCheckerMetadata,
  SOFTWARE_APPLICATION_JSONLD,
  FAQ_JSONLD,
} from "./metadata";
import EtsyAuditWidget from "./EtsyAuditWidget";
import BookmarkletButton from './BookmarkletButton';

export const metadata: Metadata = etsySeoCheckerMetadata;
export const dynamic = "force-static";
export const revalidate = 3600;

const FAQS = [
  {
    q: "Is this Etsy SEO checker really free?",
    a: "Yes. No signup, no email, no card. Free for everyone — capped at 5 audits per IP per day to keep AI costs sustainable for a small indie team.",
  },
  {
    q: "Why do I have to paste my copy instead of just giving a URL?",
    a: "Etsy puts every listing behind DataDome, an anti-bot service that blocks server-side requests from all cloud providers — including ours. So we can't read your listing for you from the server. Pasting title, tags and description takes about 20 seconds and gives you the same audit. If you'd rather not copy-paste, use the bookmarklet below: it reads the page inside your own browser, where the block doesn't apply.",
  },
  {
    q: "Do you store my listing content?",
    a: "No. Your title, tags and description are sent to our scoring API, passed to the model, and discarded — nothing is written to a database and nothing is cached. We only log anonymous telemetry (HTTP status, score bucket, latency, field lengths) for monitoring.",
  },
  {
    q: "Why do you cap audits at 5 per day?",
    a: "Each audit costs about $0.0004 in Groq API spend. As a single-founder indie tool we cap total spend at $0.20/day. Bulk store audits are not available yet. For now, you can batch-generate optimized copy for up to 20 listings with our batch tool at https://thesellermind.com/tools/batch",
  },
  {
    q: "How accurate is the score?",
    a: "Treat it as a directional signal. The 4-dimension rubric is published on our methodology page so you can decide whether you agree with the weights. The model has biases — use the score as a starting point.",
  },
  {
    q: "Will you send me marketing emails?",
    a: "No. There is no email field anywhere on this tool. Your PDF downloads directly. You can come back any day and run another audit without leaving any data behind.",
  },
];

export default function FreeEtsySeoCheckerPage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10 md:py-16" data-tool-version="etsy-seo-v0.2">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(SOFTWARE_APPLICATION_JSONLD) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(FAQ_JSONLD) }}
      />

      {/* Hero */}
      <header className="mb-8 text-center md:mb-10">
        <p className="text-xs font-semibold uppercase tracking-widest text-[#E07A5F]">
          Free tool · SellerMind
        </p>
        <h1 className="mt-3 text-3xl font-bold leading-tight text-stone-900 md:text-4xl">
          Free Etsy Listing SEO Checker
        </h1>
        <p className="mt-3 text-base text-stone-600 md:text-lg">
          Paste your listing title, tags and description. Get a 4-dimension score
          (Title / Tags / Description / Images) plus 3 prioritized fixes in
          5&nbsp;seconds — free, no signup.
        </p>
        <p className="mt-4 text-xs text-stone-500">
          Free • No signup • Privacy-first • Open methodology
        </p>
      </header>

      {/* Tool widget — manual input is the primary path */}
      <EtsyAuditWidget />

      {/* Bookmarklet — shortcut for people who already have the listing open */}
      <section
        id="install-bookmarklet"
        className="mt-12 rounded-2xl border border-stone-200 bg-gradient-to-br from-[#FFF5EE] to-[#FCEAE7] p-6 md:p-8"
      >
        <p className="text-xs font-semibold uppercase tracking-widest text-[#E07A5F]">
          Optional shortcut · 30-second setup
        </p>
        <h2 className="mt-2 text-2xl font-bold text-stone-900">
          Rather not copy-paste? Use the bookmarklet
        </h2>
        <p className="mt-2 text-sm text-stone-700">
          The bookmarklet reads the listing page inside <em>your own browser</em>,
          so it also picks up your photo count and alt text automatically — the one
          thing the manual form has to ask you about.
        </p>

        <div className="mt-5 rounded-xl border border-stone-200 bg-white p-5">
          <p className="text-sm font-semibold text-stone-800">
            Step 1 — Drag this button to your bookmarks bar:
          </p>
          <BookmarkletButton />

          <p className="mt-5 text-sm font-semibold text-stone-800">
            Step 2 — Open any Etsy listing and click the bookmark.
          </p>
          <p className="mt-2 text-sm text-stone-700">
            A small orange box appears in the top-right corner. After a few
            seconds your audit report opens in a new tab — no copy-paste, no
            sign-up.
          </p>
        </div>

        <p className="mt-4 text-xs text-stone-500">
          <strong>Privacy:</strong> the bookmarklet only reads the listing page
          you&apos;re viewing. We don&apos;t log you in to Etsy, don&apos;t touch your
          private dashboard data, and don&apos;t store the listing content on our
          servers. See{" "}
          <Link href="/legal/etsy-seo-checker-terms" className="text-[#E07A5F] underline">
            Terms of Use
          </Link>{" "}
          for the full plain-English version.
        </p>
      </section>

      {/* How it works */}
      <section className="mt-14">
        <h2 className="text-xl font-semibold text-stone-900">How it works</h2>
        <ol className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
          <li className="rounded-xl border border-stone-200 bg-white p-5">
            <p className="text-sm font-semibold text-[#E07A5F]">Step 1</p>
            <p className="mt-1 text-sm text-stone-700">
              Copy your title, tags and description out of the Etsy listing editor
              and paste them into the form above.
            </p>
          </li>
          <li className="rounded-xl border border-stone-200 bg-white p-5">
            <p className="text-sm font-semibold text-[#E07A5F]">Step 2</p>
            <p className="mt-1 text-sm text-stone-700">
              We score each field against a published rubric — title length and
              keyword placement, tag count and intent, description hooks, photo
              count and alt coverage.
            </p>
          </li>
          <li className="rounded-xl border border-stone-200 bg-white p-5">
            <p className="text-sm font-semibold text-[#E07A5F]">Step 3</p>
            <p className="mt-1 text-sm text-stone-700">
              You get a 0–100 score, a 4-dimension breakdown, 3 prioritized fixes,
              and a title rewrite. Download a PDF if you want.
            </p>
          </li>
        </ol>
      </section>

      {/* FAQ */}
      <section className="mt-14">
        <h2 className="text-xl font-semibold text-stone-900">Frequently asked</h2>
        <div className="mt-4 space-y-3">
          {FAQS.map((f, i) => (
            <details
              key={i}
              className="group rounded-xl border border-stone-200 bg-white p-4 open:bg-stone-50"
            >
              <summary className="cursor-pointer list-none text-sm font-medium text-stone-800">
                {f.q}
                <span className="float-right text-[#E07A5F] transition group-open:rotate-45">
                  +
                </span>
              </summary>
              <p className="mt-2 text-sm text-stone-600">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      {/* Disclosure */}
      <section className="mt-14 rounded-xl bg-stone-50 p-5 text-sm text-stone-600">
        <p>
          <strong className="text-stone-800">Honest disclosure.</strong> This is an
          opinionated tool built by Haimo (an indie hacker behind SellerMind).
          The LLM has biases and can be wrong — treat the score as a directional
          signal, not gospel. This audit is offered free because it&apos;s
          top-of-funnel for SellerMind&apos;s paid product, but there are no
          upsell pop-ups, no email capture, and no retargeting pixels.
        </p>
        <p className="mt-3">
          <Link className="text-[#E07A5F] underline" href="/free-etsy-seo-checker/privacy">
            Privacy
          </Link>
          {" · "}
          <Link
            className="text-[#E07A5F] underline"
            href="/free-etsy-seo-checker/methodology"
          >
            Methodology
          </Link>
          {" · "}
          <Link className="text-[#E07A5F] underline" href="/terms">
            Terms
          </Link>
          {" · "}
          <Link className="text-[#E07A5F] underline" href="/legal/etsy-seo-checker-terms">
            Bookmarklet Terms
          </Link>
        </p>
      </section>
    </main>
  );
}
