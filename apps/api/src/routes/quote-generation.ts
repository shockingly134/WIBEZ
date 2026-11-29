import { Hono } from "hono";
import { ok } from "../http";
import { requireAuth } from "../middleware/auth";
import { failQuoteDraft, quoteDraftModelInput, submitQuoteDraft } from "../services/quote-generation";

export const quoteGenerationRoutes = new Hono();
quoteGenerationRoutes.use("/quote-requests/:id/*",requireAuth);
quoteGenerationRoutes.use("/quote-requests/:id/*",async(c,next)=>{c.header("Cache-Control","no-store");await next();});
quoteGenerationRoutes.get("/quote-requests/:id/model-input",async c=>ok(c,await quoteDraftModelInput(c.req.param("id"),c.get("actor"))));
quoteGenerationRoutes.post("/quote-requests/:id/output",async c=>ok(c,await submitQuoteDraft(c.req.param("id"),c.get("actor"),await c.req.json().catch(()=>null))));
quoteGenerationRoutes.post("/quote-requests/:id/failed",async c=>ok(c,await failQuoteDraft(c.req.param("id"),c.get("actor"),await c.req.json().catch(()=>null))));
