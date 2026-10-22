import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "../db";
import { app, cleanupUsers, del, get, makeUser, post } from "./helpers";
import { canonicalCalendarEvent, decryptIntegrationSecret, encryptIntegrationSecret, managedGoogleEventId } from "../services/calendar";
import { transitionRequest } from "../services/request-queue";

let owner:string,stranger:string,groupId:string,requestId:string;
const scopes="https://www.googleapis.com/auth/calendar.events.owned https://www.googleapis.com/auth/calendar.events.freebusy openid https://www.googleapis.com/auth/userinfo.email";
async function planVersion(){const [row]=await sql`SELECT to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS version FROM activity_requests WHERE id=${requestId}`;return row!.version as string;}
beforeEach(()=>{vi.stubEnv("INTEGRATION_ENCRYPTION_KEY","1".repeat(64));vi.stubEnv("GOOGLE_CALENDAR_CLIENT_ID","test-google-client");vi.stubEnv("GOOGLE_CALENDAR_CLIENT_SECRET","test-google-secret");vi.stubEnv("GOOGLE_CALENDAR_REDIRECT_URI","http://localhost:3001/integrations/google/callback");});
beforeAll(async()=>{
  owner=await makeUser();stranger=await makeUser();
  await sql`UPDATE users SET email=${`calendar-${owner}@wibez.test`},email_verified_at=now() WHERE id=${owner}`;
  const group=await post(owner,"/groups",{name:"Calendar security test"});groupId=group.body.data.id;
  const plan=await post(owner,`/groups/${groupId}/requests`,{activity_type:"walk",title:"A confirmed walk",headcount_requested:1,needs_booking:false,preferred_windows:[{start:new Date(Date.now()+86400000).toISOString(),end:new Date(Date.now()+90000000).toISOString(),preference:1}]});requestId=plan.body.data.id;
});
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();vi.restoreAllMocks();});
afterAll(async()=>{await cleanupUsers([owner,stranger]);await sql.end();});
describe("main calendar security and explicit conflict handling",()=>{
  it("encrypts refresh tokens with user-bound authenticated encryption",()=>{
    const value=encryptIntegrationSecret("refresh-private-token",owner);expect(value).not.toContain("refresh-private-token");expect(decryptIntegrationSecret(value,owner)).toBe("refresh-private-token");expect(()=>decryptIntegrationSecret(value,stranger)).toThrow();
    const parts=value.split(".");parts[3]="bad";expect(()=>decryptIntegrationSecret(parts.join("."),owner)).toThrow();
  });
  it("creates expiring hashed single-use OAuth state and never exposes token credentials",async()=>{
    const connection=await post(owner,"/assistant/calendar/connect",{});expect(connection.status).toBe(200);
    const url=new URL(connection.body.data.url);expect(url.hostname).toBe("accounts.google.com");expect(url.searchParams.get("code_challenge_method")).toBe("S256");expect(url.searchParams.get("scope")).toBe(scopes);
    const state=url.searchParams.get("state")!;
    const [saved]=await sql`SELECT state_hash,verifier_cipher FROM calendar_oauth_states WHERE user_id=${owner}`;expect(saved!.state_hash).not.toBe(state);expect(saved!.verifier_cipher).not.toContain(url.searchParams.get("code_challenge")!);
    const fakeFetch=vi.fn(async(input:string|URL|Request)=>String(input).includes("/userinfo")?Response.json({email:`calendar-${owner}@wibez.test`,email_verified:true,sub:"google-test-owner"}):Response.json({access_token:"access-private",refresh_token:"refresh-private",scope:scopes}));vi.stubGlobal("fetch",fakeFetch);
    expect((await get(null,`/integrations/google/callback?state=wrong&code=code`)).status).toBe(400);expect(fakeFetch).not.toHaveBeenCalled();
    // OAuth callback success is HTML; call the app directly instead of the JSON helper.
    const response=await app.request(`/integrations/google/callback?state=${state}&code=code`);expect(response.status).toBe(200);expect(response.headers.get("cache-control")).toBe("no-store");
    const [token]=await sql`SELECT refresh_token_cipher FROM calendar_connections WHERE user_id=${owner}`;expect(token!.refresh_token_cipher).not.toContain("refresh-private");
    expect((await get(null,`/integrations/google/callback?state=${state}&code=code`)).status).toBe(400);
    const status=await get(owner,"/assistant/calendar/status");expect(status.body.data.connected).toBe(true);expect(JSON.stringify(status.body)).not.toContain("refresh-private");expect(fakeFetch).toHaveBeenCalledTimes(2);
  });
  it("rejects unverified WIBEZ accounts and a shared authorization URL binding someone else's Google identity",async()=>{
    expect((await post(stranger,"/assistant/calendar/connect",{})).body.error.code).toBe("email_verification_required");
    await sql`UPDATE users SET email=${`calendar-${stranger}@wibez.test`},email_verified_at=now() WHERE id=${stranger}`;
    const connection=await post(stranger,"/assistant/calendar/connect",{});const state=new URL(connection.body.data.url).searchParams.get("state")!;
    const fakeFetch=vi.fn(async(input:string|URL|Request)=>String(input).includes("/userinfo")?Response.json({email:`calendar-${owner}@wibez.test`,email_verified:true,sub:"wrong-google-owner"}):Response.json({access_token:"rejected-access",refresh_token:"rejected-refresh",scope:scopes}));vi.stubGlobal("fetch",fakeFetch);
    const rejected=await get(null,`/integrations/google/callback?state=${state}&code=code`);expect(rejected.status).toBe(403);expect(rejected.body.error.code).toBe("calendar_account_mismatch");
    expect(await sql`SELECT 1 FROM calendar_connections WHERE user_id=${stranger}`).toHaveLength(0);
    expect((await get(null,`/integrations/google/callback?state=${state}&code=code`)).status).toBe(400);
  });
  it("rejects draft plans and people outside the group before any remote write",async()=>{
    const fakeFetch=vi.fn();vi.stubGlobal("fetch",fakeFetch);
    const expected_updated_at=await planVersion();
    expect((await post(owner,"/assistant/calendar/sync",{request_id:requestId,expected_updated_at})).body.error.code).toBe("plan_not_confirmed");
    expect((await post(stranger,"/assistant/calendar/sync",{request_id:requestId,expected_updated_at})).status).toBe(404);expect(fakeFetch).not.toHaveBeenCalled();
    expect(()=>canonicalCalendarEvent({id:requestId,title:"Draft",group_name:"Group",description:null,venue_preference:null,preferred_windows:[],status:"draft"})).toThrow();
  });
  it("requires conflict acknowledgement and writes only deterministic WIBEZ event IDs",async()=>{
    await transitionRequest(requestId,"self_serve",{actorId:owner});
    const calls:{url:string;method:string;body:unknown}[]=[];
    let created=false;
    const fakeFetch=vi.fn(async(input:string|URL|Request,init?:RequestInit)=>{
      const url=String(input);const method=init?.method??"GET";const body=typeof init?.body==="string"?JSON.parse(init.body):null;calls.push({url,method,body});
      if(url.includes("oauth2.googleapis.com/token"))return Response.json({access_token:"access-token"});
      if(url.includes("/freeBusy"))return Response.json({calendars:{primary:{busy:[{start:new Date(Date.now()+86400000).toISOString(),end:new Date(Date.now()+90000000).toISOString()}]}}});
      if(method==="GET"&&url.includes("/events/"))return Response.json(created?{id:managedGoogleEventId(owner,requestId)}:{error:{code:404}},{status:created?200:404});
      if(method==="POST"&&url.includes("/events?")){created=true;return Response.json({id:managedGoogleEventId(owner,requestId)},{status:201});}
      if(method==="PATCH")return Response.json({id:managedGoogleEventId(owner,requestId)});
      if(method==="DELETE")return new Response(null,{status:204});
      throw new Error(`Unexpected Google endpoint ${url}`);
    });vi.stubGlobal("fetch",fakeFetch);
    const preview=await post(owner,"/assistant/calendar/preview",{request_id:requestId});expect(preview.body.data.busy).toHaveLength(1);
    const expected_updated_at=preview.body.data.expected_updated_at;expect(expected_updated_at).toBe(await planVersion());
    const conflict=await post(owner,"/assistant/calendar/sync",{request_id:requestId,expected_updated_at});expect(conflict.status).toBe(409);expect(conflict.body.error.code).toBe("calendar_conflict");expect(calls.some(c=>c.method==="POST"&&c.url.includes("/events?"))).toBe(false);
    const saved=await post(owner,"/assistant/calendar/sync",{request_id:requestId,expected_updated_at,accept_conflicts:true});expect(saved.status).toBe(200);expect(saved.body.data.calendar).toBe("primary");
    await post(owner,"/assistant/calendar/sync",{request_id:requestId,expected_updated_at,accept_conflicts:true});
    expect(calls.filter(c=>c.method==="POST"&&c.url.includes("/events?"))).toHaveLength(1);
    const eventWrite=calls.find(c=>c.method==="POST"&&c.url.includes("/events?"))!;expect(eventWrite.url).toContain("/calendars/primary/events");expect((eventWrite.body as {id:string}).id).toBe(managedGoogleEventId(owner,requestId));
    const [mapping]=await sql`SELECT google_event_id,sync_status FROM calendar_managed_events WHERE user_id=${owner} AND request_id=${requestId}`;expect(mapping!.sync_status).toBe("synced");
    const callsBefore=calls.length;expect((await del(stranger,`/assistant/calendar/events/${requestId}`)).status).toBe(200);expect(calls).toHaveLength(callsBefore);
    expect((await del(owner,`/assistant/calendar/events/${requestId}`)).status).toBe(200);expect(calls.some(c=>c.method==="DELETE"&&c.url.includes(mapping!.google_event_id))).toBe(true);
  });
  it("rejects calendar drafts and direct sync previews after the plan changes, before any Google call",async()=>{
    const created=await post(owner,"/assistant/actions",{kind:"calendar_sync",payload:{request_id:requestId}});expect(created.status).toBe(201);
    const expected_updated_at=created.body.data.payload.expected_updated_at;expect(expected_updated_at).toBe(await planVersion());
    await sql`UPDATE activity_requests SET title='A newly reviewed walk',updated_at=now()+interval '1 second' WHERE id=${requestId}`;
    const fakeFetch=vi.fn();vi.stubGlobal("fetch",fakeFetch);
    const approval=await post(owner,`/assistant/actions/${created.body.data.id}/approve`,{revision:1,accept_conflicts:true});expect(approval.status).toBe(409);expect(approval.body.error.code).toBe("plan_changed");
    const direct=await post(owner,"/assistant/calendar/sync",{request_id:requestId,expected_updated_at,accept_conflicts:true});expect(direct.status).toBe(409);expect(direct.body.error.code).toBe("plan_changed");
    expect(fakeFetch).not.toHaveBeenCalled();
    expect((await post(owner,"/assistant/calendar/sync",{request_id:requestId,accept_conflicts:true})).status).toBe(400);
    const refreshed=await post(owner,"/assistant/actions",{kind:"calendar_sync",payload:{request_id:requestId}});expect(refreshed.body.data.payload.expected_updated_at).not.toBe(expected_updated_at);
  });
  it("disconnect destroys credentials and stops ongoing event reconciliation",async()=>{
    vi.stubGlobal("fetch",vi.fn(async()=>new Response(null,{status:200})));
    expect((await del(owner,"/assistant/calendar")).body.data.disconnected).toBe(true);
    expect((await get(owner,"/assistant/calendar/status")).body.data.connected).toBe(false);
    expect(await sql`SELECT 1 FROM calendar_connections WHERE user_id=${owner}`).toHaveLength(0);
  });
});
