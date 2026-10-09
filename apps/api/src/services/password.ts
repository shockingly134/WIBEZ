import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { HttpError } from "../http";

// scrypt N=2^17, r=8, p=1: 128 MiB memory per derivation. Bound concurrency
// so abusive requests cannot queue unbounded memory-heavy password work.
const N = 131072, R = 8, P = 1;
let active = 0;
async function derive(password: string, salt: Buffer): Promise<Buffer> {
  if (active >= 4) throw new HttpError(429, "auth_busy", "Sign-in is busy. Try again shortly.");
  active += 1;
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      scrypt(password, salt, 64, { N, r: R, p: P, maxmem: 160 * 1024 * 1024 },
        (error, key) => error ? reject(error) : resolve(key));
    });
  } finally { active -= 1; }
}
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return `scrypt$${N}$${R}$${P}$${salt.toString("hex")}$${(await derive(password, salt)).toString("hex")}`;
}
export async function verifyPassword(password: string, encoded: string | null): Promise<boolean> {
  const parts = encoded?.split("$");
  const valid = parts?.length === 6 && parts[0] === "scrypt" && parts[1] === String(N)
    && parts[2] === String(R) && parts[3] === String(P)
    && /^[a-f0-9]{32}$/.test(parts[4]!) && /^[a-f0-9]{128}$/.test(parts[5]!);
  // Unknown users and legacy accounts pay the same derivation cost.
  const salt = valid ? Buffer.from(parts![4]!, "hex") : Buffer.alloc(16);
  const expected = valid ? Buffer.from(parts![5]!, "hex") : Buffer.alloc(64);
  const actual = await derive(password, salt);
  return Boolean(valid) && timingSafeEqual(actual, expected);
}
