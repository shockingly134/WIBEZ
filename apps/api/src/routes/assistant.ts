import { Hono } from "hono";
import { z } from "zod";
import { AssistantActionKindSchema } from "@wibez/core";
import { sql } from "../db";
import { badRequest, conflict, fail, HttpError, notFound, ok } from "../http";
import { requireAuth } from "../middleware/auth";
import { approveAssistantAction, assistantOverview, assistantSettings, assistantThread, createAssistantAction, ownConversation, sendAssistantMessage, validateAction } from "../services/assistant";
import { beginCalendarConnection, calendarConflicts, calendarStatus, disconnectCalendar, finishCalendarConnection, previewPlanCalendar, removePlanCalendar, syncPlanCalendar } from "../services/calendar";

export const assistantRoutes=new Hono();
assistantRoutes.use("/assistant/*",requireAuth);
assistantRoutes.use("/assistant/*",async(c,next)=>{c.header("Cache-Control","no-store");await next();});
const uuid=(id:string)=>{const p=z.string().uuid().safeParse(id);if(!p.success)throw badRequest("invalid_id","Invalid identifier.");return p.data;};
async function body<T extends z.ZodTypeAny>(c:{req:{json:()=>Promise<unknown>}},schema:T):Promise<z.output<T>>{const p=schema.safeParse(await c.req.json().catch(()=>({})));if(!p.success)throw badRequest("invalid_body",p.error.issues.map(i=>i.message).join("; "));return p.data;}

assistantRoutes.get("/assistant/overview",async(c)=>ok(c,await assistantOverview(c.get("actor"))));
assistantRoutes.get("/assistant/settings",async(c)=>ok(c,await assistantSettings(c.get("actor").id)));
assistantRoutes.put("/assistant/settings",async(c)=>{
  const p=await body(c,z.object({memory_enabled:z.boolean()}).strict());const id=c.get("actor").id;
  await sql`INSERT INTO assistant_settings(user_id,memory_enabled) VALUES(${id},${p.memory_enabled}) ON CONFLICT(user_id) DO UPDATE SET memory_enabled=excluded.memory_enabled,updated_at=now()`;
  return ok(c,p);
});
assistantRoutes.get("/assistant/conversations",async(c)=>ok(c,await sql`SELECT id,title,created_at,updated_at FROM assistant_conversations WHERE user_id=${c.get("actor").id} ORDER BY updated_at DESC LIMIT 100`));
assistantRoutes.post("/assistant/conversations",async(c)=>{const p=await body(c,z.object({title:z.string().trim().min(1).max(100).optional()}).strict());const [row]=await sql`INSERT INTO assistant_conversations(user_id,title) VALUES(${c.get("actor").id},${p.title??"New conversation"}) RETURNING id,title,created_at,updated_at`;return ok(c,row,201);});
assistantRoutes.delete("/assistant/conversations/:id",async(c)=>{await sql`DELETE FROM assistant_conversations WHERE id=${uuid(c.req.param("id"))}::uuid AND user_id=${c.get("actor").id}`;return ok(c,{deleted:true});});
assistantRoutes.get("/assistant/conversations/:id/messages",async(c)=>ok(c,await assistantThread(c.get("actor").id,uuid(c.req.param("id")))));
assistantRoutes.post("/assistant/conversations/:id/messages",async(c)=>{
  const p=await body(c,z.object({content:z.string().trim().min(1).max(4000),group_ids:z.array(z.string().uuid()).max(3).default([]),client_nonce:z.string().uuid().optional()}).strict());
  return ok(c,await sendAssistantMessage(c.get("actor"),uuid(c.req.param("id")),p));
});
assistantRoutes.get("/assistant/actions",async(c)=>{
  const conversationId=c.req.query("conversation_id");if(conversationId)await ownConversation(c.get("actor").id,uuid(conversationId));
  return ok(c,await sql`SELECT id,conversation_id,kind,payload,status,revision,result,error,created_at FROM assistant_actions WHERE user_id=${c.get("actor").id} ${conversationId?sql`AND conversation_id=${conversationId}::uuid`:sql``} ORDER BY created_at DESC LIMIT 100`);
});
assistantRoutes.post("/assistant/actions",async(c)=>{const p=await body(c,z.object({kind:AssistantActionKindSchema,payload:z.record(z.unknown()),conversation_id:z.string().uuid().optional()}).strict());return ok(c,await createAssistantAction(c.get("actor"),p.kind,p.payload,p.conversation_id),201);});
assistantRoutes.patch("/assistant/actions/:id",async(c)=>{
  const p=await body(c,z.object({payload:z.record(z.unknown()),revision:z.number().int().positive()}).strict());const id=uuid(c.req.param("id"));const actor=c.get("actor");
  const [current]=await sql`SELECT kind,status FROM assistant_actions WHERE id=${id} AND user_id=${actor.id}`;if(!current)throw notFound("action_not_found","No such draft.");if(current.status!=="draft")throw conflict("action_not_draft","Only a pending draft can be edited.");
  const payload=await validateAction(actor,current.kind,p.payload);
  const [row]=await sql`UPDATE assistant_actions SET payload=${JSON.stringify(payload)},revision=revision+1,updated_at=now() WHERE id=${id} AND user_id=${actor.id} AND status='draft' AND revision=${p.revision} RETURNING *`;
  if(!row)throw conflict("action_changed","This draft changed. Reload and review it.");return ok(c,row);
});
assistantRoutes.post("/assistant/actions/:id/approve",async(c)=>{const p=await body(c,z.object({revision:z.number().int().positive(),accept_conflicts:z.boolean().default(false)}).strict());return ok(c,await approveAssistantAction(c.get("actor"),uuid(c.req.param("id")),p.revision,p.accept_conflicts));});
assistantRoutes.post("/assistant/actions/:id/reject",async(c)=>{await sql`UPDATE assistant_actions SET status='rejected',updated_at=now() WHERE id=${uuid(c.req.param("id"))} AND user_id=${c.get("actor").id} AND status='draft'`;const [row]=await sql`SELECT * FROM assistant_actions WHERE id=${c.req.param("id")} AND user_id=${c.get("actor").id}`;if(!row)throw notFound("action_not_found","No such draft.");return ok(c,row);});

assistantRoutes.get("/assistant/memory",async(c)=>ok(c,await sql`SELECT id,content,created_at FROM assistant_memory WHERE user_id=${c.get("actor").id} ORDER BY created_at DESC`));
assistantRoutes.post("/assistant/memory",async(c)=>{
  const p=await body(c,z.object({content:z.string().trim().min(1).max(1000)}).strict());const id=c.get("actor").id;
  if(!(await assistantSettings(id)).memory_enabled)throw conflict("memory_disabled","Turn on assistant memory before saving a preference.");
  const row=await sql.begin(async(tx)=>{await tx`SELECT pg_advisory_xact_lock(hashtext(${`memory:${id}`}))`;const [count]=await tx`SELECT count(*)::int AS n FROM assistant_memory WHERE user_id=${id}`;if(count!.n>=100)throw conflict("memory_full","You can save up to 100 preferences. Remove one before adding another.");const [created]=await tx`INSERT INTO assistant_memory(user_id,content) VALUES(${id},${p.content}) RETURNING id,content,created_at`;return created;});return ok(c,row,201);
});
assistantRoutes.delete("/assistant/memory/:id",async(c)=>{await sql`DELETE FROM assistant_memory WHERE id=${uuid(c.req.param("id"))} AND user_id=${c.get("actor").id}`;return ok(c,{deleted:true});});
assistantRoutes.delete("/assistant/memory",async(c)=>{await sql`DELETE FROM assistant_memory WHERE user_id=${c.get("actor").id}`;return ok(c,{deleted:true});});

assistantRoutes.get("/assistant/calendar/status",async(c)=>ok(c,await calendarStatus(c.get("actor").id)));
assistantRoutes.post("/assistant/calendar/connect",async(c)=>ok(c,await beginCalendarConnection(c.get("actor").id)));
assistantRoutes.delete("/assistant/calendar",async(c)=>ok(c,await disconnectCalendar(c.get("actor").id)));
assistantRoutes.post("/assistant/calendar/conflicts",async(c)=>{const p=await body(c,z.object({start:z.string().datetime({offset:true}),end:z.string().datetime({offset:true})}).strict());return ok(c,await calendarConflicts(c.get("actor").id,p.start,p.end));});
assistantRoutes.post("/assistant/calendar/preview",async(c)=>{const p=await body(c,z.object({request_id:z.string().uuid()}).strict());return ok(c,await previewPlanCalendar(c.get("actor"),p.request_id));});
assistantRoutes.post("/assistant/calendar/sync",async(c)=>{const p=await body(c,z.object({request_id:z.string().uuid(),expected_updated_at:z.string().datetime({offset:true}),accept_conflicts:z.boolean().default(false)}).strict());return ok(c,await syncPlanCalendar(c.get("actor"),p.request_id,p.accept_conflicts,false,p.expected_updated_at));});
assistantRoutes.delete("/assistant/calendar/events/:id",async(c)=>ok(c,await removePlanCalendar(c.get("actor").id,uuid(c.req.param("id")))));

/** Public only because Google cannot present the WIBEZ session. The expiring
 * single-use state binds this callback to the authenticated initiating user. */
export const calendarCallbackRoutes=new Hono();
calendarCallbackRoutes.get("/integrations/google/callback",async(c)=>{
  c.header("Cache-Control","no-store");c.header("Referrer-Policy","no-referrer");c.header("Content-Security-Policy","default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'");
  const state=c.req.query("state"),code=c.req.query("code");
  if(!state||state.length>200||!code||code.length>4096)return fail(c,badRequest("calendar_authorization_cancelled","Google Calendar access was not granted. Return to WIBEZ and try again."));
  try{await finishCalendarConnection(state,code);return c.html("<!doctype html><html lang='en'><meta name='viewport' content='width=device-width,initial-scale=1'><title>Calendar connected</title><body style='font-family:system-ui;background:#080b16;color:#e9efff;padding:40px;max-width:520px;margin:auto'><h1>Your main calendar is connected.</h1><p>Return to WIBEZ. You choose which finalised plans to add. WIBEZ only edits the calendar events it creates.</p></body></html>");}catch(error){if(error instanceof HttpError)return fail(c,error);throw error;}
});
