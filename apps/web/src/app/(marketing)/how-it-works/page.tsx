import type { Metadata } from "next";
import Link from "next/link";
import { Closing, SiteFooter } from "@/components/marketing/closing";
import { pageMeta } from "@/components/marketing/page-meta";
import { Redact } from "@/components/marketing/redact";
import {
  FigureInclude,
  FigureNone,
  FigureSoft,
  FigureVeto,
  FigureVotes,
} from "@/components/marketing/rule-figures";
import { SiteHeader } from "@/components/marketing/site-header";

export const metadata: Metadata = pageMeta({
  title: "How WIBEZ works: private limits, a plan the group can attend",
  description:
    "The argument behind WIBEZ: why the tightest budget should not speak first, how the planning solver decides, and which parts are tested today and which are only designed.",
  path: "/how-it-works",
});

const CONTENTS = [
  { href: "#problem", n: "01", label: "The problem" },
  { href: "#idea", n: "02", label: "The idea" },
  { href: "#solver", n: "03", label: "How the solver decides" },
  { href: "#architecture", n: "04", label: "Why architecture" },
  { href: "#proof", n: "05", label: "Tested and designed" },
  { href: "#limits", n: "06", label: "What it will not do" },
] as const;

const RULES = [
  {
    fig: <FigureVeto />,
    title: "A hard limit is a veto.",
    body: "If an option breaks a member’s hard limit, that member cannot attend it. The solver never counts them as able to attend. The tests check this on randomised inputs.",
  },
  {
    fig: <FigureSoft />,
    title: "A soft preference lowers the score. It never vetoes.",
    body: "A preference pulls an option’s score down, and the option stays on the table. Only a hard limit removes an option for a member.",
  },
  {
    fig: <FigureVotes />,
    title: "Votes count once per person.",
    body: "In, maybe and out are counted one per person. Nobody’s vote counts twice.",
  },
  {
    fig: <FigureInclude />,
    title: "A plan everyone can attend comes first, unless it costs the rest too much.",
    body: "If every member can attend an option, that option is preferred. If taking it would cost the rest of the group too much, the solver can choose a plan most of the group can attend instead.",
  },
  {
    fig: <FigureNone />,
    title: "When nothing works, it says so.",
    body: "If no option works, the result says that no option works.",
  },
] as const;

export default function HowItWorksPage() {
  return (
    <>
      <SiteHeader />
      <main id="main" tabIndex={-1}>
        <section className="wz-hero" aria-labelledby="hiw-title">
          <div className="wz-wrap">
            <div className="wz-grid">
              <div className="wz-main">
                <h1 id="hiw-title">
                  In a group chat, the tightest budget has to <span className="wz-serif">speak first.</span>
                </h1>
                <p className="wz-hero-copy">
                  Say you cannot afford it, or cannot eat there, in front of everyone. Or say nothing and
                  drop out. WIBEZ is built around a third option.
                </p>
                <div className="wz-hero-actions">
                  <span className="wz-tag wz-mono">In development</span>
                  <span className="wz-mono wz-small-note">
                    Parts of this page describe a design. Each part says whether it is built.
                  </span>
                </div>
              </div>
              <div className="wz-aside">
                <nav className="wz-record wz-mono wz-contents" aria-label="On this page">
                  <header>
                    <span>On this page</span>
                  </header>
                  <ol>
                    {CONTENTS.map((c) => (
                      <li key={c.href}>
                        <a href={c.href}>
                          <b>{c.n}</b> {c.label}
                        </a>
                      </li>
                    ))}
                  </ol>
                </nav>
              </div>
            </div>
          </div>
        </section>

        {/* 01 problem */}
        <section id="problem" className="wz-section" aria-labelledby="problem-title" style={{ scrollMarginTop: 8 }}>
          <div className="wz-wrap">
            <p className="wz-label wz-mono">
              <b>01</b> / The problem
            </p>
            <div className="wz-grid wz-split">
              <div className="wz-split-a">
                <h2 className="wz-h2" id="problem-title">
                  Two ways out, <span className="wz-serif">both public.</span>
                </h2>
                <p className="wz-prose">
                  A friend group is choosing where to go. One person has a lower budget than the rest.
                  Another has a dietary rule. In a group chat there are two moves. Say so, in front of
                  everyone. Or stay silent and drop out.
                </p>
                <p className="wz-prose">
                  The first turns a private limit into a public one. The second means the group plans
                  without someone who wanted to come.
                </p>
              </div>
              <figure className="wz-split-b wz-chat">
                <div className="wz-chat-body wz-mono" aria-hidden="true">
                  <p>
                    <b>Nina</b> Saturday, the tasting menu?
                  </p>
                  <p>
                    <b>Ben</b> In.
                  </p>
                  <p>
                    <b>Sam</b> In.
                  </p>
                  <p className="wz-chat-quiet">
                    <b>
                      <Redact w={4} tone="muted" />
                    </b>{" "}
                    <Redact w={12} tone="muted" />
                  </p>
                </div>
                <figcaption className="wz-mono">
                  Illustration, with fictional people. The fourth member has a reason, and says nothing.
                </figcaption>
              </figure>
            </div>
          </div>
        </section>

        {/* 02 idea */}
        <section id="idea" className="wz-section" aria-labelledby="idea-title" style={{ scrollMarginTop: 8 }}>
          <div className="wz-wrap">
            <p className="wz-label wz-mono">
              <b>02</b> / The idea
            </p>
            <div className="wz-grid wz-how-head">
              <div className="wz-a">
                <span className="wz-tag wz-mono" style={{ marginBottom: 20 }}>
                  In development
                </span>
                <h2 className="wz-h2" id="idea-title">
                  Limits go to WIBEZ. <span className="wz-serif">The group gets a plan.</span>
                </h2>
              </div>
            </div>
            <div className="wz-rooms">
              <div className="wz-room wz-room--sealed">
                <h3 className="wz-mono">Private, one per member</h3>
                <dl className="wz-mono">
                  <div>
                    <dt>budget ceiling</dt>
                    <dd>
                      <Redact w={6} tone="violet" label="hidden" />
                    </dd>
                  </div>
                  <div>
                    <dt>diet</dt>
                    <dd>
                      <Redact w={9} tone="violet" label="hidden" />
                    </dd>
                  </div>
                  <div>
                    <dt>travel</dt>
                    <dd>
                      <Redact w={4} tone="violet" label="hidden" />
                    </dd>
                  </div>
                </dl>
              </div>
              <div className="wz-room-arrow" aria-hidden="true">
                <svg viewBox="0 0 120 40" focusable="false">
                  <path d="M4 20 H104 M90 8 L106 20 L90 32" fill="none" className="g-cyan-stroke" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <span className="wz-mono">WIBEZ checks</span>
              </div>
              <div className="wz-room wz-room--public">
                <h3 className="wz-mono">The group sees</h3>
                <p className="wz-room-plan">A plan that works.</p>
                <p className="wz-small-note">No names. No reasons.</p>
              </div>
            </div>
            <div className="wz-grid wz-idea-copy">
              <div className="wz-idea-text">
                <p className="wz-prose">
                  Each person tells WIBEZ their limits on their own: a budget ceiling, a dietary rule, how
                  far they will travel. The group never sees them. WIBEZ checks every option against every
                  member&rsquo;s limits and puts a plan in front of the group.
                </p>
                <p className="wz-prose">
                  This is the design. The solver that does the checking is built and tested as a library.
                  Entering private limits is not yet in the app.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* 03 solver */}
        <section id="solver" className="wz-section" aria-labelledby="solver-title" style={{ scrollMarginTop: 8 }}>
          <div className="wz-wrap">
            <p className="wz-label wz-mono">
              <b>03</b> / How the solver decides
            </p>
            <div className="wz-grid wz-solver">
              <div className="wz-solver-head">
                <span className="wz-tag wz-mono" style={{ marginBottom: 20 }}>
                  Built and tested, not yet in the app
                </span>
                <h2 className="wz-h2" id="solver-title">
                  Five rules, <span className="wz-serif">in plain words.</span>
                </h2>
                <p className="wz-prose">
                  The solver is plain arithmetic. It scores every option against every member&rsquo;s
                  private limits. The same inputs always give the same answer. Money is whole cents, never
                  decimals.
                </p>
              </div>
              <ol className="wz-rules">
                {RULES.map((r, i) => (
                  <li key={r.title} className="wz-rule">
                    <span className="wz-rule-n wz-mono">{String(i + 1).padStart(2, "0")}</span>
                    <div className="wz-fig">{r.fig}</div>
                    <div className="wz-rule-text">
                      <h3>{r.title}</h3>
                      <p>{r.body}</p>
                    </div>
                  </li>
                ))}
              </ol>
            </div>
          </div>
        </section>

        {/* 04 architecture */}
        <section id="architecture" className="wz-section wz-arch" aria-labelledby="arch-title" style={{ scrollMarginTop: 8 }}>
          <div className="wz-wrap">
            <p className="wz-label wz-mono">
              <b>04</b> / Why architecture
            </p>
            <div className="wz-grid wz-how-head">
              <div className="wz-a">
                <span className="wz-tag wz-tag--design wz-mono" style={{ marginBottom: 20 }}>
                  Designed, not built yet
                </span>
                <h2 className="wz-h2" id="arch-title">
                  Privacy that does not depend on <span className="wz-serif">good manners.</span>
                </h2>
              </div>
            </div>
            <ol className="wz-wallfig">
              <li>
                <h3 className="wz-mono">Private records</h3>
                <p>Budgets, diets, distance.</p>
              </li>
              <li>
                <h3 className="wz-mono">Solver</h3>
                <p>Reads them. Returns a plan.</p>
              </li>
              <li className="wz-wallfig-after">
                <span className="wz-wall-label wz-mono">No private records past this line</span>
                <h3 className="wz-mono">Assistant</h3>
                <p>Is handed the plan only.</p>
              </li>
              <li>
                <h3 className="wz-mono">The group</h3>
                <p>Sees the plan.</p>
              </li>
            </ol>
            <div className="wz-grid wz-idea-copy">
              <div className="wz-idea-text">
                <p className="wz-prose">
                  An assistant that holds everyone&rsquo;s private limits and is asked to be discreet can
                  still repeat them. Discretion is a promise, and a promise can be broken by a clever
                  question.
                </p>
                <p className="wz-prose">
                  So the design runs the other way. The assistant that talks to the group is only ever
                  handed the plan. It is never given private records, so it has nothing to repeat.
                </p>
                <p className="wz-prose">
                  W, the assistant in the beta today, drafts when you ask, and nothing is posted to a
                  group until you approve it.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* 05 proof */}
        <section id="proof" className="wz-section wz-today" aria-labelledby="proof-title" style={{ scrollMarginTop: 8 }}>
          <div className="wz-wrap">
            <p className="wz-label wz-mono">
              <b>05</b> / Tested and designed
            </p>
            <div className="wz-grid wz-ledger-head">
              <div className="wz-a">
                <h2 className="wz-h2" id="proof-title">
                  What the tests prove, and <span className="wz-serif">what is only a plan.</span>
                </h2>
              </div>
            </div>
            <div className="wz-ledger">
              <div className="wz-col wz-col--live">
                <h3>
                  Tested today <span className="wz-tag wz-tag--solid wz-mono">Library only</span>
                </h3>
                <ul>
                  <li>
                    <div>
                      <strong>It scores every option against every member&rsquo;s private limits.</strong>
                      <span>Covered by unit tests.</span>
                    </div>
                  </li>
                  <li>
                    <div>
                      <strong>It decides between a plan everyone can attend and a plan most can attend.</strong>
                      <span>Covered by unit tests.</span>
                    </div>
                  </li>
                  <li>
                    <div>
                      <strong>A member who fails a hard limit is never counted as able to attend.</strong>
                      <span>Checked by a randomised property test.</span>
                    </div>
                  </li>
                  <li>
                    <div>
                      <strong>The same inputs always give the same answer.</strong>
                      <span>Checked by a randomised property test.</span>
                    </div>
                  </li>
                  <li>
                    <div>
                      <strong>Money is integer cents.</strong>
                      <span>Covered by unit tests.</span>
                    </div>
                  </li>
                </ul>
                <p className="wz-ledger-foot">
                  Tested means tests on the library. It does not mean the feature is in the app.
                </p>
              </div>
              <div className="wz-col wz-col--lab">
                <h3>
                  Only designed <span className="wz-tag wz-tag--design wz-mono">Designed, not built yet</span>
                </h3>
                <ul className="wz-designed">
                  <li>
                    <div>
                      <strong>The attribution check</strong>
                      <span>Bounds how much any release can shift what one member can infer about another.</span>
                    </div>
                  </li>
                  <li>
                    <div>
                      <strong>Fairness memory across outings</strong>
                      <span>Remembers who gave way last time. Not built.</span>
                    </div>
                  </li>
                  <li>
                    <div>
                      <strong>An assistant that is never given private records</strong>
                      <span>The structure in section 04. Not built.</span>
                    </div>
                  </li>
                </ul>
                <p className="wz-ledger-foot">
                  The full list of what is live is on the home page.
                </p>
                <Link className="wz-textlink wz-mono" href="/#today">
                  What works today
                </Link>
              </div>
            </div>
          </div>
        </section>

        {/* 06 will not do */}
        <section id="limits" className="wz-section wz-nots" aria-labelledby="nots-title" style={{ scrollMarginTop: 8 }}>
          <div className="wz-wrap">
            <p className="wz-label wz-mono">
              <b>06</b> / What it will not do
            </p>
            <div className="wz-grid wz-how-head">
              <div className="wz-a">
                <span className="wz-tag wz-tag--design wz-mono" style={{ marginBottom: 20 }}>
                  Designed, not built yet
                </span>
                <h2 className="wz-h2" id="nots-title">
                  Three things <span className="wz-serif">it leaves out.</span>
                </h2>
              </div>
            </div>
            <ul className="wz-not-list">
              <li>
                <p className="wz-not-line">
                  It does not say whose limit it was. <Redact w={5} tone="muted" />
                </p>
                <p className="wz-not-note">
                  A result can say that a plan works. It will not say who made another option fail.
                </p>
              </li>
              <li>
                <p className="wz-not-line">It does not invent a cover story.</p>
                <p className="wz-not-note">
                  No made-up reason to explain why an option was dropped. A false reason would be a lie to
                  the group.
                </p>
              </li>
              <li>
                <p className="wz-not-line">When every true explanation would point at someone, it says less.</p>
                <p className="wz-not-note">
                  Sometimes any honest reason names a person. Then the result says less. It does not swap
                  in a made-up one.
                </p>
              </li>
            </ul>
            <p className="wz-small-note wz-not-foot">
              These are design rules for the attribution check, which is not built yet.
            </p>
          </div>
        </section>

        <Closing />
      </main>
      <SiteFooter />
    </>
  );
}
