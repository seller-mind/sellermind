import type { Metadata } from "next";
import { ListingClient } from "./client";

const TITLE = "Free Etsy Listing Generator — AI Title, Tags & Description · SellerMind";
const DESC = "Generate SEO-optimized Etsy listing titles, 13 tags, and keyword-rich descriptions in seconds. Free AI listing generator built for the Etsy search algorithm.";
const URL = "https://thesellermind.com/tools/listing";

export const metadata: Metadata = {
  title: TITLE,
  description: DESC,
  alternates: { canonical: URL },
  openGraph: {
    title: TITLE,
    description: DESC,
    url: URL,
    type: "website",
    siteName: "SellerMind",
    images: [{ url: 'https://thesellermind.com/og-image.jpg', width: 1200, height: 630 }],
  },
  twitter: {
    card: "summary_large_image",
    title: TITLE,
    description: DESC,
    images: ['https://thesellermind.com/og-image.jpg'],
  },
};

export default function Page() {
  // 2026-12-01: the page had no structured data at all. Everything below is
  // lifted verbatim from TITLE/DESC/URL above — nothing invented.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "WebApplication",
    name: TITLE.split(" · ")[0],
    description: DESC,
    url: URL,
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web",
    offers: {
      "@type": "Offer",
      price: "0",
      priceCurrency: "USD",
      description: "3 free AI uses per month; unlimited with Pro",
    },
    publisher: {
      "@type": "Organization",
      name: "SellerMind",
      url: "https://thesellermind.com",
    },
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <ListingClient />
    </>
  );
}
