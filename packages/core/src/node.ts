/**
 * Node-only helpers.
 *
 * Kept off the main entry point deliberately: `@wibez/core` is imported by the
 * Expo app, and React Native has no `node:fs`. Anything touching a Node builtin
 * belongs here and is imported as `@wibez/core/node`.
 */
export * from "./env-file";
