import type { Metadata } from "next";
import { Bricolage_Grotesque, Instrument_Serif, JetBrains_Mono } from "next/font/google";
import "./marketing.css";

const display = Bricolage_Grotesque({
  subsets: ["latin"],
  variable: "--font-display",
  display: "swap",
});

const serif = Instrument_Serif({
  subsets: ["latin"],
  weight: "400",
  style: "italic",
  variable: "--font-serif",
  display: "swap",
});

const mono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  display: "swap",
});

const TITLE = "WIBEZ: tell it your limits. The group only sees a plan that works.";
const DESCRIPTION =
  "Group chat and activity planning for friends in Singapore. Say your limits privately; the group sees a plan that works, and nobody learns whose limit shaped it. Invite-only beta.";

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"),
  title: TITLE,
  description: DESCRIPTION,
  openGraph: {
    title: TITLE,
    description: DESCRIPTION,
    type: "website",
    locale: "en_SG",
    siteName: "WIBEZ",
  },
};

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`wz-root ${display.variable} ${serif.variable} ${mono.variable}`}>
      <a className="wz-skip" href="#main">
        Skip to content
      </a>
      {children}
    </div>
  );
}
