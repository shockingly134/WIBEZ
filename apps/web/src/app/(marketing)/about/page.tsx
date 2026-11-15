import type { Metadata } from "next";
import Link from "next/link";
import { Closing, SiteFooter } from "@/components/marketing/closing";
import { pageMeta } from "@/components/marketing/page-meta";
import { SiteHeader } from "@/components/marketing/site-header";

export const metadata: Metadata = pageMeta({
  title: "About WIBEZ: group chat and planning for friends in Singapore",
  description:
    "What WIBEZ is for, who it is for, and four working principles that are true of the product today.",
  path: "/about",
});

const PRINCIPLES = [
  {
    title: "Private limits stay private by design.",
    body: "The assistant that talks to the group is designed never to be handed private records, so it has nothing to repeat. This is a design, not yet built.",
    href: "/how-it-works#architecture",
    link: "How it works, section 04",
  },
  {
    title: "The status list says what is live and what is not.",
    body: "Every feature on this site carries a tag. “In development” and “Designed, not built yet” mean what they say.",
    href: "/#today",
    link: "What works today",
  },
  {
    title: "Numbers come from the database, never from a language model.",
    body: "Amounts and counts are computed from stored data. A language model is not asked to produce them.",
    href: null,
    link: null,
  },
  {
    title: "An assistant acts only when asked.",
    body: "W drafts when you ask, and you approve before anything is posted to a group.",
    href: null,
    link: null,
  },
] as const;

export default function AboutPage() {
  return (
    <>
      <SiteHeader />
      <main id="main" tabIndex={-1}>
        <section className="wz-hero" aria-labelledby="about-title">
          <div className="wz-wrap">
            <div className="wz-grid">
              <div className="wz-main">
                <h1 id="about-title">
                  Plans that nobody has to <span className="wz-serif">apologise</span> for.
                </h1>
                <p className="wz-hero-copy">
                  WIBEZ is group chat and activity planning for friend groups that already exist. You keep
                  the group. WIBEZ helps it settle on something to do, without anyone explaining their
                  budget in front of everyone.
                </p>
              </div>
            </div>
          </div>
        </section>

        <section className="wz-section" aria-labelledby="for-title">
          <div className="wz-wrap">
            <p className="wz-label wz-mono">
              <b>01</b> / What it is for
            </p>
            <div className="wz-grid wz-split">
              <div className="wz-split-a">
                <h2 className="wz-h2" id="for-title">
                  One chat, <span className="wz-serif">one plan.</span>
                </h2>
              </div>
              <div className="wz-split-b wz-prose-stack">
                <p className="wz-prose">
                  In the beta, a group has a chat, plans that members vote on in, maybe or out, and
                  expense splitting with settle-up by PayNow QR code. WIBEZ does not hold money between
                  members.
                </p>
                <p className="wz-prose">
                  The part WIBEZ is built around is the plan itself: choosing an option without making
                  anyone say what they can&rsquo;t afford, or can&rsquo;t eat. That part is in
                  development.
                </p>
                <Link className="wz-textlink wz-mono" href="/how-it-works">
                  How it works
                </Link>
              </div>
            </div>
          </div>
        </section>

        <section className="wz-section wz-whofor" aria-labelledby="who-title">
          <div className="wz-wrap">
            <p className="wz-label wz-mono">
              <b>02</b> / Who it is for
            </p>
            <p className="wz-who-line" id="who-title">
              Existing friend groups in <span className="wz-serif">Singapore.</span>
            </p>
            <p className="wz-prose wz-who-note">
              A group is private and is joined by invite link. The beta is invite-only.
            </p>
          </div>
        </section>

        <section className="wz-section" aria-labelledby="principles-title">
          <div className="wz-wrap">
            <p className="wz-label wz-mono">
              <b>03</b> / Working principles
            </p>
            <h2 className="wz-h2 wz-principles-head" id="principles-title">
              Four rules <span className="wz-serif">we hold to.</span>
            </h2>
            <ol className="wz-principles">
              {PRINCIPLES.map((p, i) => (
                <li key={p.title}>
                  <span className="wz-principle-n wz-mono">{String(i + 1).padStart(2, "0")}</span>
                  <div>
                    <h3>{p.title}</h3>
                    <p>{p.body}</p>
                    {p.href ? (
                      <Link className="wz-textlink wz-mono" href={p.href}>
                        {p.link}
                      </Link>
                    ) : null}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <Closing />
      </main>
      <SiteFooter />
    </>
  );
}
