import { readFileSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";

/** The workspace root, found by walking up for `pnpm-workspace.yaml`. */
function workspaceRoot(): string | null {
  let dir = process.cwd();
  for (let i = 0; i < 8; i++) {
    if (existsSync(resolve(dir, "pnpm-workspace.yaml"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
  return null;
}

/**
 * Walk up from the current working directory to the workspace root and load
 * its .env. Keeps the packages CommonJS — `import.meta` would force every
 * consumer, including the Expo and Next bundlers, onto ESM for no gain.
 *
 * Returns the file it loaded, or null. The caller decides whether a missing
 * .env is fatal, because it depends who is asking: the API cannot start without
 * one, while a unit test that never touches the database does not care.
 */
export function loadRootEnv(): string | null {
  const root = workspaceRoot();
  if (!root) return null;

  const file = resolve(root, ".env");
  if (!existsSync(file)) return null;

  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]!] === undefined) {
      process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, "");
    }
  }
  return file;
}

/**
 * Load the root .env and insist on the variables named.
 *
 * The point is the error. `.env` is gitignored, so a fresh clone has none, and
 * every tool that needed one failed in its own vocabulary about its own
 * internals — drizzle-kit said `url: undefined`, which names neither the
 * variable nor the file, and sends you looking at the database config instead
 * of at a file that is not there.
 */
export function requireRootEnv(...names: string[]): void {
  const loaded = loadRootEnv();
  const missing = names.filter((n) => !process.env[n]);
  if (missing.length === 0) return;

  const root = workspaceRoot() ?? process.cwd();
  throw new Error(
    [
      `Missing ${missing.join(", ")}.`,
      loaded
        ? `Loaded ${loaded}, but ${missing.length === 1 ? "it does not set that" : "it does not set those"}.`
        : `No .env at ${root}/.env — it is gitignored, so a fresh clone has none.`,
      "",
      "  cp .env.example .env",
      "",
      "Then fill in the values it asks for.",
    ].join("\n"),
  );
}
