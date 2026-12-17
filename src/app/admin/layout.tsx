import { BRAND } from "@/lib/brand";
import type { Metadata } from "next";
import AdminClientLayout from "./AdminClientLayout";

export const metadata: Metadata = {
  title: `${BRAND.shortName} Admin`,
  description: `${BRAND.name} - Admin & Owner Analytics Backoffice`,
  manifest: "/manifest-owner.json",
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: `${BRAND.shortName} Admin`,
  },
  icons: {
    icon: "/icons/icon-owner-192.png",
    apple: "/icons/apple-touch-icon-owner.png",
  },
};

export default function AdminRootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <>
      <head>
        <title>{`${BRAND.shortName} Admin`}</title>
        <meta name="apple-mobile-web-app-title" content={`${BRAND.shortName} Admin`} />
        <meta name="application-name" content={`${BRAND.shortName} Admin`} />
        <link rel="manifest" href="/manifest-owner.json" />
        <link rel="apple-touch-icon" href="/icons/apple-touch-icon-owner.png" />
      </head>
      <AdminClientLayout>{children}</AdminClientLayout>
    </>
  );
}
