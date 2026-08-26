import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";

/**
 * Walk up from the current working directory to the workspace root and load
 * its .env. Keeps the packages CommonJS — `import.meta` would force every
 * consumer, including the Expo and Next bundlers, onto ESM for no gain.
 */
export function loadRootEnv(): void {
  let dir = process.cwd();
  for (let i = 0; i < 6; i++) {
    if (existsSync(resolve(dir, "pnpm-workspace.yaml"))) break;
    const parent = dirname(dir);
    if (parent === dir) return;
    dir = parent;
  }
  const file = resolve(dir, ".env");
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]!] === undefined) {
      process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
    }
  }
}
