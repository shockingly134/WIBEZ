import { describe, expect, it } from "vitest";
import { sgCompactRange, sgCompactStart, sgInstant, sgParts } from "./format";

describe("Singapore wall clock", () => {
  it("reads the Singapore date and time of an instant", () => {
    expect(sgParts("2026-11-21T11:00:00.000Z")).toMatchObject({ year: 2026, month: 11, day: 21, weekday: 6, hour: 19, minute: 0 });
  });
  it("rolls into the next Singapore day after 16:00 UTC", () => {
    expect(sgParts("2026-11-21T17:30:00.000Z")).toMatchObject({ day: 22, weekday: 0, hour: 1, minute: 30 });
  });
  it("builds the UTC instant for a Singapore wall-clock time", () => {
    expect(new Date(sgInstant(2026, 11, 21, 19)).toISOString()).toBe("2026-11-21T11:00:00.000Z");
    expect(new Date(sgInstant(2026, 1, 1, 3)).toISOString()).toBe("2025-12-31T19:00:00.000Z");
  });
});

describe("compact time labels", () => {
  it("shows a start as day, date and clock", () => {
    expect(sgCompactStart("2026-11-21T11:00:00.000Z")).toBe("Sat 21 Nov, 7pm");
  });
  it("fits a same-day range on one short line, keeping minutes when present", () => {
    expect(sgCompactRange("2026-10-01T03:28:00.000Z", "2026-10-01T05:28:00.000Z")).toBe("Thu 1 Oct, 11:28am–1:28pm");
  });
  it("names noon and midnight correctly", () => {
    expect(sgCompactRange("2026-10-01T04:00:00.000Z", "2026-10-01T06:00:00.000Z")).toBe("Thu 1 Oct, 12pm–2pm");
    expect(sgCompactStart("2026-10-01T16:00:00.000Z")).toBe("Fri 2 Oct, 12am");
  });
  it("shows both dates when the range crosses a Singapore midnight", () => {
    expect(sgCompactRange("2026-12-31T14:00:00.000Z", "2026-12-31T17:00:00.000Z")).toBe("Thu 31 Dec, 10pm – Fri 1 Jan, 1am");
  });
});
