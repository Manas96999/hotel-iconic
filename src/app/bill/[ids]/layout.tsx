import { BRAND } from "@/lib/brand";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: `🧾 Official Dining Bill | ${BRAND.name}`,
  description: `View and download your official dining receipt and itemized tax invoice from ${BRAND.name}, ${BRAND.city}. Thank you for dining with us!`,
  openGraph: {
    title: `🧾 Official Dining Bill | ${BRAND.name}`,
    description: "Verified digital dining receipt & invoice. View items, taxes, and download official PDF.",
    images: [
      {
        url: BRAND.ogImage,
        width: 1200,
        height: 630,
        alt: `${BRAND.name} Bill`,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: `🧾 Official Dining Bill | ${BRAND.name}`,
    description: `Verified dining receipt & invoice from ${BRAND.name}, ${BRAND.city}.`,
    images: [BRAND.ogImage],
  },
};

export default function BillLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return <>{children}</>;
}
