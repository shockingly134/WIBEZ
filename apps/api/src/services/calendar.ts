import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { CONFIRMED_STATUSES } from "@wibez/core";
import { sql } from "../db";
import type postgres from "postgres";
import { badRequest, conflict, forbidden, HttpError, notFound } from "../http";
import type { Actor } from "../middleware/auth";
import { enqueueNotification } from "./notification-delivery";

const SCOPES = ["https://www.googleapis.com/auth/calendar.events.owned", "https://www.googleapis.com/auth/calendar.events.freebusy", "openid", "https://www.googleapis.com/auth/userinfo.email"];
type CalendarSql = typeof sql | postgres.TransactionSql;
async function withCalendarOperation<T>(userId:string,fn:(db:postgres.TransactionSql)=>Promise<T>):Promise<T> {
  return sql.begin(async(db)=>{
    const [lock]=await db`SELECT pg_try_advisory_xact_lock(hashtext(${`calendar:${userId}`})) AS acquired`;
    if(!lock?.acquired)throw conflict("calendar_busy","Another calendar change is in progress. Please try again shortly.");
    return fn(db);
  }) as Promise<T>;
}
function encryptionKey() {
  const value = process.env.INTEGRATION_ENCRYPTION_KEY ?? "";
  const key = /^[a-f\d]{64}$/i.test(value) ? Buffer.from(value, "hex") : Buffer.from(value, "base64");
  if (key.length !== 32) throw new HttpError(503, "calendar_not_configured", "Google Calendar needs a 32-byte INTEGRATION_ENCRYPTION_KEY on the API and worker.");
  return key;
}
export function encryptIntegrationSecret(value: string, userId: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(Buffer.from(userId));
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return ["v1", iv.toString("base64url"), cipher.getAuthTag().toString("base64url"), encrypted.toString("base64url")].join(".");
}
export function decryptIntegrationSecret(value: string, userId: string): string {
  const [version, iv, tag, encrypted] = value.split(".");
  if (version !== "v1" || !iv || !tag || !encrypted) throw new Error("Invalid encrypted integration secret");
  const decipher = createDecipheriv("aes-256-gcm", encryptionKey(), Buffer.from(iv, "base64url"));
  decipher.setAAD(Buffer.from(userId));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(encrypted, "base64url")), decipher.final()]).toString("utf8");
}
export function calendarConfigured() {
  try { encryptionKey(); } catch { return false; }
  const redirect = process.env.GOOGLE_CALENDAR_REDIRECT_URI;
  if (!process.env.GOOGLE_CALENDAR_CLIENT_ID || !process.env.GOOGLE_CALENDAR_CLIENT_SECRET || !redirect) return false;
  try { const u = new URL(redirect); return u.protocol === "https:" || (process.env.NODE_ENV !== "production" && u.protocol === "http:" && ["localhost", "127.0.0.1"].includes(u.hostname)); } catch { return false; }
}
export async function calendarStatus(userId: string) {
  const [[row],[user]]=await Promise.all([sql`SELECT connected_at,last_error FROM calendar_connections WHERE user_id=${userId}`,sql`SELECT email,email_verified_at FROM users WHERE id=${userId} AND deleted_at IS NULL`]);
  const identityReady=!!user?.email&&!!user.email_verified_at;
  return { configured: calendarConfigured(), connected: !!row, calendar: "primary" as const, connected_at: row?.connected_at ?? null, error: !identityReady?"Verify your WIBEZ email first. Older accounts can use password recovery to verify, then connect the Google account with the same email.":row?.last_error ?? null, identity_ready:identityReady,required_email:user?.email??null };
}
const stateHash = (state: string) => createHash("sha256").update(state).digest("hex");
export async function beginCalendarConnection(userId: string) {
  if (!calendarConfigured()) throw new HttpError(503, "calendar_not_configured", "Google Calendar is not configured. Add the Google OAuth client, redirect URI and integration encryption key to the API.");
  const [identity]=await sql`SELECT email,email_verified_at FROM users WHERE id=${userId} AND deleted_at IS NULL`;
  if(!identity?.email||!identity.email_verified_at)throw forbidden("email_verification_required","Verify your WIBEZ email first. For an older account, reset your password using the email verification link, then connect the Google account with that same email.");
  const state = randomBytes(32).toString("base64url");
  const verifier = randomBytes(48).toString("base64url");
  await sql`DELETE FROM calendar_oauth_states WHERE expires_at < now() OR user_id=${userId}`;
  await sql`INSERT INTO calendar_oauth_states(state_hash,user_id,verifier_cipher,expires_at) VALUES (${stateHash(state)},${userId},${encryptIntegrationSecret(verifier,userId)},now()+interval '10 minutes')`;
  const query = new URLSearchParams({ client_id: process.env.GOOGLE_CALENDAR_CLIENT_ID!, redirect_uri: process.env.GOOGLE_CALENDAR_REDIRECT_URI!, response_type: "code", scope: SCOPES.join(" "), access_type: "offline", prompt: "consent", state, code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256" });
  return { url: `https://accounts.google.com/o/oauth2/v2/auth?${query}` };
}
async function requireMatchingGoogleIdentity(access:string,expectedEmail:string) {
  let response:Response;
  try{response=await fetch("https://openidconnect.googleapis.com/v1/userinfo",{headers:{authorization:`Bearer ${access}`},signal:AbortSignal.timeout(10000)});}catch{throw new HttpError(502,"calendar_identity_unavailable","Google account verification is unavailable. Start the connection again shortly.");}
  const profile=await response.json().catch(()=>({})) as {email?:string;email_verified?:boolean;sub?:string};
  if(!response.ok||profile.email_verified!==true||!profile.sub||typeof profile.email!=="string"||profile.email.trim().toLowerCase()!==expectedEmail.trim().toLowerCase())throw forbidden("calendar_account_mismatch","Connect the Google account with the same verified email as your WIBEZ account. A different person's calendar cannot be linked.");
}
async function googleToken(body: Record<string, string>) {
  let response: Response;
  try { response = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...body, client_id: process.env.GOOGLE_CALENDAR_CLIENT_ID!, client_secret: process.env.GOOGLE_CALENDAR_CLIENT_SECRET! }), signal: AbortSignal.timeout(15000) }); } catch { throw new HttpError(502,"calendar_unavailable","Google Calendar could not be reached. Try again."); }
  const data = await response.json() as { access_token?: string; refresh_token?: string; scope?: string; error?: string };
  if (!response.ok || !data.access_token) throw new HttpError(502,"calendar_reconnect_required","Google Calendar authorization expired or failed. Disconnect and connect again.");
  return data;
}
export async function finishCalendarConnection(state: string, code: string) {
  // DELETE ... RETURNING atomically consumes the state, even when Google's code
  // exchange fails. A callback cannot be replayed or moved to another account.
  const [candidate]=await sql`SELECT user_id FROM calendar_oauth_states WHERE state_hash=${stateHash(state)} AND expires_at>now()`;
  if(!candidate)throw badRequest("invalid_oauth_state","This calendar connection link expired or was already used. Start again in WIBEZ.");
  const outcome=await withCalendarOperation(candidate.user_id as string,async(db)=>{
    const [row]=await db`DELETE FROM calendar_oauth_states WHERE state_hash=${stateHash(state)} AND expires_at>now() RETURNING user_id,verifier_cipher`;
    if(!row)throw badRequest("invalid_oauth_state","This calendar connection link expired or was already used. Start again in WIBEZ.");
    let token:Awaited<ReturnType<typeof googleToken>>;
    try{
      const [identity]=await db`SELECT email,email_verified_at FROM users WHERE id=${row.user_id} AND deleted_at IS NULL`;
      if(!identity?.email||!identity.email_verified_at)throw forbidden("email_verification_required","Verify your WIBEZ email before connecting your main calendar.");
      token=await googleToken({code,grant_type:"authorization_code",redirect_uri:process.env.GOOGLE_CALENDAR_REDIRECT_URI!,code_verifier:decryptIntegrationSecret(row.verifier_cipher as string,row.user_id as string)});
      const scopes=token.scope?.split(" ")??[];
      if(!SCOPES.every(scope=>scopes.includes(scope)))throw forbidden("calendar_scopes_missing","Allow calendar event and availability access to connect your main calendar.");
      if(!token.refresh_token)throw badRequest("calendar_refresh_missing","Google did not provide offline access. Revoke WIBEZ in your Google account and connect again.");
      try{await requireMatchingGoogleIdentity(token.access_token!,identity.email as string);}catch(error){
        try{await fetch("https://oauth2.googleapis.com/revoke",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({token:token.refresh_token}),signal:AbortSignal.timeout(8000)});}catch{/* No token is stored on a rejected identity. */}
        throw error;
      }
    }catch(error){return {error};}
    await db`INSERT INTO calendar_connections(user_id,refresh_token_cipher,scopes) VALUES(${row.user_id},${encryptIntegrationSecret(token.refresh_token,row.user_id as string)},${token.scope!}) ON CONFLICT(user_id) DO UPDATE SET refresh_token_cipher=excluded.refresh_token_cipher,scopes=excluded.scopes,last_error=NULL,connected_at=now(),updated_at=now()`;
    return {connected:true};
  });
  if("error" in outcome)throw outcome.error;
  return outcome;
}
async function accessToken(userId: string, db:CalendarSql=sql) {
  const [row] = await db`SELECT refresh_token_cipher FROM calendar_connections WHERE user_id=${userId}`;
  if (!row) throw conflict("calendar_not_connected","Connect your main Google Calendar first.");
  try {
    const token = await googleToken({ refresh_token: decryptIntegrationSecret(row.refresh_token_cipher as string,userId), grant_type: "refresh_token" });
    return token.access_token!;
  } catch (error) { await db`UPDATE calendar_connections SET last_error='reconnect_required',updated_at=now() WHERE user_id=${userId}`; throw error; }
}
async function googleRequest(userId: string, path: string, method: string, body?: unknown, db:CalendarSql=sql) {
  const token = await accessToken(userId,db);
  let response: Response;
  try { response = await fetch(`https://www.googleapis.com/calendar/v3/${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(15000) }); } catch { throw new HttpError(502,"calendar_unavailable","Google Calendar could not be reached. Your WIBEZ plan is unchanged."); }
  if (![200,201,204,404,409,410].includes(response.status)) throw new HttpError(502,"calendar_request_failed","Google Calendar could not complete this change. Reconnect if the problem continues.");
  return { status: response.status, data: response.status === 204 ? {} : await response.json().catch(() => ({})) };
}
export async function disconnectCalendar(userId: string) {
  return withCalendarOperation(userId,async(db)=>{
    const [row]=await db`SELECT refresh_token_cipher FROM calendar_connections WHERE user_id=${userId}`;
    if(row){try{await fetch("https://oauth2.googleapis.com/revoke",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({token:decryptIntegrationSecret(row.refresh_token_cipher as string,userId)}),signal:AbortSignal.timeout(8000)});}catch{/* Local deletion still revokes WIBEZ access. */}}
    await db`DELETE FROM calendar_connections WHERE user_id=${userId}`;
    await db`DELETE FROM calendar_oauth_states WHERE user_id=${userId}`;
    await db`UPDATE calendar_managed_events SET sync_status='removed',updated_at=now() WHERE user_id=${userId}`;
    return {disconnected:true};
  });
}
/** The account-delete transaction has already destroyed local credentials.
 * Remote revocation is best effort and can never roll that deletion back. */
export async function revokeDeletedCalendarGrant(userId:string,cipher:string|undefined) {
  if(!cipher||!calendarConfigured())return;
  try{await fetch("https://oauth2.googleapis.com/revoke",{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({token:decryptIntegrationSecret(cipher,userId)}),signal:AbortSignal.timeout(8000)});}catch{/* Local deletion has already completed regardless of provider availability. */}
}
export async function calendarConflicts(userId: string, start: string, end: string,db:CalendarSql=sql) {
  if (!Number.isFinite(Date.parse(start)) || !Number.isFinite(Date.parse(end)) || Date.parse(end)<=Date.parse(start) || Date.parse(end)-Date.parse(start)>31*86400000) throw badRequest("invalid_calendar_window","Choose a valid calendar window of up to 31 days.");
  const response = await googleRequest(userId,"freeBusy","POST",{ timeMin:start,timeMax:end,items:[{id:"primary"}],timeZone:"Asia/Singapore" },db);
  const data = response.data as { calendars?: {primary?: {busy?: {start:string;end:string}[];errors?:unknown[]}} };
  if (response.status !== 200 || data.calendars?.primary?.errors?.length) throw new HttpError(502,"calendar_availability_failed","Could not check your calendar availability.");
  return { busy: data.calendars?.primary?.busy ?? [] };
}
export const managedGoogleEventId = (userId: string, requestId: string) => createHash("sha256").update(`wibez:${userId}:${requestId}`).digest("hex").slice(0,48);
export function canonicalCalendarEvent(plan: { id: string; title: string; group_name: string; description: string | null; venue_preference: string | null; preferred_windows: unknown; selected_window_index?: number; status: string }) {
  if (!CONFIRMED_STATUSES.has(plan.status)) throw conflict("plan_not_confirmed","Only a plan finalised by its organiser can be added to your calendar.");
  const window = (plan.preferred_windows as {start:string;end:string}[])?.[plan.selected_window_index ?? 0];
  if (!window || !Number.isFinite(Date.parse(window.start)) || !Number.isFinite(Date.parse(window.end)) || Date.parse(window.end)<=Date.parse(window.start)) throw badRequest("plan_time_missing","The organiser needs to confirm a start and end time first.");
  return { status:"confirmed",summary: plan.title, description: `${plan.group_name} · WIBEZ\n${plan.description ?? ""}\nThis event follows the WIBEZ plan. Changes in Google Calendar do not edit the group plan.`, location: plan.venue_preference ?? "", start: {dateTime:window.start,timeZone:"Asia/Singapore"}, end: {dateTime:window.end,timeZone:"Asia/Singapore"}, extendedProperties: { private: { wibez_request_id:plan.id } } };
}
async function loadCalendarPlan(userId: string, requestId: string,db:CalendarSql=sql,lock=false) {
  const [plan] = await db`SELECT r.*,g.name AS group_name,to_char(r.updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS plan_version FROM activity_requests r JOIN groups g ON g.id=r.group_id WHERE r.id=${requestId}::uuid AND EXISTS(SELECT 1 FROM group_members gm WHERE gm.group_id=r.group_id AND gm.user_id=${userId} AND gm.left_at IS NULL) ${lock?db`FOR SHARE OF r`:db``}`;
  if (!plan) throw notFound("plan_not_found","This plan is unavailable or you are no longer a member.");
  return plan;
}
export async function previewPlanCalendar(actor: Actor, requestId: string,db:CalendarSql=sql) {
  const plan=await loadCalendarPlan(actor.id,requestId,db);
  const event=canonicalCalendarEvent(plan as Parameters<typeof canonicalCalendarEvent>[0]);
  const [mapping]=await db`SELECT google_event_id FROM calendar_managed_events WHERE user_id=${actor.id} AND request_id=${requestId} AND sync_status<>'removed'`;
  if(!mapping){const result=await calendarConflicts(actor.id,event.start.dateTime,event.end.dateTime,db);return {start:event.start.dateTime,end:event.end.dateTime,expected_updated_at:plan.plan_version as string,...result};}
  // Freebusy merges intervals, so subtracting this app's own interval can hide
  // a real overlapping meeting. Read time ranges only and exclude its exact ID.
  const busy:{start:string;end:string}[]=[];
  let pageToken:string|undefined;
  for(let page=0;page<4;page++){
    const query=new URLSearchParams({timeMin:event.start.dateTime,timeMax:event.end.dateTime,singleEvents:"true",maxResults:"2500",timeZone:"Asia/Singapore",...(pageToken?{pageToken}:{})});
    const response=await googleRequest(actor.id,`calendars/primary/events?${query}`,"GET",undefined,db);
    if(response.status!==200)throw new HttpError(502,"calendar_availability_failed","Could not check your calendar availability.");
    const data=response.data as {items?:{id:string;status?:string;transparency?:string;start?:{dateTime?:string;date?:string};end?:{dateTime?:string;date?:string}}[];nextPageToken?:string};
    for(const item of data.items??[]){if(item.id===mapping.google_event_id||item.status==="cancelled"||item.transparency==="transparent")continue;const start=item.start?.dateTime??(item.start?.date?`${item.start.date}T00:00:00+08:00`:null);const end=item.end?.dateTime??(item.end?.date?`${item.end.date}T00:00:00+08:00`:null);if(start&&end)busy.push({start,end});}
    pageToken=data.nextPageToken;if(!pageToken)break;
  }
  if(pageToken)throw new HttpError(502,"calendar_availability_failed","Too many overlapping calendar events to check safely. Try a smaller event window.");
  return {start:event.start.dateTime,end:event.end.dateTime,expected_updated_at:plan.plan_version as string,busy};
}
export async function syncPlanCalendar(actor: Actor, requestId: string, acceptConflicts = false, backgroundReconcile = false,expectedUpdatedAt?:string) {
  return withCalendarOperation(actor.id,db=>syncPlanCalendarUnlocked(actor,requestId,acceptConflicts,backgroundReconcile,db,expectedUpdatedAt));
}
async function syncPlanCalendarUnlocked(actor: Actor, requestId:string,acceptConflicts:boolean,backgroundReconcile:boolean,db:CalendarSql,expectedUpdatedAt?:string) {
  const plan = await loadCalendarPlan(actor.id,requestId,db,true);
  if(!backgroundReconcile&&(!expectedUpdatedAt||expectedUpdatedAt!==plan.plan_version))throw conflict("plan_changed","This plan changed or has not been reviewed. Preview its latest details and approve again.");
  const event = canonicalCalendarEvent(plan as Parameters<typeof canonicalCalendarEvent>[0]);
  if(!backgroundReconcile&&!acceptConflicts){const conflicts=await previewPlanCalendar(actor,requestId,db);if(conflicts.busy.length)throw conflict("calendar_conflict","This plan overlaps your calendar. Review the conflict warning and explicitly continue to add it anyway.");}
  const eventId = managedGoogleEventId(actor.id,requestId);
  // Reserve a deterministic, server-derived ID before the remote write. A retry
  // after a network timeout cannot create another event or target someone else's.
  await db`INSERT INTO calendar_managed_events(user_id,request_id,google_event_id) VALUES (${actor.id},${requestId},${eventId}) ON CONFLICT(user_id,request_id) DO UPDATE SET sync_status='pending',updated_at=now()`;
  try {
    let result = await googleRequest(actor.id,`calendars/primary/events/${eventId}?sendUpdates=none`,"GET",undefined,db);
    if (result.status===404 || result.status===410) result = await googleRequest(actor.id,"calendars/primary/events?sendUpdates=none","POST",{...event,id:eventId},db);
    if (result.status===409 || result.status===200) result = await googleRequest(actor.id,`calendars/primary/events/${eventId}?sendUpdates=none`,"PATCH",event,db);
    if (![200,201].includes(result.status)) throw new HttpError(502,"calendar_sync_failed","Could not save this event in Google Calendar.");
    await db`UPDATE calendar_managed_events SET sync_status='synced',synced_plan_updated_at=${new Date(plan.updated_at as string).toISOString()},last_error=NULL,updated_at=now() WHERE user_id=${actor.id} AND request_id=${requestId}`;
    return { synced:true, request_id:requestId, calendar:"primary", google_event_id:eventId };
  } catch(error) { await db`UPDATE calendar_managed_events SET sync_status='error',last_error='sync_failed',updated_at=now() WHERE user_id=${actor.id} AND request_id=${requestId}`; throw error; }
}
export async function removePlanCalendar(userId: string, requestId: string) {
  return withCalendarOperation(userId,db=>removePlanCalendarUnlocked(userId,requestId,db));
}
async function removePlanCalendarUnlocked(userId:string,requestId:string,db:CalendarSql){
  const [mapping] = await db`SELECT google_event_id FROM calendar_managed_events WHERE user_id=${userId} AND request_id=${requestId}::uuid AND sync_status <> 'removed'`;
  if (!mapping) return { removed:true };
  // Never accepts an event ID from a client: only our own tracked IDs are writable.
  const response = await googleRequest(userId,`calendars/primary/events/${encodeURIComponent(mapping.google_event_id as string)}?sendUpdates=none`,"DELETE",undefined,db);
  if (![200,204,404,410].includes(response.status)) throw new HttpError(502,"calendar_remove_failed","Could not remove this calendar event.");
  await db`UPDATE calendar_managed_events SET sync_status='removed',last_error=NULL,updated_at=now() WHERE user_id=${userId} AND request_id=${requestId}::uuid`;
  return {removed:true};
}
/** Worker reconciliation only touches events the member previously approved. */
export async function syncChangedCalendarEvents() {
  if (!calendarConfigured()) return;
  const rows = await sql`SELECT m.user_id,m.request_id,r.status,r.title,r.group_id,r.updated_at AS plan_updated_at,gm.left_at FROM calendar_managed_events m JOIN calendar_connections c ON c.user_id=m.user_id JOIN activity_requests r ON r.id=m.request_id LEFT JOIN group_members gm ON gm.group_id=r.group_id AND gm.user_id=m.user_id WHERE m.sync_status <> 'removed' AND (m.synced_plan_updated_at IS NULL OR r.updated_at > m.synced_plan_updated_at OR gm.left_at IS NOT NULL OR gm.user_id IS NULL) AND (m.sync_status <> 'error' OR m.updated_at < now()-interval '5 minutes') ORDER BY m.updated_at LIMIT 25`;
  for (const row of rows) {
    try {
      if (!CONFIRMED_STATUSES.has(row.status as string) || row.left_at || !await loadCalendarPlan(row.user_id as string,row.request_id as string).catch(()=>null)) await removePlanCalendar(row.user_id as string,row.request_id as string);
      else {
        const actor={id:row.user_id as string,role:"member" as const,firebase_uid:"",display_name:""};
        const preview=await previewPlanCalendar(actor,row.request_id as string);
        if(preview.busy.length)await enqueueNotification({userId:actor.id,category:"plan",title:"Calendar overlap",body:`${row.title} now overlaps another event in your main calendar. Review the updated plan.`,groupId:row.group_id as string,requestId:row.request_id as string,dedupeKey:`calendar-conflict:${actor.id}:${row.request_id}:${new Date(row.plan_updated_at as string).toISOString()}`,data:{url:`/requests/${row.request_id}`}});
        await syncPlanCalendar(actor,row.request_id as string,true,true);
      }
    } catch { /* Safe retry on the next worker tick; never change the WIBEZ plan. */ }
  }
}
