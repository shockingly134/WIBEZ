import { describe, expect, it } from "vitest";
import type { QuoteWorkflow } from "@wibez/core";
import { parseQuoteTime, quoteRequestControls, quoteTimeInput } from "./quote-workflow";

const workflow = (status: NonNullable<QuoteWorkflow["latest"]>["status"] | null, remaining = 10, revisions = 3): QuoteWorkflow => ({
  usage: { limit: 10, used: 10 - remaining, remaining, reset_at: "2026-12-01T16:00:00Z" },
  revisions: { limit: 3, used: 3 - revisions, remaining: revisions },
  latest: status ? { id: "quote-request", request_id: "plan", requested_by: "organiser", revision_number: 0, status, snapshot: { venue_name: "Same venue", activity_type: "badminton", chosen_window: { start: "2026-12-05T11:00:00Z", end: "2026-12-05T13:00:00Z" }, headcount: 4, source_url: null }, created_at: "2026-12-01T00:00:00Z", error: null, quote_id: null } : null,
});
const plan = { status: "queued" as const, decided_at: "2026-12-01T00:00:00Z" };
describe("quote request controls", () => {
  it("requires confirmed details, even for a legacy queued plan", () => {
    expect(quoteRequestControls({ ...plan, decided_at: null }, workflow(null)).initial).toBe(false);
    expect(quoteRequestControls(plan, workflow(null)).initial).toBe(true);
  });
  it("blocks new requests at the daily cap but keeps an existing request resumable", () => {
    expect(quoteRequestControls(plan, workflow(null, 0)).initial).toBe(false);
    expect(quoteRequestControls(plan, workflow("failed", 0)).resume).toBe(true);
  });
  it("a rejected quote does not restore a daily allowance and still needs revision capacity", () => {
    expect(quoteRequestControls(plan, workflow("rejected", 0)).revise).toBe(false);
    expect(quoteRequestControls(plan, workflow("rejected", 9, 0)).revise).toBe(false);
    expect(quoteRequestControls(plan, workflow("rejected", 9, 3)).revise).toBe(true);
  });
  it("prevents another request while preparing or awaiting admin, and revisions after acceptance", () => {
    for (const status of ["preparing", "awaiting_model", "awaiting_admin"] as const) expect(quoteRequestControls(plan, workflow(status))).toMatchObject({ pending: true, initial: false, revise: false });
    expect(quoteRequestControls({ ...plan, status: "accepted" }, workflow("approved")).revise).toBe(false);
  });
});
describe("Singapore quote change times", () => {
  it("round trips Singapore wall time without the computer timezone", () => {
    expect(quoteTimeInput("2026-12-05T11:00:00Z")).toBe("2026-12-05 19:00");
    expect(parseQuoteTime("2026-12-05 19:00")).toBe("2026-12-05T11:00:00.000Z");
  });
  it("refuses malformed and rolled-over dates", () => {
    for (const text of ["tomorrow", "2026-02-30 19:00", "2026-12-05 25:00"]) expect(() => parseQuoteTime(text)).toThrow();
  });
});
