import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = {
  title: "Privacy · Free Etsy SEO Checker | SellerMind",
  description:
    "What we read, what we keep, what we don't keep — full GDPR Art.13 / Art.14 disclosure for the Free Etsy SEO Checker.",
  alternates: { canonical: "https://thesellermind.com/free-etsy-seo-checker/privacy" },
  robots: { index: true, follow: true },
  openGraph: {
    type: "website",
    siteName: "SellerMind",
    images: [{ url: "https://thesellermind.com/og-image.jpg", width: 1200, height: 630, alt: "SellerMind — AI Tools for Etsy Sellers" }],
  },
  twitter: {
    card: "summary_large_image",
    images: ["https://thesellermind.com/og-image.jpg"],
  },
};

export default function PrivacyPage() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-10 md:py-16">
      <header>
        <p className="text-xs font-semibold uppercase tracking-widest text-[#E07A5F]">
          Free Etsy SEO Checker · Privacy
        </p>
        <h1 className="mt-3 text-2xl font-bold text-stone-900 md:text-3xl">
          What we read, what we keep, what we don&apos;t keep
        </h1>
        <p className="mt-2 text-sm text-stone-500">
          Last updated: 2026-12-02 · Plain English, GDPR Art.13 / Art.14 compliant.
        </p>
      </header>

      <section className="prose prose-stone mt-8 max-w-none text-stone-700">
        <h2 className="text-lg font-semibold text-stone-900">In one paragraph</h2>
        <p>
          You paste your listing title, tags and description (plus, optionally,
          your photo count and alt-text coverage) into the form. Our server sends
          that text to <strong>Groq (groq.com)</strong> for scoring and returns a
          score + 3 prioritized fixes + an optional PDF. We don&apos;t require an
          email, account, or any payment. We don&apos;t fetch anything from Etsy,
          we don&apos;t cache your text, and we don&apos;t store your listing
          content at all — it exists only for the duration of the request.
        </p>

        <h2 className="mt-6 text-lg font-semibold text-stone-900">
          1. Data controller &amp; contact
        </h2>
        <p>
          <strong>Operator:</strong> Haimo, founder of SellerMind (indie
          hacker, single-person team).<br />
          <strong>Email:</strong>{" "}
          <a className="text-[#E07A5F] underline" href="mailto:hello@thesellermind.com">
            hello@thesellermind.com
          </a>
          <br />
          <strong>Postal address:</strong> available on request.
        </p>

        <h2 className="mt-6 text-lg font-semibold text-stone-900">
          2. What we collect when you use this tool
        </h2>
        <ul className="list-disc space-y-1 pl-6">
          <li>
            <strong>The text you type or paste</strong> — listing title, tags and
            description, plus optional photo count and alt-text coverage. Kept in
            volatile RAM for the duration of the request only.
          </li>
          <li>
            <strong>If you use the bookmarklet instead</strong> — the same fields,
            read from the listing page inside your own browser and POSTed to us.
            We never see your Etsy session, cookies or account data.
          </li>
          <li>
            A SHA-256 hash of your IP address (first 12 hex chars) is used to
            enforce the 5-audit-per-day rate limit. The plaintext IP is never
            written to storage.
          </li>
          <li>
            Anonymised request logs (timestamp, status code, score bucket,
            latency, field lengths). No PII, no listing text.
          </li>
        </ul>

        <h2 className="mt-6 text-lg font-semibold text-stone-900">
          3. Where your data goes
        </h2>
        <ul className="list-disc space-y-1 pl-6">
          <li>
            <strong>Groq (api.groq.com, US)</strong> — receives your listing text
            for scoring, running Meta&apos;s Llama 4 Scout model. Groq states that
            API inputs are not used to train models. See their{" "}
            <a
              href="https://groq.com/privacy-policy/"
              className="text-[#E07A5F] underline"
              target="_blank"
              rel="noreferrer"
            >
              privacy policy
            </a>
            .
          </li>
          <li>
            <strong>Upstash Redis (US region)</strong> — stores rate-limit
            counters only. Keys are hashed. We do not cache audit output.
          </li>
          <li>
            <strong>Vercel (US region)</strong> — hosts the server function and
            keeps standard request logs for ~14 days.
          </li>
        </ul>
        <p>
          We do NOT share your data with any other third party. No ad networks,
          no retargeting pixels, no email-marketing platform. Nothing is sent to
          Etsy.
        </p>

        <h2 className="mt-6 text-lg font-semibold text-stone-900">
          4. Lawful basis (EU/UK)
        </h2>
        <p>
          <strong>Art.6(1)(b) GDPR — performance of a service you requested.</strong>{" "}
          We process the listing text solely to deliver the audit you asked for.
        </p>

        <h2 className="mt-6 text-lg font-semibold text-stone-900">
          5. How long we keep it
        </h2>
        <ul className="list-disc space-y-1 pl-6">
          <li>Listing text: 0 seconds beyond the request lifecycle.</li>
          <li>Audit output: not stored. The PDF is generated on demand and streamed to you.</li>
          <li>Hashed-IP rate-limit counters: 24 hours.</li>
          <li>Anonymised Vercel logs: ~14 days.</li>
        </ul>

        <h2 className="mt-6 text-lg font-semibold text-stone-900">
          6. Your rights
        </h2>
        <p>
          Because we don&apos;t hold an account-linked record about you, most
          subject rights (access, erasure, portability) are moot — there&apos;s
          nothing to retrieve. You can still email{" "}
          <a className="text-[#E07A5F] underline" href="mailto:hello@thesellermind.com">
            hello@thesellermind.com
          </a>{" "}
          with any concern; we&apos;ll respond within 30 days. EU/UK users can
          also lodge a complaint with their national supervisory authority.
        </p>

        <h2 className="mt-6 text-lg font-semibold text-stone-900">
          7. Etsy ToS posture
        </h2>
        <p>
          We do not scrape Etsy, we do not connect to your Etsy account, and we do
          not read any page you did not personally hand us. The manual form works
          entirely on text you provide. The optional bookmarklet runs inside your
          own browser on a listing you already have open, and sends us a small
          summary — no Etsy session, no private dashboard data, no bulk crawling.
        </p>

        <p className="mt-8 text-sm text-stone-500">
          Back to{" "}
          <Link className="text-[#E07A5F] underline" href="/free-etsy-seo-checker">
            the Etsy SEO checker
          </Link>
          .
        </p>
      </section>
    </main>
  );
}
