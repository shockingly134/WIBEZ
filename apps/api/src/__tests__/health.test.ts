import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../db", () => ({ sql: vi.fn() }));
import { sql } from "../db";
import { createApp } from "../app";

const app = createApp();
// Imported services construct SQL fragments; isolate actual request-time queries.
beforeEach(() => vi.clearAllMocks());
afterEach(() => { vi.useRealTimers(); vi.resetAllMocks(); });

describe("health endpoints", () => {
  it("keeps liveness independent of the database and authentication", async () => {
    expect((await app.request("/health")).status).toBe(200);
    expect(sql).not.toHaveBeenCalled();
  });
  it("checks the database without requiring credentials or exposing configuration", async () => {
    vi.mocked(sql).mockReturnValueOnce(Promise.resolve([{}]) as never);
    const response = await app.request("/ready");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ data: { status: "ready" } });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(sql).toHaveBeenCalledTimes(1);
  });
  it("returns a generic 503 for database failures", async () => {
    vi.mocked(sql).mockReturnValueOnce(Promise.reject(new Error("private database credentials")) as never);
    const response = await app.request("/ready");
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: { code: "database_unavailable", message: "Database is not ready." } });
  });
  it("bounds unresponsive probes without accumulating queries or losing late failures", async () => {
    vi.useFakeTimers();
    let fail!: (error: Error) => void;
    vi.mocked(sql).mockReturnValueOnce(new Promise((_, reject) => { fail = reject; }) as never);
    const pending = app.request("/ready");
    const concurrent = app.request("/ready");
    await vi.advanceTimersByTimeAsync(3000);
    expect((await pending).status).toBe(503);
    expect((await concurrent).status).toBe(503);
    expect(sql).toHaveBeenCalledTimes(1);
    fail(new Error("private late failure"));
    await vi.advanceTimersByTimeAsync(0);
    vi.mocked(sql).mockReturnValueOnce(Promise.resolve([{}]) as never);
    expect((await app.request("/ready")).status).toBe(200);
    expect(sql).toHaveBeenCalledTimes(2);
  });
});
