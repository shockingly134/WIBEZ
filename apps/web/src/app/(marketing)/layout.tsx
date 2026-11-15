import type { Metadata } from "next";
import { fontVars } from "@/components/marketing/fonts";
import { siteUrl } from "@/components/marketing/site-config";
import "./marketing.css";

const TITLE = "WIBEZ: tell it your limits. The group only sees a plan that works.";
const DESCRIPTION =
  "Group chat and activity planning for friends in Singapore. Say your limits privately; the group sees a plan that works, and nobody learns whose limit shaped it. Invite-only beta.";

export const metadata: Metadata = {
  metadataBase: siteUrl(),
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
    <div className={`wz-root ${fontVars}`}>
      <a className="wz-skip" href="#main">
        Skip to content
      </a>
      {children}
    </div>
  );
}
