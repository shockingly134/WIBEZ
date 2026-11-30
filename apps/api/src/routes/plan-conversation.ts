import { Hono } from "hono";
import { ok } from "../http";
import { requireAuth } from "../middleware/auth";
import { readConversation, sendOrganiserMessage, submitSuggestion, withdrawSuggestion } from "../services/plan-conversation";

/** The organiser's side of the private conversation; the admin's side is in routes/admin.ts. */
export const planConversationRoutes = new Hono();
for (const path of ["/requests/:id/conversation", "/requests/:id/conversation/messages", "/requests/:id/change-suggestions", "/requests/:id/change-suggestions/:suggestionId/withdraw"]) {
  planConversationRoutes.use(path, requireAuth);
}
const body = (c: { req: { json: () => Promise<unknown> } }) => c.req.json().catch(() => null);

planConversationRoutes.get("/requests/:id/conversation", async (c) => ok(c, await readConversation(c.get("actor"), c.req.param("id"))));
planConversationRoutes.post("/requests/:id/conversation/messages", async (c) =>
  ok(c, await sendOrganiserMessage(c.get("actor"), c.req.param("id"), await body(c)), 201));
planConversationRoutes.post("/requests/:id/change-suggestions", async (c) => {
  const { suggestion, created } = await submitSuggestion(c.get("actor"), c.req.param("id"), await body(c));
  return ok(c, suggestion, created ? 201 : 200);
});
planConversationRoutes.post("/requests/:id/change-suggestions/:suggestionId/withdraw", async (c) =>
  ok(c, await withdrawSuggestion(c.get("actor"), c.req.param("id"), c.req.param("suggestionId"))));
