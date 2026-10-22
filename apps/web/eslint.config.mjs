import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { FlatCompat } from "@eslint/eslintrc";

const compat = new FlatCompat({ baseDirectory: dirname(fileURLToPath(import.meta.url)) });

/**
 * Next's recommended rules, plus the two the console genuinely needs relaxed.
 *
 * `next lint` used to prompt for this file interactively, so `pnpm lint` could
 * never complete — it sat waiting for an answer nobody was there to give.
 */
export default [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  { ignores: [".next/**", ".next-production/**", "node_modules/**"] },
  {
    rules: {
      // The console is server-rendered and internal: <a> is a full reload on
      // purpose, so the queue is never showing a stale row after an action.
      "@next/next/no-html-link-for-pages": "off",
      // Admin rows come back as Record<string, any> from one-off SQL shapes
      // that are not worth a type each.
      "@typescript-eslint/no-explicit-any": "off",
    },
  },
];
