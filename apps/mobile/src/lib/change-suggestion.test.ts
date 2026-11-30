import { describe, expect, it } from "vitest";
import { SUGGESTION_COPY, NOTE_PRIVACY, changeForm, readChangeForm } from "./change-suggestion";

const NOW = Date.parse("2026-12-01T04:00:00Z");
const plan = {
  status: "quoted", decided_at: "2026-11-30T00:00:00Z", needs_booking: true, headcount_requested: 4,
  preferred_windows: [{ start: "2026-12-05T11:00:00.000Z", end: "2026-12-05T13:00:00.000Z" }], selected_window_index: 0,
};
const key = "7b0f6a2e-1c1d-4a52-9d5e-0f6f4f3d2a11";
const read = (over: Partial<ReturnType<typeof changeForm>>, used = 0) =>
  readChangeForm(plan, used, { ...changeForm(plan), ...over }, key, NOW);

describe("change request form", () => {
  it("starts from the confirmed time and number, in Singapore time", () => {
    expect(changeForm(plan)).toEqual({ start: "2026-12-05 19:00", end: "2026-12-05 21:00", headcount: "4", note: "" });
  });

  it("sends only what differs, and a note on its own is enough", () => {
    expect(read({ headcount: "6" }).body).toEqual({ idempotency_key: key, headcount: 6 });
    expect(read({ note: "  Parking?  " }).body).toEqual({ idempotency_key: key, note: "Parking?" });
    expect(read({ start: "2026-12-06 19:00", end: "2026-12-06 21:00" }).body).toEqual({
      idempotency_key: key, chosen_window: { start: "2026-12-06T11:00:00.000Z", end: "2026-12-06T13:00:00.000Z" },
    });
  });

  it("says what is wrong in plain words", () => {
    expect(read({}).problem).toBe(SUGGESTION_COPY.suggestion_unchanged);
    expect(read({ headcount: "0" }).problem).toBe("Enter at least one person.");
    expect(read({ headcount: "2.5" }).problem).toBe("Enter a whole number of people.");
    expect(read({ start: "2026-11-01 19:00", end: "2026-11-01 21:00" }).problem).toBe("That time has already passed.");
    expect(read({ start: "2026-12-01 20:00", end: "2026-12-01 22:00" }).problem).toBe("Choose a time more than 24 hours away.");
    expect(read({ end: "2026-12-05 18:00" }).problem).toBe("The end must be after the start.");
    expect(read({ start: "tomorrow" }).problem).toBe("Use YYYY-MM-DD HH:mm in Singapore time.");
    expect(read({ headcount: "6" }, 3).problem).toBe("This plan has used its three changes. Start a new plan with your group.");
    expect(read({ note: "Still allowed" }, 3).body).toBeDefined();
  });
});

describe("the note box", () => {
  it("says who sees the note and which AI reads it", () => {
    expect(NOTE_PRIVACY).toMatch(/WIBEZ admin/);
    expect(NOTE_PRIVACY).toMatch(/on this device/);
    expect(NOTE_PRIVACY).toMatch(/Gemini in the cloud \(Google, through Firebase AI Logic\)/);
    expect(NOTE_PRIVACY).toMatch(/venue's public pages/);
    expect(NOTE_PRIVACY).toMatch(/only advises/);
    expect(NOTE_PRIVACY).toMatch(/passes what it noticed to the admin/);
    expect(NOTE_PRIVACY).toMatch(/Other members never see it/);
    expect(NOTE_PRIVACY).not.toMatch(/admin only/);
  });
});
