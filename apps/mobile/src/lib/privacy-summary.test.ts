import { describe, expect, it } from "vitest";
import { ledgerTotals, type LedgerEntry } from "@/ai/ledger";
import { PRIVACY_SECTIONS, activityLine, entryLine } from "./privacy-summary";

const row = (over: Partial<LedgerEntry>): LedgerEntry => ({
  at: "2026-11-27T02:00:00.000Z", task: "draft_from_chat", route: "model", mode: "only_on_device",
  source: "on_device", fieldsSent: [], charsSent: 0, ...over,
});

describe("one ledger row, in plain words", () => {
  it("says nothing was sent for an on-device answer", () => {
    expect(entryLine(row({}))).toBe("On this device · nothing sent");
  });

  it("names the fields and counts the characters for a cloud answer", () => {
    expect(entryLine(row({ task: "compose_options", source: "in_cloud", fieldsSent: ["plan fields", "search results"], charsSent: 2140 })))
      .toBe("Cloud · sent plan fields, search results (2,140 characters)");
  });

  it("does not claim nothing was sent when a cloud call failed partway", () => {
    expect(entryLine(row({ task: "compose_options", source: "unknown", cloudAttempted: true, fieldsSent: ["plan fields"], charsSent: 900 })))
      .toBe("Cloud call failed · may have sent plan fields (900 characters)");
  });

  it("says a failed on-device attempt sent nothing", () => {
    expect(entryLine(row({ source: "unknown" }))).toBe("On this device · failed, nothing sent");
  });

  it("says when nothing ran and the person filled it in", () => {
    expect(entryLine(row({ route: "manual", mode: null, source: null }))).toBe("Not run · you filled it in");
  });
});

describe("the summary line", () => {
  it("is empty until there is something to report", () => {
    expect(activityLine(ledgerTotals([]))).toBeNull();
  });

  it("counts where each action ran and the characters that left", () => {
    const totals = ledgerTotals([
      row({}), row({}), row({}),
      row({ source: "in_cloud", fieldsSent: ["option titles"], charsSent: 1200 }),
      row({ route: "manual", mode: null, source: null }),
    ]);
    expect(activityLine(totals)).toBe("5 AI actions in this browser: 3 on this device, 1 in the cloud, 1 done by hand. 1,200 characters went to the cloud.");
  });

  it("mentions calls that may have reached the cloud, and never rounds them away", () => {
    const totals = ledgerTotals([row({}), row({ source: "unknown", cloudAttempted: true, fieldsSent: ["plan fields"], charsSent: 300 })]);
    expect(activityLine(totals)).toBe("2 AI actions in this browser: 1 on this device, 1 failed partway. Up to 300 characters may have gone to the cloud.");
  });

  it("says plainly when nothing left this browser", () => {
    expect(activityLine(ledgerTotals([row({}), row({})]))).toBe("2 AI actions in this browser: 2 on this device. Nothing went to the cloud.");
  });
});

describe("what stays, what's shared, what's saved", () => {
  const all = PRIVACY_SECTIONS.flatMap((s) => s.items).join(" ");

  it("has the four groups, in order from most to least private", () => {
    expect(PRIVACY_SECTIONS.map((s) => s.key)).toEqual(["device", "confirmed", "choice", "saved"]);
  });

  it("is honest about the cloud paths that do exist", () => {
    // W Assistant runs on WIBEZ's server with Nebius and reads only chats you pick.
    expect(all).toMatch(/W Assistant/);
    expect(all).toMatch(/chats you pick/);
    // Receipts are read on WIBEZ's server; Document AI only with consent.
    expect(all).toMatch(/Document AI only if you allow it/);
    // Saved limits live on WIBEZ's server for ranking; they never go to a cloud model.
    expect(all).toMatch(/saved limits/i);
  });

  it("never promises something stays on the phone that the server keeps", () => {
    const device = PRIVACY_SECTIONS.find((s) => s.key === "device")!.items.join(" ");
    expect(device).not.toMatch(/budget|receipt|calendar/i);
  });
});
