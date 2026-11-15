import { describe, it, expect, vi } from "vitest";
import { ApiClientError, createClient } from "../client";

/**
 * The client's identity handling.
 *
 * A session lasts a month and can be revoked at any time, so an identity going
 * stale mid-use is ordinary rather than exceptional. Before `onUnauthorized`
 * existed the app had no idea it had happened: every screen kept its dead token,
 * showed the same failure, and offered a Retry button that could never work
 * because retrying an expired token fails identically forever.
 */

/** A fetch that answers with one canned response. */
function stubFetch(status: number, body: unknown) {
  return vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  })) as unknown as typeof globalThis.fetch;
}

const unauthenticated = { error: { code: "unauthenticated", message: "Your session has expired." } };

describe("onUnauthorized", () => {
  it("fires when the API says the identity is gone", async () => {
    const onUnauthorized = vi.fn();
    const api = createClient({
      baseUrl: "http://test", fetch: stubFetch(401, unauthenticated),
      getSessionToken: () => "stale", onUnauthorized,
    });

    await expect(api.me()).rejects.toBeInstanceOf(ApiClientError);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it.each(["session", "firebase", "dev"] as const)("ignores a delayed 401 after switching %s identity", async mode => {
    let identity = "old-account";
    let release!: (value: Response) => void;
    let started!: () => void;
    const didStart = new Promise<void>(resolve => { started = resolve; });
    const response = new Promise<Response>(resolve => { release = resolve; });
    const onUnauthorized = vi.fn();
    const api = createClient({
      baseUrl: "http://test",
      getSessionToken: () => mode === "session" ? identity : null,
      getToken: () => mode === "firebase" ? identity : null,
      get devUserId() { return mode === "dev" ? identity : null; },
      fetch: async () => { started(); return response; }, onUnauthorized,
    });
    const pending = api.me();
    await didStart;
    identity = "new-account";
    release(new Response(JSON.stringify(unauthenticated), { status: 401 }));
    await expect(pending).rejects.toBeInstanceOf(ApiClientError);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("does not let a delayed dev 401 clear a newly established session", async () => {
    let session: string | null = null;
    let release!: (value: Response) => void;
    let started!: () => void;
    const didStart = new Promise<void>(resolve => { started = resolve; });
    const response = new Promise<Response>(resolve => { release = resolve; });
    const onUnauthorized = vi.fn();
    const api = createClient({ baseUrl: "http://test", devUserId: "dev-account",
      getSessionToken: () => session, fetch: async () => { started(); return response; }, onUnauthorized });
    const pending = api.me();
    await didStart;
    session = "new-session";
    release(new Response(JSON.stringify(unauthenticated), { status: 401 }));
    await expect(pending).rejects.toBeInstanceOf(ApiClientError);
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("fires for an identity whose account no longer exists", async () => {
    // What a saved dev user produces after a reseed or `db:reset`: the id is
    // well-formed and the API simply has no such account. Same code as an
    // expired session, so the same handler has to clear it — and it has to clear
    // the dev user as well as the session, or the app keeps counting you as
    // signed in and strands you on a Try again button.
    const onUnauthorized = vi.fn();
    const api = createClient({
      baseUrl: "http://test",
      fetch: stubFetch(401, { error: { code: "unauthenticated", message: "No account for this identity" } }),
      devUserId: "gone", onUnauthorized,
    });

    await expect(api.listGroups()).rejects.toThrow("No account for this identity");
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it("stays quiet for a wrong sign-in code", async () => {
    // Also a 401, and emphatically not a lapsed session — signing the caller
    // out here would wipe the session of somebody who simply mistyped.
    const onUnauthorized = vi.fn();
    const api = createClient({
      baseUrl: "http://test",
      fetch: stubFetch(401, { error: { code: "unauthenticated", message: "That code is wrong" } }),
      onUnauthorized,
    });

    await expect(api.verifyCode("ray@example.com", "000000")).rejects.toThrow();
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("stays quiet for a 403", async () => {
    // Being forbidden is not being unknown: a member hitting an admin route
    // should stay signed in.
    const onUnauthorized = vi.fn();
    const api = createClient({
      baseUrl: "http://test",
      fetch: stubFetch(403, { error: { code: "admin_required", message: "Admin access required" } }),
      getSessionToken: () => "live", onUnauthorized,
    });

    await expect(api.me()).rejects.toThrow();
    expect(onUnauthorized).not.toHaveBeenCalled();
  });

  it("stays quiet when the server simply breaks", async () => {
    const onUnauthorized = vi.fn();
    const api = createClient({
      baseUrl: "http://test",
      fetch: stubFetch(500, { error: { code: "internal_error", message: "Something went wrong" } }),
      getSessionToken: () => "live", onUnauthorized,
    });

    await expect(api.me()).rejects.toThrow();
    expect(onUnauthorized).not.toHaveBeenCalled();
  });
});

describe("which credential goes on the wire", () => {
  const captured = () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return { ok: true, status: 200, json: async () => ({ data: {} }) };
    }) as unknown as typeof globalThis.fetch;
    return { fetch, calls };
  };

  const authHeader = (init: RequestInit) =>
    (init.headers as Record<string, string>).authorization;

  it("sends a session token under its own scheme, not Bearer", async () => {
    // Firebase tokens and session tokens are verified in completely different
    // ways; sending one under the other's scheme is how an auth bug hides.
    const { fetch, calls } = captured();
    await createClient({ baseUrl: "http://test", fetch, getSessionToken: () => "sess" }).me();
    expect(authHeader(calls[0]!.init)).toBe("Session sess");
  });

  it("prefers a session over a Firebase token", async () => {
    const { fetch, calls } = captured();
    await createClient({
      baseUrl: "http://test", fetch,
      getSessionToken: () => "sess", getToken: () => "firebase",
    }).me();
    expect(authHeader(calls[0]!.init)).toBe("Session sess");
  });

  it("falls back to the dev header only when there is no real identity", async () => {
    const { fetch, calls } = captured();
    await createClient({ baseUrl: "http://test", fetch, devUserId: "dev-id" }).me();
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers["x-dev-user-id"]).toBe("dev-id");
    expect(headers.authorization).toBeUndefined();
  });

  it("never sends the dev header once somebody is really signed in", async () => {
    const { fetch, calls } = captured();
    await createClient({
      baseUrl: "http://test", fetch, getSessionToken: () => "sess", devUserId: "dev-id",
    }).me();
    const headers = calls[0]!.init.headers as Record<string, string>;
    expect(headers["x-dev-user-id"]).toBeUndefined();
  });
});

describe("vote", () => {
  const castVote = async (windowPrefs?: number[], planVersion?: number) => {
    const fetch = vi.fn(async (_url: unknown, _init?: unknown) => ({
      ok: true, status: 200, json: async () => ({ data: {} }),
    }));
    const api = createClient({
      baseUrl: "http://test", fetch: fetch as unknown as typeof globalThis.fetch,
      getSessionToken: () => "t",
    });
    await api.vote("req-1", "in", windowPrefs, planVersion);
    const [url, init] = fetch.mock.calls[0]!;
    const request = init as RequestInit;
    return { url: String(url), method: request.method, body: JSON.parse(String(request.body)) };
  };

  it("sends the plan version the voter saw when it is provided", async () => {
    const sent = await castVote([0], 3);
    expect(sent.url).toBe("http://test/requests/req-1/vote");
    expect(sent.method).toBe("PUT");
    expect(sent.body).toEqual({ vote: "in", window_prefs: [0], plan_version: 3 });
  });

  it("omits plan_version entirely when none is provided", async () => {
    const { body } = await castVote([0]);
    expect(body).toEqual({ vote: "in", window_prefs: [0] });
    expect("plan_version" in body).toBe(false);
  });
});

describe("planning constraints and waitlist", () => {
  const recorder = (data: unknown = {}) => vi.fn(async (_url: unknown, _init?: unknown) => ({
    ok: true, status: 200, json: async () => ({ data }),
  }));
  const sent = (fetch: ReturnType<typeof recorder>, i = 0) => {
    const [url, init] = fetch.mock.calls[i]!;
    const request = init as RequestInit;
    return {
      url: String(url), method: request.method,
      body: request.body === undefined ? undefined : JSON.parse(String(request.body)),
      headers: request.headers as Record<string, string>,
    };
  };

  it("reads, replaces and deletes only the caller's own row, under /me", async () => {
    const fetch = recorder({ exists: false });
    const api = createClient({ baseUrl: "http://test", fetch: fetch as unknown as typeof globalThis.fetch, getSessionToken: () => "t" });
    await api.getMyPlanningConstraints("g1");
    await api.putMyPlanningConstraints("g1", { halal_required: true, budget_limit_cents: 4000 });
    await api.deleteMyPlanningConstraints("g1");
    expect(sent(fetch, 0)).toMatchObject({ url: "http://test/groups/g1/planning-constraints/me", method: "GET", body: undefined });
    expect(sent(fetch, 1)).toMatchObject({ url: "http://test/groups/g1/planning-constraints/me", method: "PUT",
      body: { halal_required: true, budget_limit_cents: 4000 } });
    expect(sent(fetch, 2)).toMatchObject({ url: "http://test/groups/g1/planning-constraints/me", method: "DELETE" });
  });

  it("surfaces the comfort-above-limit code as an ApiClientError", async () => {
    const api = createClient({ baseUrl: "http://test", getSessionToken: () => "t",
      fetch: stubFetch(400, { error: { code: "budget_comfort_above_limit", message: "Your comfortable budget cannot be above your limit" } }) });
    await expect(api.putMyPlanningConstraints("g1", { budget_limit_cents: 1, budget_comfort_cents: 2 }))
      .rejects.toMatchObject({ status: 400, code: "budget_comfort_above_limit" });
  });

  it("posts the waitlist body as given and works with no identity at all", async () => {
    const fetch = recorder({ ok: true });
    const api = createClient({ baseUrl: "http://test", fetch: fetch as unknown as typeof globalThis.fetch });
    await expect(api.joinWaitlist({ email: "a@example.com", consent: true, source: "landing" })).resolves.toEqual({ ok: true });
    const request = sent(fetch);
    expect(request).toMatchObject({ url: "http://test/waitlist", method: "POST",
      body: { email: "a@example.com", consent: true, source: "landing" } });
    expect(request.headers.authorization).toBeUndefined();
    expect(request.headers["x-dev-user-id"]).toBeUndefined();
  });
});
