import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { rankSuggestions } from "@wibez/core";
import { CHAT, MEMBERS, OPTIONS, REACTIONS, chatTime, demoSaturday, sgtIso } from "../demo/story";
import { SCRYPT, derive, hashDemoPassword } from "../demo/password";

const dollars = (cents: number) => (cents / 100).toFixed(2);

describe("judge demo story", () => {
  it("reads every price off the venue's own quoted line", () => {
    for (const o of OPTIONS) {
      if (o.price_min_cents === null) { expect(o.price_max_cents).toBeNull(); continue; }
      expect(o.source).toContain(dollars(o.price_min_cents));
      if (o.price_max_cents !== o.price_min_cents) {
        // Climb Central's upper figure is entry plus the rental set; every other upper price is quoted as is.
        const quoted = o.source.includes(dollars(o.price_max_cents!));
        const summed = o.venue_name.startsWith("Climb Central") && o.price_max_cents === 3140 + 900 && o.source.includes("9.00");
        expect(quoted || summed).toBe(true);
      }
      if (o.hours_snippet) expect(o.hours_snippet.length).toBeLessThanOrEqual(200);
      expect(o.source_url).toMatch(/^https:\/\//);
    }
  });

  it("never claims a booking or availability in option copy (the database CHECK)", () => {
    for (const o of OPTIONS) expect(`${o.title} ${o.why_it_fits}`).not.toMatch(/booked|reserved|confirmed|available/i);
  });

  it("fits Draft from chat: at most 50 lines, all within 14 days, all in the past, oldest first", () => {
    const now = new Date("2026-11-24T06:00:00.000Z");
    expect(CHAT.length).toBeLessThanOrEqual(50);
    const times = CHAT.map(([d, t]) => chatTime(now, d, t).getTime());
    for (const t of times) {
      expect(t).toBeLessThan(now.getTime());
      expect(now.getTime() - t).toBeLessThan(14 * 86_400_000);
    }
    expect([...times].sort((a, b) => a - b)).toEqual(times);
  });

  it("plans a Saturday at least four days ahead, in Singapore time", () => {
    expect(demoSaturday(new Date("2026-11-24T06:00:00.000Z"))).toBe("2026-11-28");
    // Thursday 01:00 in Singapore is still Wednesday in UTC.
    expect(demoSaturday(new Date("2026-11-25T17:00:00.000Z"))).toBe("2026-12-05");
    expect(sgtIso("2026-11-28", "14:00")).toBe("2026-11-28T06:00:00.000Z");
  });

  it("only reacts with members and options that exist", () => {
    const keys = new Set(MEMBERS.map((m) => m.key));
    for (const [who, i] of REACTIONS) {
      expect(keys.has(who)).toBe(true);
      expect(OPTIONS[i]).toBeDefined();
    }
  });

  it("gives the engine a real problem: karaoke is the one everyone can go to, and the gate keeps that private", () => {
    const r = rankSuggestions({
      suggestions: OPTIONS.map((o, i) => ({
        id: `o${i}`, price_min_cents: o.price_min_cents, price_max_cents: o.price_max_cents,
        source_text: `${o.source} ${o.hours_snippet ?? ""}`, availability: o.hours_snippet ? "hours_listed" : "not_checked",
        activity_type: o.activity_type,
      })),
      members: MEMBERS.map((m) => ({
        user_id: m.key,
        limits: m.profile ? {
          user_id: m.key, halal_required: m.profile.halal_required, budget_limit_cents: m.profile.budget_limit_cents,
          budget_comfort_cents: m.profile.budget_comfort_cents, has_car: false, travel_comfort_min: 45,
          weekday_late_ok: m.profile.weekday_late_ok, priority_factor: m.profile.priorities[0] ?? null,
        } : null,
      })),
      reactions: REACTIONS.map(([u, i, reaction]) => ({ suggestion_id: `o${i}`, user_id: u, reaction })),
      windowEndIso: "2026-11-28T13:00:00.000Z",
    });
    expect(r.decision.chosen).toBe("o1");
    const climb = r.decision.trace.options.find((o) => o.optionId === "o0")!;
    expect(climb.attendable).not.toContain("weiming");
    // Naming karaoke would hint at someone's budget, so nothing is singled out.
    expect(r.public.release_view).toBe("none");
    expect(r.public.top).toBeNull();
  });

  it("hashes passwords exactly as the API verifies them", async () => {
    const api = readFileSync(join(__dirname, "../../../../apps/api/src/services/password.ts"), "utf8");
    expect(api).toContain(`const N = ${SCRYPT.N}, R = ${SCRYPT.r}, P = ${SCRYPT.p};`);
    const encoded = await hashDemoPassword("a demo password");
    const parts = encoded.split("$");
    expect(parts).toHaveLength(6);
    expect(parts.slice(0, 4)).toEqual(["scrypt", String(SCRYPT.N), String(SCRYPT.r), String(SCRYPT.p)]);
    expect(parts[4]).toMatch(/^[a-f0-9]{32}$/);
    expect((await derive("a demo password", Buffer.from(parts[4]!, "hex"))).toString("hex")).toBe(parts[5]);
  });
});
