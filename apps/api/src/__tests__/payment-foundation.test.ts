import { createHmac, randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "../db";
import { verifyStripeEvent } from "../services/stripe-payments";
import { app, cleanupUsers, daysFromNow, del, get, makeUser, post, put, quotePlan } from "./helpers";

let owner: string, friend: string, outsider: string, admin: string, group: string;
const users: string[] = [];
let sessions = new Map<string,{id:string;url:string;status:string}>();
let counter = 0;
let intentRail = "card";
let providerAmount = 0;
const response = (value: unknown) => new Response(JSON.stringify(value),{status:200,headers:{"content-type":"application/json"}});
const provider = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  const fields = new URLSearchParams(String(init?.body ?? ""));
  if (url.endsWith("/customers")) return response({id:`cus_${++counter}`});
  if (url.endsWith("/checkout/sessions")) {
    const key = new Headers(init?.headers).get("Idempotency-Key") ?? randomUUID();
    let session=sessions.get(key); if(!session) {session={id:`cs_${++counter}`,url:"https://checkout.stripe.com/test",status:"open"}; sessions.set(key,session);}
    return response(session);
  }
  if (url.includes("/expire")) return response({status:"expired"});
  if (url.includes("/payment_intents/")) return response({status:"succeeded",currency:"sgd",amount_received:providerAmount,payment_method:{type:intentRail}});
  if (url.includes("/payment_methods/pm_foreign")) return response({id:"pm_foreign",type:"card",customer:"cus_someoneelse"});
  if (url.includes("/payment_methods/pm_owned")) {
    const [customer]=await sql`SELECT stripe_customer_id FROM payment_customers WHERE user_id=${owner}`;
    return response({id:"pm_owned",type:"card",customer:customer.stripe_customer_id});
  }
  if (url.includes("/payment_methods?")) return response({data:[{id:"pm_owned",card:{brand:"visa",last4:"4242",exp_month:12,exp_year:2030}}]});
  if (url.includes("/customers/")) return response({invoice_settings:{default_payment_method:"pm_owned"}});
  throw new Error(`Unexpected test provider URL: ${url}`);
});
beforeAll(async()=>{
  owner=await makeUser();friend=await makeUser();outsider=await makeUser();admin=await makeUser({role:"admin"});users.push(owner,friend,outsider,admin);
  const created=await post(owner,"/groups",{name:"Payment foundation"});group=created.body.data.id;
  await post(friend,`/invites/${created.body.data.invite.token}/accept`);
  await sql`INSERT INTO venues(name,address,activity_type,bookable) VALUES('Payment foundation hall','1 Test Road','foundation-test',true)`;
});
beforeEach(()=>{vi.stubEnv("STRIPE_SECRET_KEY","sk_test_mock");vi.stubEnv("STRIPE_WEBHOOK_SECRET","whsec_mock");vi.stubEnv("PAYMENT_RETURN_URL","https://app.example.test/wallet/methods");vi.stubEnv("PAYNOW_MOBILE","91234567");vi.stubGlobal("fetch",provider);sessions=new Map();provider.mockClear();intentRail="card";});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
afterAll(async()=>{
  await sql`DELETE FROM payment_customers WHERE user_id=ANY(${users}::uuid[])`;
  await cleanupUsers(users);await sql`DELETE FROM venues WHERE activity_type='foundation-test'`;await sql.end();
});
async function accepted(){
  const window={start:daysFromNow(7),end:daysFromNow(7.1)};
  const created=await post(owner,`/groups/${group}/requests`,{activity_type:"foundation-test",title:"Payment test",preferred_windows:[{...window,preference:0}],headcount_requested:2,budget_per_head_cents:5000,venue_preference:"Payment foundation hall"});
  const id=created.body.data.id as string;
  await put(owner,`/requests/${id}/vote`,{vote:"in"});await put(friend,`/requests/${id}/vote`,{vote:"in"});await post(owner,`/requests/${id}/decide`,{window_index:0,headcount:2});
  await post(admin,`/admin/requests/${id}/transition`,{to:"under_review"});await quotePlan(owner,admin,id,{line_items:[{label:"Activity",qty:1,unit_cents:2000}]});await post(owner,`/requests/${id}/accept-quote`);return id;
}
async function webhook(checkoutId:string,type="checkout.session.completed",overrides:Record<string,unknown>={}){
  const [checkout]=await sql`SELECT * FROM merchant_checkouts WHERE id=${checkoutId}`;providerAmount=checkout.amount_cents;
  const [customer]=await sql`SELECT stripe_customer_id FROM payment_customers WHERE user_id=${checkout.user_id}`;
  const body=JSON.stringify({id:overrides.event_id ?? `evt_${randomUUID()}`,type,data:{object:{id:checkout.stripe_session_id,customer:customer.stripe_customer_id,mode:"payment",currency:"sgd",amount_total:checkout.amount_cents,payment_status:"paid",payment_intent:`pi_${String(checkout.id).replaceAll("-","")}`,metadata:{checkout_id:checkoutId},...overrides}}});
  const timestamp=Math.floor(Date.now()/1000);const signature=createHmac("sha256","whsec_mock").update(`${timestamp}.${body}`).digest("hex");
  return app.request("/webhooks/stripe",{method:"POST",headers:{"stripe-signature":`t=${timestamp},v1=${signature}`,"content-type":"application/json"},body});
}
describe("provider signatures",()=>{
  it("rejects altered bodies, missing signatures, and stale delivery",()=>{
    const timestamp=Math.floor(Date.now()/1000);const body='{"id":"evt_test"}';const digest=createHmac("sha256","secret").update(`${timestamp}.${body}`).digest("hex");
    expect(verifyStripeEvent(body,`t=${timestamp},v1=${digest}`,"secret").id).toBe("evt_test");
    expect(()=>verifyStripeEvent(body+" ",`t=${timestamp},v1=${digest}`,"secret")).toThrow();
    expect(()=>verifyStripeEvent(body,undefined,"secret")).toThrow();
    expect(()=>verifyStripeEvent(body,`t=${timestamp},v1=${digest}`,"secret",Date.now()+301000)).toThrow();
  });
});
describe("saved card ownership",()=>{
  it("requires authentication and does not expose another user's card",async()=>{
    expect((await get(null,"/wallet/payment-methods")).status).toBe(401);
    expect((await post(owner,"/wallet/payment-methods/setup")).body.data.url).toMatch(/^https:\/\/checkout.stripe.com/);
    expect((await post(owner,"/wallet/payment-methods/pm_foreign/default")).status).toBe(403);
    expect((await del(owner,"/wallet/payment-methods/pm_foreign")).status).toBe(403);
    expect((await get(owner,"/wallet/payment-methods")).body.data.cards[0]).toMatchObject({last4:"4242",is_default:true});
    expect((await post(owner,"/wallet/payment-methods/pm_owned/default")).status).toBe(200);
  });
});
describe("merchant checkout",()=>{
  it("is member-only, idempotent, offers both rails and cannot be manually claimed",async()=>{
    const id=await accepted();const key=randomUUID();expect((await post(outsider,`/requests/${id}/checkout`,{idempotency_key:key})).status).toBe(403);
    const first=await post(owner,`/requests/${id}/checkout`,{idempotency_key:key});expect(first.status).toBe(200);
    const again=await post(owner,`/requests/${id}/checkout`,{idempotency_key:key});expect(again.body.data).toEqual(first.body.data);
    const fields=new URLSearchParams(String(provider.mock.calls.find(([url])=>String(url).endsWith("/checkout/sessions"))?.[1]?.body));expect(fields.get("payment_method_types[1]")).toBe("paynow");
    expect((await get(owner,`/requests/${id}/paynow`)).status).toBe(409);
    expect((await post(owner,`/requests/${id}/paid`)).status).not.toBe(200);
    expect((await post(admin,`/admin/payments/${first.body.data.payment_id}/confirm`,{})).status).toBe(409);
    const [payment]=await sql`SELECT status FROM payments WHERE id=${first.body.data.payment_id}`;expect(payment.status).toBe("pending");
  });
  it("keeps previously issued bank instructions on the manual path",async()=>{
    const id=await accepted();const bank=await get(owner,`/requests/${id}/paynow`);expect(bank.status).toBe(200);
    const result=await post(owner,`/requests/${id}/checkout`,{idempotency_key:randomUUID()});expect(result.status).toBe(409);expect(result.body.error.code).toBe("manual_payment");
    expect((await post(owner,`/requests/${id}/paid`,{payment_id:bank.body.data.payment_id})).status).toBe(200);
  });
  it("uses a verified successful webhook, preserves actual PayNow rail and deduplicates events",async()=>{
    const id=await accepted();const checkout=await post(owner,`/requests/${id}/checkout`,{idempotency_key:randomUUID()});expect(checkout.status).toBe(200);intentRail="paynow";
    const eventId=`evt_${randomUUID()}`;expect((await webhook(checkout.body.data.checkout_id,"checkout.session.completed",{event_id:eventId})).status).toBe(200);
    expect((await webhook(checkout.body.data.checkout_id,"checkout.session.completed",{event_id:eventId})).status).toBe(200);
    const [payment]=await sql`SELECT status,rail FROM payments WHERE id=${checkout.body.data.payment_id}`;expect(payment).toMatchObject({status:"captured",rail:"paynow"});
    const [expenses]=await sql`SELECT count(*)::int AS n FROM expenses WHERE request_id=${id}`;expect(expenses.n).toBe(0);
  });
  it("does not mark unpaid completion received; supports expiry and a fresh retry",async()=>{
    const id=await accepted();const first=await post(owner,`/requests/${id}/checkout`,{idempotency_key:randomUUID()});
    expect((await webhook(first.body.data.checkout_id,"checkout.session.completed",{payment_status:"unpaid"})).status).toBe(200);
    const [pending]=await sql`SELECT status FROM payments WHERE id=${first.body.data.payment_id}`;expect(pending.status).toBe("pending");
    expect((await post(friend,`/requests/${id}/checkout/${first.body.data.checkout_id}/cancel`)).status).toBe(404);
    expect((await post(owner,`/requests/${id}/checkout/${first.body.data.checkout_id}/cancel`)).status).toBe(200);
    const next=await post(owner,`/requests/${id}/checkout`,{idempotency_key:randomUUID()});expect(next.status).toBe(200);expect(next.body.data.checkout_id).not.toBe(first.body.data.checkout_id);
  });
  it("rejects an event amount mismatch without recording the event or capture",async()=>{
    const id=await accepted();const checkout=await post(owner,`/requests/${id}/checkout`,{idempotency_key:randomUUID()});
    expect((await webhook(checkout.body.data.checkout_id,"checkout.session.completed",{amount_total:1})).status).toBe(400);
    const [payment]=await sql`SELECT status FROM payments WHERE id=${checkout.body.data.payment_id}`;expect(payment.status).toBe("pending");
  });
});
describe("collection and retry boundaries",()=>{
  it("resumes a selected single-payer checkout and serialises concurrent retries",async()=>{
    const id=await accepted();const key=randomUUID();
    const [first,again]=await Promise.all([post(owner,`/requests/${id}/checkout`,{idempotency_key:key}),post(owner,`/requests/${id}/checkout`,{idempotency_key:key})]);
    expect(first.status).toBe(200);expect(again.body.data.checkout_id).toBe(first.body.data.checkout_id);
    const resumed=await post(owner,`/requests/${id}/checkout`,{idempotency_key:randomUUID(),payment_id:first.body.data.payment_id});expect(resumed.status).toBe(200);expect(resumed.body.data.checkout_id).toBe(first.body.data.checkout_id);
  });
  it("never switches issued full-quote bank instructions to per-member collection",async()=>{
    const id=await accepted();expect((await get(owner,`/requests/${id}/paynow`)).status).toBe(200);
    expect((await post(owner,`/requests/${id}/collect-per-member`,{provider:"stripe"})).status).toBe(409);
    const [expenses]=await sql`SELECT count(*)::int AS n FROM expenses WHERE request_id=${id}`;expect(expenses.n).toBe(0);
  });
  it("creates fresh provider member shares, charges only the selected owner's share and creates no second expense",async()=>{
    const id=await accepted();const collection=await post(owner,`/requests/${id}/collect-per-member`,{provider:"stripe"});expect(collection.status).toBe(201);
    expect(collection.body.data.confirmation).toBe("provider");const own=collection.body.data.payments.find((p:{user_id:string})=>p.user_id===owner);const theirs=collection.body.data.payments.find((p:{user_id:string})=>p.user_id===friend);
    expect(own.qr_payload).toBeNull();
    expect((await post(owner,`/requests/${id}/checkout`,{payment_id:theirs.payment_id,idempotency_key:randomUUID()})).status).toBe(403);
    const result=await post(owner,`/requests/${id}/checkout`,{payment_id:own.payment_id,idempotency_key:randomUUID()});expect(result.status).toBe(200);
    expect((await webhook(result.body.data.checkout_id)).status).toBe(200);
    const [expense]=await sql`SELECT count(*)::int AS n FROM expenses WHERE request_id=${id}`;expect(expense.n).toBe(1);
    const [payment]=await sql`SELECT amount_cents,status FROM payments WHERE id=${own.payment_id}`;expect(payment).toMatchObject({amount_cents:own.amount_cents,status:"captured"});
  });
});
describe("peer transfer intent",()=>{
  it("keeps QR, claim and history references equal and subtracts pending only from suggestions",async()=>{
    await put(owner,"/me/payout-proxy",{kind:"mobile",value:"91234567",display_name:"TEST",shared:true});
    const expense=await post(owner,`/groups/${group}/expenses`,{description:"Dinner",total_cents:2000,split:{mode:"equal",participants:[owner,friend]}});expect(expense.status).toBe(201);
    const qr=await get(friend,`/groups/${group}/settlements/${owner}/paynow?amount_cents=400`);expect(qr.status).toBe(200);
    const again=await get(friend,`/groups/${group}/settlements/${owner}/paynow?amount_cents=400`);expect(again.body.data.intent_id).toBe(qr.body.data.intent_id);
    const before=(await get(friend,`/groups/${group}/balances`)).body.data.you;
    const body={to_user_id:owner,amount_cents:400,method:"paynow",intent_id:qr.body.data.intent_id,idempotency_key:randomUUID()};
    const claim=await post(friend,`/groups/${group}/settlements`,body);expect(claim.status).toBe(201);expect(claim.body.data.reference).toBe(qr.body.data.reference);
    expect((await post(friend,`/groups/${group}/settlements`,body)).body.data.id).toBe(claim.body.data.id);
    const pending=await get(friend,`/groups/${group}/balances`);expect(pending.body.data.you).toBe(before);expect(pending.body.data.transfers[0]).toMatchObject({pending_cents:400,additional_cents:600});
    expect((await post(friend,`/settlements/${claim.body.data.id}/confirm`)).status).toBe(403);
    expect((await post(owner,`/settlements/${claim.body.data.id}/confirm`)).status).toBe(200);
    expect((await get(friend,`/groups/${group}/balances`)).body.data.you).toBe(before+400);
  });
  it("refuses a shared proxy belonging to someone outside the group's ledger",async()=>{
    await put(outsider,"/me/payout-proxy",{kind:"mobile",value:"91234567",shared:true});
    expect((await get(friend,`/groups/${group}/settlements/${outsider}/paynow?amount_cents=100`)).status).toBe(400);
  });
});
