import type { Metadata } from "next";
import type { ReactNode } from "react";
import "@fontsource-variable/schibsted-grotesk";
import "./globals.css";
import { SiteHeader } from "@/components/site-header";

export const metadata: Metadata = {
  title: { default: "Prowider", template: "%s | Prowider" },
  description: "Send one enquiry and reach three service providers.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-IN">
      <body className="min-h-dvh">
        <SiteHeader />
        <main className="mx-auto max-w-7xl px-4 pt-8 pb-16 sm:px-6">{children}</main>
      </body>
    </html>
  );
}
