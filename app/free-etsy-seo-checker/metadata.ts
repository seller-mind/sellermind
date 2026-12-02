import type { Metadata } from "next";

const BASE = "https://thesellermind.com";
const URL = `${BASE}/free-etsy-seo-checker`;

export const etsySeoCheckerMetadata: Metadata = {
  title: "Free Etsy SEO Checker — Score Your Listing in 10 Seconds | SellerMind",
  description:
    "Paste your Etsy listing title, tags and description. Get a 4-dimension SEO score (Title / Tags / Description / Images) with 3 prioritized fixes — instantly, no signup, no email. Free preview from SellerMind.",
  alternates: { canonical: URL },
  openGraph: {
    title: "Free Etsy SEO Checker",
    description:
      "4-dimension score on your Etsy listing copy in 10 seconds. Free, no signup.",
    url: URL,
    siteName: "SellerMind",
    images: [{ url: `${BASE}/og-image.jpg`, width: 1200, height: 630 }],
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "Free Etsy SEO Checker",
    description: "4-dimension score on your Etsy listing copy in 10 seconds. Free.",
    images: [`${BASE}/og-image.jpg`],
  },
  robots: { index: true, follow: true },
};

// JSON-LD: SoftwareApplication + FAQPage (FAQPage was the Validator audit gap)
export const SOFTWARE_APPLICATION_JSONLD = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: "Free Etsy Listing SEO Checker",
  applicationCategory: "BusinessApplication",
  operatingSystem: "Any",
  offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
  description:
    "Free 4-dimensional Etsy listing SEO checker. Paste your title, tags and description, get an instant score with 3 prioritized fixes. No signup.",
  url: URL,
  publisher: {
    "@type": "Organization",
    name: "SellerMind",
    url: BASE,
  },
};

export const FAQ_JSONLD = {
  "@context": "https://schema.org",
  "@type": "FAQPage",
  mainEntity: [
    {
      "@type": "Question",
      name: "Is this Etsy SEO checker really free?",
      acceptedAnswer: {
        "@type": "Answer",
        text: "Yes. No signup, no email, no card. The tool is capped at 5 audits per IP per day to keep AI costs sustainable for a small indie team.",
      },
    },
    {
      "@type": "Question",
      name: "Why do I have to paste my copy instead of just giving a URL?",
      acceptedAnswer: {
        "@type": "Answer",
        text: "Etsy puts every listing behind DataDome, an anti-bot service that blocks server-side requests from all cloud providers, including ours. So we cannot read your listing for you from the server. Pasting title, tags and description takes about 20 seconds and produces the same audit. If you would rather not copy-paste, install the bookmarklet: it reads the page inside your own browser, where the block does not apply.",
      },
    },
    {
      "@type": "Question",
      name: "Do you store my listing content?",
      acceptedAnswer: {
        "@type": "Answer",
        text: "No. Your title, tags and description are sent to our scoring API, passed to the model, and discarded. Nothing is written to a database and nothing is cached. We only log anonymous telemetry (HTTP status, score bucket, latency, field lengths) for monitoring.",
      },
    },
    {
      "@type": "Question",
      name: "Why do you cap audits at 5 per day?",
      acceptedAnswer: {
        "@type": "Answer",
        text: "Each audit costs us about $0.0004 in Groq API spend. As a single-founder indie tool we cap total spend at $0.20/day. Bulk store audits are not available yet. For now, you can batch-generate optimized copy for up to 20 listings with our batch tool at https://thesellermind.com/tools/batch",
      },
    },
    {
      "@type": "Question",
      name: "How accurate is the score?",
      acceptedAnswer: {
        "@type": "Answer",
        text: "Treat it as a directional signal. The 4-dimension rubric is published on our methodology page so you can decide whether you agree with the weights. The model has biases — use the score as a starting point, not gospel.",
      },
    },
    {
      "@type": "Question",
      name: "Will you send me marketing emails?",
      acceptedAnswer: {
        "@type": "Answer",
        text: "No. There is no email field anywhere on this tool. Your PDF downloads directly. You can come back any day and run another audit without leaving any data behind.",
      },
    },
  ],
};
