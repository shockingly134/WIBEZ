import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "WIBEZ — a group chat that can actually book things",
  description:
    "Your group decides what it wants to do. The host turns the chat into a booking request. A real person books it and sends everyone a receipt.",
  openGraph: {
    title: "WIBEZ — a group chat that can actually book things",
    description: "Plan it in the chat. Someone books it. Everyone gets a receipt.",
    type: "website",
  },
};

/** A fake thread. The product's whole pitch is what happens inside a group chat. */
const THREAD = [
  { who: "them", name: "Siti", body: "anyone free saturday?" },
  { who: "me", body: "im down. badminton?" },
  { who: "them", name: "Arun", body: "yes pls, been ages" },
  { who: "host", name: "Host", body: "Badminton, Saturday, 4 of you, up to S$15 each. Putting it in the queue." },
  { who: "host", name: "Host", body: "Booked — OCBC Arena, 7pm. S$16.00 each, receipt in your email." },
] as const;

function Step({ n, title, body }: { n: string; title: string; body: string }) {
  return (
    <div>
      <div className="text-brand-primary font-mono text-sm mb-3">{n}</div>
      <h3 className="text-lg font-semibold mb-2">{title}</h3>
      <p className="text-neutral-400 text-sm leading-relaxed">{body}</p>
    </div>
  );
}

export default function HomePage() {
  return (
    <main className="min-h-screen bg-neutral-950 text-white">
      <section className="max-w-5xl mx-auto px-6 pt-24 pb-20 grid md:grid-cols-2 gap-16 items-center">
        <div>
          <p className="text-brand-primary text-sm font-medium tracking-wide mb-5">
            Singapore · 18+
          </p>
          <h1 className="text-4xl sm:text-5xl font-bold tracking-tight leading-[1.08]">
            A group chat that can actually{" "}
            <span className="text-brand-primary">book things</span>
          </h1>
          <p className="text-lg text-neutral-400 mt-6 leading-relaxed max-w-lg">
            Your group decides what it wants to do. The group&apos;s host turns the
            conversation into a booking request. A real person books it and everyone
            gets a receipt with the actual costs on it.
          </p>

          <div className="flex flex-wrap gap-3 mt-9">
            <a href="/feed"
               className="bg-brand-primary hover:bg-brand-primary-dark transition
                          text-white font-semibold px-6 py-3.5 rounded-xl">
              See what people are doing
            </a>
          </div>

          <p className="text-sm text-neutral-500 mt-6 max-w-md leading-relaxed">
            Planning something that needs no booking? The host helps you settle a time
            and gets out of the way. That stays free, always.
          </p>
        </div>

        {/* The pitch is the thread, so show the thread. */}
        <div className="rounded-3xl border border-neutral-800 bg-neutral-900/40 p-5 space-y-2.5">
          {THREAD.map((m, i) => (
            <div key={i} className={m.who === "me" ? "flex justify-end" : "flex justify-start"}>
              <div className={[
                "max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed",
                m.who === "me" && "bg-brand-primary text-white rounded-br-md",
                m.who === "them" && "bg-neutral-800 text-neutral-100 rounded-bl-md",
                m.who === "host" && "bg-[#3a1520] text-neutral-200 rounded-bl-md border border-brand-primary/25",
              ].filter(Boolean).join(" ")}>
                {m.who !== "me" && (
                  <p className={`text-xs mb-1 ${m.who === "host" ? "text-brand-primary" : "text-neutral-400"}`}>
                    {m.name}{m.who === "host" ? " · host" : ""}
                  </p>
                )}
                {m.body}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="border-t border-neutral-800/60">
        <div className="max-w-5xl mx-auto px-6 py-20 grid md:grid-cols-3 gap-12">
          <Step n="01" title="Talk it out"
                body="Same as any group chat. Someone floats an idea and it either sticks or it doesn't." />
          <Step n="02" title="The host writes it up"
                body="Activity, dates, how many of you, what you'd pay. It runs the vote and submits it — nobody has to fill in a form." />
          <Step n="03" title="A person books it"
                body="Not a bot. Someone checks it's doable, quotes the real cost, books it, and sends the receipt." />
        </div>
      </section>

      <section className="border-t border-neutral-800/60">
        <div className="max-w-5xl mx-auto px-6 py-20">
          <h2 className="text-2xl font-bold tracking-tight mb-3">What it costs</h2>
          <p className="text-neutral-400 max-w-2xl leading-relaxed">
            S$2 a head when we book it. The venue&apos;s cost is passed through at what it
            actually cost, itemised on the receipt. No silent margin — a hidden markup on
            a S$14 bowling game is how you lose a group permanently.
          </p>
          <p className="text-neutral-500 text-sm mt-6">
            Self-organised is free. Always.
          </p>
        </div>
      </section>

      <footer className="border-t border-neutral-800/60">
        <div className="max-w-5xl mx-auto px-6 py-10 flex flex-wrap gap-x-8 gap-y-3
                        text-sm text-neutral-500">
          <span className="text-neutral-300 font-semibold">WIBEZ</span>
          <a href="/feed" className="hover:text-neutral-300">Feed</a>
          <span className="ml-auto">18+ · Singapore</span>
        </div>
      </footer>
    </main>
  );
}
