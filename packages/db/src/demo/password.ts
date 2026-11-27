import { randomBytes, scrypt } from "node:crypto";

/**
 * The same format and cost as apps/api/src/services/password.ts, so the API's
 * verifyPassword accepts a demo account's password. If the API changes its
 * parameters, src/__tests__/demo-story.test.ts fails until this follows.
 */
export const SCRYPT = { N: 131072, r: 8, p: 1 } as const;

export function derive(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => scrypt(password, salt, 64,
    { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p, maxmem: 160 * 1024 * 1024 },
    (error, key) => error ? reject(error) : resolve(key)));
}

export async function hashDemoPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("hex")}$${(await derive(password, salt)).toString("hex")}`;
}
