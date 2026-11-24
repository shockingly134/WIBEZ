import { Hono } from "hono";
import { ok } from "../http";
import { requireAuth } from "../middleware/auth";
import {
  claimFirebaseSuggestions, submitFirebaseSuggestions, getModelInput, submitModelOutput, failModel, assertFeatureEnabled, chooseSuggestion, getSuggestionSet, listSharedSets, reactToSuggestion,
  refineSuggestionSet, removeSuggestion, shareSuggestionSet, startSuggestionSet,
} from "../services/plan-suggestions";

/**
 * "Ask W for options" — docs/PLAN-SUGGESTIONS.md has the full contract.
 * Mounted at "/", so it names its own paths rather than `use("*")`.
 */
export const planSuggestionRoutes = new Hono();
const PATHS = ["/groups/:id/suggestion-sets", "/suggestion-sets/:id", "/suggestion-sets/:id/*", "/suggestions/:id/reaction"] as const;
for (const path of PATHS) planSuggestionRoutes.use(path, requireAuth);
for (const path of PATHS) planSuggestionRoutes.use(path, async (c, next) => { assertFeatureEnabled(); c.header("Cache-Control", "no-store"); await next(); });

const json = (c: { req: { json: () => Promise<unknown> } }) => c.req.json().catch(() => ({}));

planSuggestionRoutes.post("/groups/:id/suggestion-sets", async (c) =>
  ok(c, await startSuggestionSet(c.get("actor"), c.req.param("id"), await json(c)), 202));
planSuggestionRoutes.get("/groups/:id/suggestion-sets", async (c) =>
  ok(c, await listSharedSets(c.get("actor"), c.req.param("id"))));
planSuggestionRoutes.get("/suggestion-sets/:id", async (c) =>
  ok(c, await getSuggestionSet(c.get("actor"), c.req.param("id"))));
planSuggestionRoutes.post("/suggestion-sets/:id/refine", async (c) =>
  ok(c, await refineSuggestionSet(c.get("actor"), c.req.param("id"), await json(c)), 202));
planSuggestionRoutes.delete("/suggestion-sets/:id/suggestions/:suggestionId", async (c) =>
  ok(c, await removeSuggestion(c.get("actor"), c.req.param("id"), c.req.param("suggestionId"))));
planSuggestionRoutes.post("/suggestion-sets/:id/share", async (c) =>
  ok(c, await shareSuggestionSet(c.get("actor"), c.req.param("id"), await json(c))));
planSuggestionRoutes.post("/suggestion-sets/:id/choose", async (c) =>
  ok(c, await chooseSuggestion(c.get("actor"), c.req.param("id"), await json(c)), 201));
planSuggestionRoutes.put("/suggestions/:id/reaction", async (c) =>
  ok(c, await reactToSuggestion(c.get("actor"), c.req.param("id"), await json(c))));

planSuggestionRoutes.get("/suggestion-sets/:id/model-input", async c =>
  ok(c, await getModelInput(c.get("actor"), c.req.param("id"))));
planSuggestionRoutes.post("/suggestion-sets/:id/model-output", async c =>
  ok(c, await submitModelOutput(c.get("actor"), c.req.param("id"), await json(c))));
planSuggestionRoutes.post("/suggestion-sets/:id/model-failed", async c =>
  ok(c, await failModel(c.get("actor"), c.req.param("id"), await json(c))));

// Preserve main's claimed-generation protocol for the existing review screen.
planSuggestionRoutes.post("/suggestion-sets/:id/generation", async c => ok(c, await claimFirebaseSuggestions(c.get("actor"), c.req.param("id"))));
planSuggestionRoutes.post("/suggestion-sets/:id/generation/output", async c => ok(c, await submitFirebaseSuggestions(c.get("actor"), c.req.param("id"), await json(c))));
