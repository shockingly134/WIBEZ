import { Hono } from "hono";
import { z } from "zod";
import { badRequest, ok } from "../http";
import { requireAuth } from "../middleware/auth";
import { quoteRequestDto, quoteWorkflow, rejectQuote, reserveQuoteRequest } from "../services/quote-workflow";
import { prepareQuoteGeneration } from "../services/quote-generation";
import { plansForViewer } from "../services/plan-privacy";

export const quoteWorkflowRoutes = new Hono();
for (const path of ["/requests/:id/quote-workflow", "/requests/:id/quote-requests", "/requests/:id/reject-quote"]) quoteWorkflowRoutes.use(path, requireAuth);
quoteWorkflowRoutes.get("/requests/:id/quote-workflow", async c => ok(c, await quoteWorkflow(c.get("actor"), c.req.param("id"))));
quoteWorkflowRoutes.post("/requests/:id/quote-requests", async c => {
  const actor = c.get("actor");
  const { row, created } = await reserveQuoteRequest(actor, c.req.param("id"), await c.req.json().catch(() => null));
  if (created || row.status === "failed") await prepareQuoteGeneration(row.id as string, actor);
  const workflow = await quoteWorkflow(actor, row.request_id as string);
  return ok(c, workflow.latest?.id === row.id ? workflow.latest : quoteRequestDto(row), created ? 201 : 200);
});
quoteWorkflowRoutes.post("/requests/:id/reject-quote", async c => {
  const body = z.object({ quote_id: z.string().uuid() }).strict().safeParse(await c.req.json().catch(() => null));
  if (!body.success) throw badRequest("invalid_body", "Choose the quote to reject");
  const actor = c.get("actor");
  return ok(c, plansForViewer(await rejectQuote(actor, c.req.param("id"), body.data.quote_id), actor));
});
