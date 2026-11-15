import type { Metadata } from "next";
import { Closing, SiteFooter } from "@/components/marketing/closing";
import { DemoSection } from "@/components/marketing/demo-section";
import { Fairness } from "@/components/marketing/fairness";
import { Hero } from "@/components/marketing/hero";
import { HowItDecides } from "@/components/marketing/how-it-decides";
import { SiteHeader } from "@/components/marketing/site-header";
import { WorksToday } from "@/components/marketing/works-today";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
};

export default function HomePage() {
  return (
    <>
      <SiteHeader home />
      <main id="main" tabIndex={-1}>
        <Hero />
        <DemoSection />
        <HowItDecides />
        <WorksToday />
        <Fairness />
        <Closing />
      </main>
      <SiteFooter />
    </>
  );
}
