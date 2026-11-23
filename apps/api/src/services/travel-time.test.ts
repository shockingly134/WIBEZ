import { describe, expect, it, vi } from "vitest";
import { durationToMinutes, googleRoutesProvider, toMatrix } from "./travel-time";

describe("travel time (Routes API adapter)", () => {
  it("turns Google's duration strings into whole minutes, rounding up", () => {
    expect(durationToMinutes("1800s")).toBe(30);
    expect(durationToMinutes("1801s")).toBe(31);
    expect(durationToMinutes("59.5s")).toBe(1);
    expect(durationToMinutes("30m")).toBeNull();
    expect(durationToMinutes(1800)).toBeNull();
  });

  it("places each element by index, treats omitted zero indices as 0, and leaves no-route pairs null", () => {
    const body = [
      { duration: "1200s", condition: "ROUTE_EXISTS" }, // origin 0, destination 0 (proto3 omits zeros)
      { originIndex: 1, destinationIndex: 0, duration: "2400s", condition: "ROUTE_EXISTS" },
      { originIndex: 1, destinationIndex: 1, condition: "ROUTE_NOT_FOUND" },
      { originIndex: 9, destinationIndex: 0, duration: "60s", condition: "ROUTE_EXISTS" }, // out of range: ignored
    ];
    expect(toMatrix(body, 2, 2)).toEqual([[20, null], [40, null]]);
    expect(toMatrix({ error: "x" }, 1, 1)).toEqual([[null]]);
  });

  it("sends only the public place names, transit mode and a field mask", async () => {
    const doFetch = vi.fn(async () => new Response(JSON.stringify([{ duration: "900s", condition: "ROUTE_EXISTS" }])));
    const p = googleRoutesProvider("k", doFetch as unknown as typeof fetch);
    const m = await p.minutes([{ address: "Tampines MRT Station, Singapore" }], [{ address: "Bugis MRT Station, Singapore" }],
      { departure: new Date("2026-11-28T11:00:00Z"), timeoutMs: 1000 });
    expect(m).toEqual([[15]]);
    const [, init] = doFetch.mock.calls[0]! as unknown as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers["X-Goog-FieldMask"]).toContain("duration");
    const body = JSON.parse(init.body as string);
    expect(body).toEqual({
      origins: [{ waypoint: { address: "Tampines MRT Station, Singapore" } }],
      destinations: [{ waypoint: { address: "Bugis MRT Station, Singapore" } }],
      travelMode: "TRANSIT",
      departureTime: "2026-11-28T11:00:00.000Z",
    });
  });

  it("refuses without a key and refuses matrices over Google's transit limit, before any call", async () => {
    const doFetch = vi.fn();
    const place = { address: "x" };
    await expect(googleRoutesProvider("", doFetch as never).minutes([place], [place], { departure: new Date(), timeoutMs: 1 }))
      .rejects.toMatchObject({ code: "travel_unavailable" });
    await expect(googleRoutesProvider("k", doFetch as never).minutes(Array(11).fill(place), Array(10).fill(place), { departure: new Date(), timeoutMs: 1 }))
      .rejects.toMatchObject({ code: "travel_matrix_too_large" });
    expect(doFetch).not.toHaveBeenCalled();
  });

  it("maps an HTTP error to travel_failed", async () => {
    const doFetch = vi.fn(async () => new Response("denied", { status: 403 }));
    await expect(googleRoutesProvider("k", doFetch as unknown as typeof fetch).minutes([{ address: "a" }], [{ address: "b" }], { departure: new Date(), timeoutMs: 1000 }))
      .rejects.toMatchObject({ code: "travel_failed" });
  });
});
