import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Exercise the real invitation route and app logging without a database or providers.
const { query } = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("../db", () => ({ sql: query }));
import { createApp } from "../app";

const token = "synthetic-private-invitation";
let info: ReturnType<typeof vi.spyOn>;
let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  query.mockReset();
  info = vi.spyOn(console, "info").mockImplementation(() => {});
  error = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("request log privacy", () => {
  it("logs an invitation route template rather than its capability or query", async () => {
    query.mockResolvedValue([{ expires_at: new Date(Date.now() + 60_000), max_uses: 5, use_count: 0,
      revoked_at: null, archived_at: null, group_name: "Synthetic group", member_count: 1 }]);
    const res = await createApp().request(`/invites/${token}?private=synthetic-query`);
    expect(res.status).toBe(200);
    expect(info).toHaveBeenCalledWith(expect.stringMatching(/^GET \/invites\/:token 200 \d+ms$/));
    expect(JSON.stringify([...info.mock.calls, ...error.mock.calls])).not.toMatch(/synthetic-private-invitation|synthetic-query/);
  });

  it("redacts invitation path values and exception messages on server errors too", async () => {
    query.mockRejectedValue(new Error("synthetic-private-database-detail"));
    const res = await createApp().request(`/invites/${token}`);
    expect(res.status).toBe(500);
    expect(error).toHaveBeenCalledWith("API request failed", { path: "/invites/:token", code: "unhandled" });
    expect(info).toHaveBeenCalledWith(expect.stringMatching(/^GET \/invites\/:token 500 \d+ms$/));
    expect(JSON.stringify([...info.mock.calls, ...error.mock.calls])).not.toMatch(/synthetic-private/);
    expect(await res.text()).not.toContain("synthetic-private");
  });

  it("does not log caller-controlled unmatched path contents", async () => {
    const res = await createApp().request(`/unknown/${token}`);
    expect([401, 404]).toContain(res.status);
    expect(info).toHaveBeenCalledOnce();
    expect(JSON.stringify(info.mock.calls)).not.toContain(token);
  });
});
