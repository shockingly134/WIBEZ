import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("../services/scheduled-worker", () => ({ runScheduledWorkerTick: vi.fn(async () => 3) }));
import { runScheduledWorkerTick } from "../services/scheduled-worker";
import { createApp } from "../app";
const tick = vi.mocked(runScheduledWorkerTick);
const app = createApp();
const token = "test-only-scheduler-secret-not-a-real-credential";
const path = "/internal/jobs/tick";
beforeEach(() => { vi.stubEnv("JOBS_TOKEN", token); tick.mockReset().mockResolvedValue(3); });
afterEach(() => vi.unstubAllEnvs());

describe("protected scheduler endpoint", () => {
  it("fails closed when server configuration is absent or blank", async () => {
    for (const value of ["", "   "]) {
      vi.stubEnv("JOBS_TOKEN", value);
      const res = await app.request(path, { method: "POST", headers: { "X-Jobs-Token": token } });
      expect(res.status).toBe(503);
      expect(await res.json()).toMatchObject({ error: { code: "jobs_not_configured" } });
    }
    expect(tick).not.toHaveBeenCalled();
  });
  it("rejects missing, wrong-length and same-length incorrect tokens without running work", async () => {
    for (const value of ["", "wrong", "x".repeat(token.length), token + "extra"]) {
      const res = await app.request(path, { method: "POST", headers: { "X-Jobs-Token": value } });
      expect(res.status).toBe(401);
      expect(await res.json()).toMatchObject({ error: { code: "invalid_jobs_token" } });
    }
    expect(tick).not.toHaveBeenCalled();
  });
  it("does not accept user credentials or a query token instead of the scheduler header", async () => {
    const res = await app.request(`${path}?token=${token}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "x-dev-user-id": "not-a-user" } });
    expect(res.status).toBe(401); expect(tick).not.toHaveBeenCalled();
  });
  it("works in production without a user session and awaits exactly one tick", async () => {
    vi.stubEnv("NODE_ENV", "production"); vi.stubEnv("ALLOW_DEV_AUTH", "false");
    let finish!: (value: number) => void;
    tick.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    let responded = false;
    const pending = Promise.resolve(app.request(path, { method: "POST", headers: { "x-jobs-token": token } })).then(res => { responded = true; return res; });
    await vi.waitFor(() => expect(tick).toHaveBeenCalledTimes(1));
    expect(responded).toBe(false); finish(4);
    const res = await pending;
    expect(res.status).toBe(200); expect(await res.json()).toEqual({ data: { processed: 4 } });
    expect(res.headers.get("cache-control")).toBe("no-store");
  });
  it("uses the current secret after rotation", async () => {
    vi.stubEnv("JOBS_TOKEN", "replacement-test-secret");
    expect((await app.request(path, { method: "POST", headers: { "X-Jobs-Token": token } })).status).toBe(401);
    expect((await app.request(path, { method: "POST", headers: { "X-Jobs-Token": "replacement-test-secret" } })).status).toBe(200);
    expect(tick).toHaveBeenCalledTimes(1);
  });
  it("rejects GET without executing a tick", async () => {
    const res = await app.request(path, { headers: { "X-Jobs-Token": token } });
    expect(res.status).toBe(405); expect(res.headers.get("allow")).toBe("POST"); expect(tick).not.toHaveBeenCalled();
  });
  it("returns a retryable error without exposing secrets or provider errors", async () => {
    tick.mockRejectedValueOnce(new Error(`private provider response ${token}`));
    const res = await app.request(path, { method: "POST", headers: { "X-Jobs-Token": token } });
    expect(res.status).toBe(503);
    const body = await res.text(); expect(body).toContain("jobs_tick_failed"); expect(body).not.toContain(token); expect(body).not.toContain("private provider");
  });
});
