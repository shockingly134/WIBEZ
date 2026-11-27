import { afterEach, describe, expect, it, vi } from "vitest";
import { verifiedFirebaseEmail } from "./firebase-email";

const now = Date.parse("2026-10-09T12:00:00Z");
function token(changes: Record<string, unknown> = {}) {
  const payload = { aud: "wibezhackathon", iss: "https://securetoken.google.com/wibezhackathon",
    auth_time: Math.floor(now / 1000), ...changes };
  return `header.${Buffer.from(JSON.stringify(payload)).toString("base64url")}.signature`;
}
afterEach(() => vi.unstubAllGlobals());

describe("Firebase email-link proof", () => {
  it("accepts a recent verified mailbox from Firebase account lookup", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify({ users: [
      { email: " Person@Example.com ", emailVerified: true, disabled: false },
    ] }), { status: 200 }));
    vi.stubGlobal("fetch", fetcher);
    expect(await verifiedFirebaseEmail(token(), now)).toEqual({ email: "person@example.com", issued: now });
    expect(fetcher).toHaveBeenCalledWith(expect.stringContaining("/v1/accounts:lookup?key="),
      expect.objectContaining({ method: "POST", body: JSON.stringify({ idToken: token() }) }));
  });

  it("rejects another Firebase project and stale sign-in before network lookup", async () => {
    const fetcher = vi.fn(); vi.stubGlobal("fetch", fetcher);
    await expect(verifiedFirebaseEmail(token({ aud: "different-project" }), now)).rejects.toThrow();
    await expect(verifiedFirebaseEmail(token({ auth_time: Math.floor(now / 1000) - 601 }), now)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("rejects unverified mailboxes and invalid Firebase tokens", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ users: [
      { email: "person@example.com", emailVerified: false },
    ] }), { status: 200 })).mockResolvedValueOnce(new Response("{}", { status: 401 })));
    await expect(verifiedFirebaseEmail(token(), now)).rejects.toThrow();
    await expect(verifiedFirebaseEmail(token(), now)).rejects.toThrow();
  });
});
