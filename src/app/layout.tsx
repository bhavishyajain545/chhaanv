import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque, Hind } from "next/font/google";
import "./globals.css";
import { LangProvider } from "@/components/lang";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";

const display = Bricolage_Grotesque({ variable: "--font-display", subsets: ["latin"], display: "swap" });
const body = Hind({
  variable: "--font-body",
  subsets: ["latin", "devanagari"],
  weight: ["400", "500", "600", "700"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Chhaanv · heat-safe shift planner for outdoor crews",
  description:
    "Chhaanv turns the hourly forecast into a heat-safe work plan for outdoor crews: start time, midday break and work/rest minutes for every hour, shared on WhatsApp in Hindi.",
  openGraph: {
    title: "Chhaanv · heat-safe shift planner for outdoor crews",
    description: "The same day's work, moved into the shade of the clock.",
    type: "website",
  },
};

export const viewport: Viewport = { themeColor: "#0f6b5c", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable} h-full antialiased`}>
      <body className="min-h-full flex flex-col">
        <LangProvider>
          <a
            href="#main"
            className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded-md focus:bg-ink focus:px-3 focus:py-2 focus:text-paper"
          >
            Skip to content / मुख्य हिस्से पर जाएँ
          </a>
          <SiteHeader />
          <main id="main" className="flex-1">
            {children}
          </main>
          <SiteFooter />
        </LangProvider>
      </body>
    </html>
  );
}
