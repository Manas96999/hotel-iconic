import { BRAND } from "@/lib/brand";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: `${BRAND.shortName} POS`,
  description: `${BRAND.name} - Cashier POS & Billing Terminal`,
  manifest: "/manifest-pos.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: `${BRAND.shortName} POS`,
  },
  icons: {
    icon: "/icons/icon-pos-192.png",
    apple: "/icons/apple-touch-icon-pos.png",
  },
};

export default function PosLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      <head>
        <title>{`${BRAND.shortName} POS`}</title>
        <meta name="apple-mobile-web-app-title" content={`${BRAND.shortName} POS`} />
        <meta name="application-name" content={`${BRAND.shortName} POS`} />
        <link rel="manifest" href="/manifest-pos.json" />
        <link rel="apple-touch-icon" href="/icons/apple-touch-icon-pos.png" />
      </head>
      {children}
    </>
  );
}
