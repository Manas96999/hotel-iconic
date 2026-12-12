import { BRAND } from "@/lib/brand";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: `${BRAND.shortName} Captain`,
  description: `${BRAND.name} - Waiter & Captain Order Taking App`,
  manifest: "/manifest-captain.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: `${BRAND.shortName} Captain`,
  },
  icons: {
    icon: "/icons/icon-captain-192.png",
    apple: "/icons/apple-touch-icon-captain.png",
  },
};

export default function CaptainLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      <head>
        <title>{`${BRAND.shortName} Captain`}</title>
        <meta name="apple-mobile-web-app-title" content={`${BRAND.shortName} Captain`} />
        <meta name="application-name" content={`${BRAND.shortName} Captain`} />
        <link rel="manifest" href="/manifest-captain.json" />
        <link rel="apple-touch-icon" href="/icons/apple-touch-icon-captain.png" />
      </head>
      {children}
    </>
  );
}
