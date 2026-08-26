import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";

/**
 * Every response is `{ data }` or `{ error: { code, message } }`. Never a bare
 * value — CLAUDE.md conventions.
 */
export type ApiError = { code: string; message: string };

export class HttpError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "HttpError";
  }
}

export const badRequest = (code: string, m: string) => new HttpError(400, code, m);
export const unauthorized = (m = "Authentication required") =>
  new HttpError(401, "unauthenticated", m);
export const forbidden = (code: string, m: string) => new HttpError(403, code, m);
export const notFound = (code: string, m: string) => new HttpError(404, code, m);
export const conflict = (code: string, m: string) => new HttpError(409, code, m);

export const ok = <T>(c: Context, data: T, status: ContentfulStatusCode = 200) =>
  c.json({ data }, status);

export const fail = (c: Context, e: HttpError) =>
  c.json({ error: { code: e.code, message: e.message } }, e.status);
