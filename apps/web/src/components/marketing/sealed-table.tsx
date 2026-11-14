"use client";

import { useId, useMemo, useState } from "react";
import type { MemberId, OptionId, PlanMode, Vote } from "@/lib/planning-demo";
import { decidePlan } from "@/lib/planning-demo";
import {
  DEFAULT_LIMITS,
  DEFAULT_VOTES,
  DEMO_MEMBERS,
  DEMO_OPTIONS,
  buildRound,
  type PrivateLimits,
} from "./demo-data";

const VOTES: readonly Vote[] = ["in", "maybe", "out"];

const MODE_WORDS: Record<PlanMode, { title: string; line: string }> = {
  include: { title: "Works for everyone", line: "Everyone can go." },
  majority: { title: "Works for most", line: "Most of the group can go." },
  insufficient_options: {
    title: "No option works yet",
    line: "Nothing on the table clears the bar. Add an option or loosen the plan.",
  },
};

const SEALED_BARS: Record<MemberId, readonly [number, number, number]> = {
  aisyah: [5, 7, 4],
  junwei: [4, 5, 6],
  priya: [6, 6, 3],
  marcus: [5, 4, 5],
  huimin: [4, 8, 4],
};

function dollars(cents: number): string {
  return `S$${(cents / 100).toFixed(0)}`;
}

function optionById(id: OptionId) {
  return DEMO_OPTIONS.find((o) => o.id === id);
}

export function SealedTable() {
  const uid = useId();
  const [limits, setLimits] = useState<Record<MemberId, PrivateLimits>>({ ...DEFAULT_LIMITS });
  const [votes, setVotes] = useState<Record<OptionId, Record<MemberId, Vote>>>(() =>
    Object.fromEntries(Object.entries(DEFAULT_VOTES).map(([k, v]) => [k, { ...v }])),
  );
  const [open, setOpen] = useState<Record<MemberId, boolean>>({});

  const decision = useMemo(() => decidePlan(buildRound(limits, votes)), [limits, votes]);

  const chosen = decision.chosen ? optionById(decision.chosen) : undefined;
  const mode = MODE_WORDS[decision.mode];
  const shortlist = decision.shortlist.flatMap((id) => {
    const o = optionById(id);
    return o ? [o] : [];
  });

  const announcement = chosen
    ? `Recommended: ${chosen.name}, ${dollars(chosen.pricePerHeadCents)} a head. ${mode.title}. Shortlist: ${shortlist
        .map((o) => o.name)
        .join(", ")}.`
    : `${mode.title}. ${mode.line}`;

  function patchLimits(id: MemberId, patch: Partial<PrivateLimits>) {
    setLimits((prev) => ({ ...prev, [id]: { ...prev[id], ...patch } }));
  }

  function setVote(optionId: OptionId, memberId: MemberId, vote: Vote) {
    setVotes((prev) => ({ ...prev, [optionId]: { ...prev[optionId], [memberId]: vote } }));
  }

  const resultKey = `${decision.mode}:${decision.chosen ?? "none"}:${decision.shortlist.join(",")}`;

  return (
    <div className="wz-grid wz-demo-body">
      {/* ---------- private ---------- */}
      <section className="wz-sealed" aria-labelledby={`${uid}-sealed`}>
        <h3 className="wz-panel-title wz-mono" id={`${uid}-sealed`}>
          Only WIBEZ sees
        </h3>
        <p className="wz-panel-sub">
          Five fictional friends. Open a card to change what that person has told WIBEZ privately.
        </p>
        <ul className="wz-members">
          {DEMO_MEMBERS.map((m) => {
            const l = limits[m.id];
            const isOpen = open[m.id] === true;
            const panelId = `${uid}-${m.id}-panel`;
            const bars = SEALED_BARS[m.id];
            return (
              <li key={m.id} className="wz-member" data-open={isOpen}>
                <button
                  type="button"
                  className="wz-member-btn"
                  aria-expanded={isOpen}
                  aria-controls={isOpen ? panelId : undefined}
                  onClick={() => setOpen((prev) => ({ ...prev, [m.id]: !prev[m.id] }))}
                >
                  <span className="wz-member-name">{m.name}</span>
                  <span className="wz-member-state wz-mono">{isOpen ? "Seal it" : "Open"}</span>
                  {!isOpen && (
                    <span className="wz-member-sealed wz-mono" aria-hidden="true">
                      <span>
                        budget <i className="wz-bar" style={{ width: `${bars[0]}ch` }} />
                      </span>
                      <span>
                        diet <i className="wz-bar" style={{ width: `${bars[1]}ch` }} />
                      </span>
                      <span>
                        travel <i className="wz-bar" style={{ width: `${bars[2]}ch` }} />
                      </span>
                    </span>
                  )}
                </button>
                {isOpen && (
                  <div className="wz-member-panel" id={panelId} role="group" aria-label={`${m.name}'s private limits`}>
                    <div className="wz-field">
                      <label htmlFor={`${panelId}-budget`}>
                        <span>Budget ceiling</span>
                        <output htmlFor={`${panelId}-budget`} className="wz-mono">
                          S${l.ceilingDollars}
                        </output>
                      </label>
                      <input
                        id={`${panelId}-budget`}
                        type="range"
                        min={20}
                        max={100}
                        step={1}
                        value={l.ceilingDollars}
                        onChange={(e) => patchLimits(m.id, { ceilingDollars: Number(e.target.value) })}
                      />
                    </div>
                    <div className="wz-field">
                      <label className="wz-switch" htmlFor={`${panelId}-halal`}>
                        <span>Needs halal</span>
                        <input
                          id={`${panelId}-halal`}
                          type="checkbox"
                          role="switch"
                          checked={l.halal}
                          onChange={(e) => patchLimits(m.id, { halal: e.target.checked })}
                        />
                      </label>
                    </div>
                    <div className="wz-field">
                      <label htmlFor={`${panelId}-travel`}>
                        <span>Travel tolerance</span>
                        <output htmlFor={`${panelId}-travel`} className="wz-mono">
                          {l.travelMin} min
                        </output>
                      </label>
                      <input
                        id={`${panelId}-travel`}
                        type="range"
                        min={15}
                        max={60}
                        step={1}
                        value={l.travelMin}
                        onChange={(e) => patchLimits(m.id, { travelMin: Number(e.target.value) })}
                      />
                    </div>
                    <p className="wz-private-note">The group cannot see this card.</p>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </section>

      {/* ---------- public ---------- */}
      <section className="wz-public" aria-labelledby={`${uid}-public`}>
        <h3 className="wz-panel-title wz-mono" id={`${uid}-public`}>
          What the group sees
        </h3>
        <p className="wz-panel-sub">Votes are public. Limits are not.</p>

        <div className="wz-sr" aria-live="polite" aria-atomic="true">
          {announcement}
        </div>

        <div className="wz-result" role="region" aria-label="Result">
          <div className="wz-result-inner" key={resultKey}>
            {chosen ? (
              <>
                <p className="wz-kicker wz-mono">Recommended</p>
                <h4>
                  {chosen.name}
                  <span className="wz-price wz-mono">
                    {dollars(chosen.pricePerHeadCents)} a head · {chosen.halalLabel.toLowerCase()}
                  </span>
                </h4>
              </>
            ) : (
              <>
                <p className="wz-kicker wz-mono">Recommended</p>
                <h4>Nothing yet</h4>
              </>
            )}
            <p className="wz-mode">
              <strong>{mode.title}</strong>
              <span>{mode.line}</span>
            </p>
            {shortlist.length > 0 && (
              <>
                <p className="wz-kicker wz-mono" style={{ margin: "22px 0 0" }}>
                  {chosen ? "Shortlist" : "Closest"}
                </p>
                <ol className="wz-short">
                  {shortlist.map((o, i) => (
                    <li key={o.id} data-first={chosen !== undefined && i === 0}>
                      <i className="wz-mono">{i + 1}</i>
                      <span>{o.name}</span>
                      <b className="wz-mono">{dollars(o.pricePerHeadCents)}</b>
                    </li>
                  ))}
                </ol>
              </>
            )}
            <div className="wz-why">
              <span className="wz-mono">Why</span>
              <span className="wz-bar wz-bar--muted" aria-hidden="true" />
              <p>WIBEZ does not say whose limit it was.</p>
            </div>
          </div>
        </div>

        <h4 className="wz-votes-title wz-mono">Votes</h4>
        {DEMO_OPTIONS.map((o) => (
          <fieldset key={o.id} className="wz-opt">
            <legend>
              {o.name}
              <small className="wz-mono">
                {dollars(o.pricePerHeadCents)} · {o.halalLabel}
              </small>
            </legend>
            {DEMO_MEMBERS.map((m) => {
              const current = votes[o.id]?.[m.id] ?? "maybe";
              return (
                <div className="wz-vrow" key={m.id}>
                  <span>{m.name}</span>
                  <div className="wz-chips" role="radiogroup" aria-label={`${m.name}: ${o.name}`}>
                    {VOTES.map((v) => (
                      <label key={v} className={`wz-chip wz-chip--${v}`}>
                        <input
                          type="radio"
                          name={`${uid}-${o.id}-${m.id}`}
                          value={v}
                          checked={current === v}
                          onChange={() => setVote(o.id, m.id, v)}
                        />
                        <span className="wz-mono">{v}</span>
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
          </fieldset>
        ))}
      </section>

      <div className="wz-strip" aria-hidden="true">
        <b>{chosen ? chosen.name : "Nothing yet"}</b>
        <span className="wz-mono">{mode.title}</span>
      </div>
    </div>
  );
}
