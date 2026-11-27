import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const smtp = vi.hoisted(() => ({
  createTransport: vi.fn(),
  sendMail: vi.fn(),
}));
vi.mock("nodemailer", () => ({
  default: { createTransport: smtp.createTransport },
}));

import { mailer, type Mail } from "./mailer";

const message: Mail = {
  to: "recipient@example.test",
  subject: "WIBEZ verification",
  text: "A test message",
};

beforeEach(() => {
  for (const name of ["MAIL_PROVIDER", "SMTP_USER", "SMTP_PASS", "RESEND_API_KEY", "MAIL_FROM"]) {
    vi.stubEnv(name, "");
  }
  smtp.createTransport.mockReset().mockReturnValue({ sendMail: smtp.sendMail });
  smtp.sendMail.mockReset().mockResolvedValue({ messageId: "test" });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("mail transport selection", () => {
  it("sends from authenticated Gmail over TLS when Gmail is selected", async () => {
    vi.stubEnv("MAIL_PROVIDER", "gmail");
    vi.stubEnv("SMTP_USER", "wibez@gmail.com");
    vi.stubEnv("SMTP_PASS", "abcd efgh ijkl mnop");
    vi.stubEnv("RESEND_API_KEY", "re_existing_key");
    vi.stubEnv("MAIL_FROM", "onboarding@resend.dev");

    const selected = mailer();
    expect(selected.name).toBe("gmail");
    await selected.send(message);

    expect(smtp.createTransport).toHaveBeenCalledWith(expect.objectContaining({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: { user: "wibez@gmail.com", pass: "abcdefghijklmnop" },
    }));
    expect(smtp.sendMail).toHaveBeenCalledWith({
      from: { name: "WIBEZ", address: "wibez@gmail.com" },
      ...message,
    });
  });

  it("rejects incomplete Gmail credentials instead of using another transport", () => {
    vi.stubEnv("MAIL_PROVIDER", "gmail");
    vi.stubEnv("SMTP_USER", "wibez@gmail.com");
    vi.stubEnv("RESEND_API_KEY", "re_existing_key");
    vi.stubEnv("MAIL_FROM", "onboarding@resend.dev");
    expect(() => mailer()).toThrow("Gmail SMTP needs SMTP_USER and SMTP_PASS");
    expect(smtp.createTransport).not.toHaveBeenCalled();
  });

  it("keeps Resend selected when its credentials are present", () => {
    vi.stubEnv("RESEND_API_KEY", "re_existing_key");
    vi.stubEnv("MAIL_FROM", "WIBEZ <hello@example.test>");
    expect(mailer().name).toBe("resend");
    expect(smtp.createTransport).not.toHaveBeenCalled();
  });

  it("does not expose SMTP details through send errors", async () => {
    vi.stubEnv("MAIL_PROVIDER", "gmail");
    vi.stubEnv("SMTP_USER", "wibez@gmail.com");
    vi.stubEnv("SMTP_PASS", "abcdefghijklmnop");
    smtp.sendMail.mockRejectedValue({ code: "EAUTH", responseCode: 535 });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(mailer().send(message)).rejects.toThrow("Could not send the email");
    expect(log).toHaveBeenCalledWith("[mail] gmail SMTP failed: EAUTH 535");
  });
  it("keeps Resend error response contents out of logs and thrown errors", async () => {
    vi.stubEnv("MAIL_PROVIDER", "resend");
    vi.stubEnv("RESEND_API_KEY", "test-only-resend-key");
    vi.stubEnv("MAIL_FROM", "hello@example.test");
    const providerBody = "recipient@example.test: synthetic verification code 123456";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(providerBody, { status: 422 })));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(mailer().send(message)).rejects.toThrow("Could not send the email");
    expect(log).toHaveBeenCalledOnce();
    expect(log).toHaveBeenCalledWith("[mail] resend rejected the send: 422");
    expect(JSON.stringify(log.mock.calls)).not.toContain(providerBody);
  });
});
