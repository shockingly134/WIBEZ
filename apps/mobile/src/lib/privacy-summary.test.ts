import { describe, expect, it } from "vitest";
import { ledgerTotals, type LedgerEntry } from "@/ai/ledger";
import { PRIVACY_BRANCHES, PRIVACY_NEVER, PRIVACY_PHONE, activityLine, activityShares, entryLine } from "./privacy-summary";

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

describe("the flow diagram: what stays, what's shared, what's saved", () => {
  const branch = (key: string) => PRIVACY_BRANCHES.find((b) => b.key === key)!;
  const everything = [PRIVACY_PHONE.items, ...PRIVACY_BRANCHES.map((b) => b.items), PRIVACY_NEVER].flat().join(" ");

  it("starts on the phone and branches three ways, in order from most to least controlled", () => {
    expect(PRIVACY_BRANCHES.map((b) => b.key)).toEqual(["confirmed", "choice", "stored"]);
    expect(PRIVACY_BRANCHES.map((b) => b.when)).toEqual(["After the organiser confirms", "Only when you choose", "Saved so the app works"]);
  });

  it("never lists on the phone anything the server keeps", () => {
    expect(PRIVACY_PHONE.items.join(" ")).not.toMatch(/budget|receipt|calendar|saved limits/i);
  });

  it("is honest about every path to a cloud model that exists", () => {
    expect(branch("confirmed").to).toMatch(/Gemini/);
    expect(branch("confirmed").items.join(" ")).toMatch(/confirmed/);
    // W Assistant runs on WIBEZ's server with Nebius and reads only chats you pick.
    expect(branch("choice").items.join(" ")).toMatch(/W Assistant.*chats you pick.*Nebius/);
    // Receipts: Document AI only with consent.
    expect(branch("choice").items.join(" ")).toMatch(/Document AI only if you allow it/);
    // Messages live on WIBEZ's server, and reach cloud AI only through the W Assistant.
    expect(branch("stored").items.join(" ")).toMatch(/messages.*only through W Assistant/i);
  });

  it("says where the note on a change request goes, and never lists it as staying on the phone", () => {
    const cloud = branch("confirmed").items.join(" ");
    expect(cloud).toMatch(/change request.*note.*venue's public pages/i);
    expect(cloud).toMatch(/passes what it noticed to the admin/);
    expect(PRIVACY_PHONE.items.join(" ")).not.toMatch(/change request/i);
  });

  it("says what happens to contact details given to a venue", () => {
    expect(branch("stored").items.join(" ")).toMatch(/contact details for a venue.*only when you agree.*deleted after the event/i);
    expect(branch("confirmed").items.join(" ")).not.toMatch(/contact details/i);
  });

  it("names what is never sent, including the activity list itself", () => {
    expect(PRIVACY_NEVER.join(" ")).toMatch(/saved limits/i);
    expect(PRIVACY_NEVER.join(" ")).toMatch(/stays in this browser/);
    expect(everything).not.toMatch(/never leaves WIBEZ/i);
  });
});

describe("the activity bar", () => {
  it("splits this browser's actions into shares that always add up to 100", () => {
    const totals = ledgerTotals([
      row({}), row({}), row({ source: "in_cloud", fieldsSent: ["option titles"], charsSent: 10 }),
    ]);
    const shares = activityShares(totals);
    expect(shares.map((s) => [s.key, s.count, s.percent])).toEqual([["device", 2, 67], ["cloud", 1, 33]]);
    expect(shares.reduce((sum, s) => sum + s.percent, 0)).toBe(100);
  });

  it("keeps a failed cloud call visible as its own slice", () => {
    const shares = activityShares(ledgerTotals([row({}), row({ source: "unknown", cloudAttempted: true, fieldsSent: ["plan fields"], charsSent: 5 })]));
    expect(shares.map((s) => s.key)).toEqual(["device", "maybe"]);
  });

  it("is empty with nothing to show", () => {
    expect(activityShares(ledgerTotals([]))).toEqual([]);
  });
});
