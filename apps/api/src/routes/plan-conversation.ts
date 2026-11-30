import { Hono } from "hono";
import { ok } from "../http";
import { requireAuth } from "../middleware/auth";
import { askToCancel, respondToProposal } from "../services/change-proposals";
import { changeCheckModelInput, failChangeCheck, submitChangeCheck, submitDeviceCheck } from "../services/change-check";
import { readConversation, sendOrganiserMessage, submitSuggestion, withdrawSuggestion } from "../services/plan-conversation";

/** The organiser's side of the private conversation; the admin's side is in routes/admin.ts. */
export const planConversationRoutes = new Hono();
for (const path of ["/requests/:id/conversation", "/requests/:id/conversation/messages", "/requests/:id/change-suggestions", "/requests/:id/change-suggestions/:suggestionId/withdraw"]) {
  planConversationRoutes.use(path, requireAuth);
}
for (const path of ["/requests/:id/conversation/cancel-request", "/requests/:id/proposals/:proposalId/respond"]) {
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

planConversationRoutes.post("/requests/:id/conversation/cancel-request", async (c) => {
  const { created } = await askToCancel(c.get("actor"), c.req.param("id"), await body(c));
  return ok(c, { requested: true }, created ? 201 : 200);
});
planConversationRoutes.post("/requests/:id/proposals/:proposalId/respond", async (c) =>
  ok(c, await respondToProposal(c.get("actor"), c.req.param("id"), c.req.param("proposalId"), await body(c))));

/** W's advice, run by the organiser's browser. None of these changes the request's status. */
planConversationRoutes.use("/change-suggestions/:suggestionId/*", requireAuth, async (c, next) => {
  c.header("Cache-Control", "no-store");
  await next();
});
planConversationRoutes.get("/change-suggestions/:suggestionId/model-input", async (c) =>
  ok(c, await changeCheckModelInput(c.req.param("suggestionId"), c.get("actor"))));
planConversationRoutes.post("/change-suggestions/:suggestionId/check-output", async (c) =>
  ok(c, await submitChangeCheck(c.req.param("suggestionId"), c.get("actor"), await body(c))));
planConversationRoutes.post("/change-suggestions/:suggestionId/check-failed", async (c) =>
  ok(c, await failChangeCheck(c.req.param("suggestionId"), c.get("actor"), await body(c))));
planConversationRoutes.post("/change-suggestions/:suggestionId/device-check", async (c) =>
  ok(c, await submitDeviceCheck(c.req.param("suggestionId"), c.get("actor"), await body(c))));
