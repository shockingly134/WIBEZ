interface Row {
  title: string;
  note?: string;
}

const LIVE: readonly Row[] = [
  { title: "Private friend groups", note: "Joined by invite link." },
  { title: "Group chat" },
  {
    title: "Plans inside a group",
    note: "Everyone votes in, maybe or out. The plan's organiser finalises it.",
  },
  { title: "Several plans in one group", note: "Run them side by side." },
  {
    title: "Expense splitting and settle-up",
    note: "Settle with PayNow QR codes. WIBEZ does not hold member-to-member money.",
  },
  { title: "W, a personal assistant", note: "It drafts things only when a person asks." },
];

const LAB: readonly Row[] = [
  { title: "Private limits", note: "Budget, diet and distance, told to WIBEZ alone." },
  { title: "Fair decisions", note: "A plan the whole group can attend, when one exists." },
  { title: "Non-attribution", note: "The result never says whose limit shaped it." },
  { title: "Fairness memory", note: "It remembers who gave way last time." },
];

export function WorksToday() {
  return (
    <section id="today" className="wz-section wz-today" aria-labelledby="today-title" style={{ scrollMarginTop: 8 }}>
      <div className="wz-wrap">
        <p className="wz-label wz-mono">
          <b>03</b> / What works today
        </p>
        <div className="wz-grid wz-ledger-head">
          <div className="wz-a">
            <h2 className="wz-h2" id="today-title">
              What is live, and what is <span className="wz-serif">still in the lab.</span>
            </h2>
          </div>
        </div>

        <div className="wz-ledger">
          <div className="wz-col wz-col--live">
            <h3>
              In the beta <span className="wz-tag wz-mono" style={{ borderStyle: "solid", color: "var(--violet)", borderColor: "var(--violet)" }}>Live</span>
            </h3>
            <ul>
              {LIVE.map((r) => (
                <li key={r.title}>
                  <div>
                    <strong>{r.title}</strong>
                    {r.note ? <span>{r.note}</span> : null}
                  </div>
                </li>
              ))}
            </ul>
            <p className="wz-ledger-foot">The beta is invite-only. WIBEZ does not book venues for you.</p>
          </div>

          <div className="wz-col wz-col--lab">
            <h3>
              In the lab <span className="wz-tag wz-mono">In development</span>
            </h3>
            <ul>
              {LAB.map((r) => (
                <li key={r.title}>
                  <div>
                    <strong>{r.title}</strong>
                    {r.note ? <span>{r.note}</span> : null}
                  </div>
                </li>
              ))}
            </ul>
            <p className="wz-ledger-foot">
              A tested library, not yet in the app. The preview above runs a simplified version of it.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
