import { Metadata } from 'next'
import PricingClient from './PricingClient'

export const metadata: Metadata = {
  title: 'Pricing - SellerMind',
  description: 'Choose the plan that fits your Etsy business. Start free, upgrade when you need more.',
  alternates: { canonical: 'https://thesellermind.com/pricing' },
  openGraph: {
    title: 'Pricing - SellerMind',
    description: 'Choose the plan that fits your Etsy business. Start free, upgrade when you need more.',
    url: 'https://thesellermind.com/pricing',
    type: 'website',
    siteName: 'SellerMind',
    images: [{ url: 'https://thesellermind.com/og-image.jpg', width: 1200, height: 630 }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Pricing - SellerMind',
    description: 'Choose the plan that fits your Etsy business. Start free, upgrade when you need more.',
    images: ['https://thesellermind.com/og-image.jpg'],
  },
}

export default function PricingPage() {
  // 2026-12-01: /pricing had zero structured data. Plans, prices and FAQ
  // answers below are copied verbatim from PricingClient.tsx — no invented
  // numbers, no invented questions.
  const productJsonLd = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: "SellerMind Pro",
    description:
      "Unlimited access to all 10 AI tools for Etsy sellers. Free tier includes 3 AI uses per month.",
    url: "https://thesellermind.com/pricing",
    brand: { "@type": "Brand", name: "SellerMind" },
    offers: [
      {
        "@type": "Offer",
        name: "Free",
        price: "0",
        priceCurrency: "USD",
        description: "3 AI uses per month across all 10 tools",
      },
      {
        "@type": "Offer",
        name: "Pro Monthly",
        price: "19.99",
        priceCurrency: "USD",
        description: "Unlimited access, billed monthly",
      },
      {
        "@type": "Offer",
        name: "Pro Yearly",
        price: "199",
        priceCurrency: "USD",
        description: "Unlimited access, billed yearly — save $40",
      },
    ],
  };

  const faqJsonLd = {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: [
      {
        "@type": "Question",
        name: "Do I need to create an account?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "No! Just enter your email and start using the tools. Your email is used to track your free usage and link your Pro subscription — no password needed. Free credits are counted per email address.",
        },
      },
      {
        "@type": "Question",
        name: 'What counts as an "AI use"?',
        acceptedAnswer: {
          "@type": "Answer",
          text: "Each time you generate content using any of our AI tools (listing, tag generator, SEO analyzer, reply, marketing, review, batch, etc.), it counts as one use. All 10 AI tools share the same 3 free uses per month.",
        },
      },
      {
        "@type": "Question",
        name: "Do unused uses roll over to the next month?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "No, free uses reset on the 1st of each month and do not roll over. Upgrade to Pro for unlimited access.",
        },
      },
      {
        "@type": "Question",
        name: "How do I cancel my subscription?",
        acceptedAnswer: {
          "@type": "Answer",
          text: "You can cancel anytime. Contact us at support and your access continues until the end of your billing period.",
        },
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(productJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
      />
      <PricingClient />
    </>
  )
}
