import { describe, expect, it, vi } from "vitest";
import type { QuoteDraftGenerationState, QuoteDraftModelInput } from "@wibez/core";
import { DEFAULT_AI_CONFIG } from "./ai-config";
import { runQuoteDraft, type QuoteDraftApi } from "./quote-draft";
import type { Generate, RunDeps } from "./run-task";
import type { LedgerEntry } from "./ledger";
import { routeTask } from "./router";

const input:QuoteDraftModelInput={quote_request_id:"00000000-0000-4000-8000-000000000001",claim:"00000000-0000-4000-8000-000000000002",generation_version:2,
  snapshot:{venue_name:"Court",activity_type:"badminton",headcount:4,source_url:null,chosen_window:{start:"2026-12-12T10:00:00Z",end:"2026-12-12T12:00:00Z"}},
  system:"server system",prompt:"server public input",schema:{}};
const answer={lines:[],terms:[],missing_fields:["price","availability"]};
function setup(){const result:QuoteDraftGenerationState={id:input.quote_request_id,status:"awaiting_admin",error:null};
  const api:QuoteDraftApi={quoteDraftModelInput:vi.fn(async()=>input),submitQuoteDraft:vi.fn(async()=>result),failQuoteDraft:vi.fn(async():Promise<QuoteDraftGenerationState>=>({...result,status:"failed"}))};
  const ledger:LedgerEntry[]=[];const generate=vi.fn<Generate>(async()=>({text:JSON.stringify(answer),source:"in_cloud"}));
  const deps:RunDeps={generate,config:DEFAULT_AI_CONFIG,online:true,device:"available",record:entry=>ledger.push(entry)};
  return{api,generate,deps,ledger};}
describe("quote draft cloud runner",()=>{
  it("uses cloud-only Firebase on the review model and binds submission to server claim/version",async()=>{
    const {api,generate,deps,ledger}=setup();
    await runQuoteDraft(api,{quoteRequestId:input.quote_request_id},deps);
    expect(generate).toHaveBeenCalledWith({mode:"only_in_cloud",system:input.system,prompt:input.prompt,schema:input.schema,cloudModel:DEFAULT_AI_CONFIG.reviewModel});
    expect(api.submitQuoteDraft).toHaveBeenCalledWith(input.quote_request_id,{claim:input.claim,generation_version:2,raw:JSON.stringify(answer),source:"in_cloud",model:DEFAULT_AI_CONFIG.reviewModel});
    expect(ledger[0]).toMatchObject({task:"quote_draft",source:"in_cloud",fieldsSent:["venue pages","venue","activity","time","headcount"]});
    expect(ledger[0].fieldsSent).not.toContain("notes");
  });
  it.each(["offline","cloud_off"])("does not use Nano for %s and fails the existing request without another reservation",async code=>{
    const{api,generate,deps}=setup();
    if(code==="offline")deps.online=false;else deps.config={...deps.config,cloudEnabled:false};
    await runQuoteDraft(api,{quoteRequestId:input.quote_request_id},deps);
    expect(generate).not.toHaveBeenCalled();expect(api.submitQuoteDraft).not.toHaveBeenCalled();
    expect(api.failQuoteDraft).toHaveBeenCalledWith(input.quote_request_id,{claim:input.claim,generation_version:2,code});
  });
  it("does not submit an SDK response reporting device inference",async()=>{
    const{api,deps}=setup();deps.generate=async()=>({text:JSON.stringify(answer),source:"on_device"});
    await runQuoteDraft(api,{quoteRequestId:input.quote_request_id},deps);
    expect(api.submitQuoteDraft).not.toHaveBeenCalled();expect(api.failQuoteDraft).toHaveBeenCalledWith(input.quote_request_id,expect.objectContaining({code:"unusable_answer"}));
  });
  it("preserves the same request when the model fails",async()=>{
    const{api,deps}=setup();deps.generate=async()=>{throw Error("provider unavailable");};
    await runQuoteDraft(api,{quoteRequestId:input.quote_request_id},deps);
    expect(api.failQuoteDraft).toHaveBeenCalledWith(input.quote_request_id,expect.objectContaining({code:"model_error"}));
  });
  it("is cloud-only regardless of device capacity",()=>{
    for(const online of[true,false])for(const cloudEnabled of[true,false])for(const promptChars of[1,100000]){
      const route=routeTask({task:"quote_draft",device:"available",online,promptChars,config:{...DEFAULT_AI_CONFIG,cloudEnabled}});
      if(route.kind==="model")expect(route.mode).toBe("only_in_cloud");
    }
  });
});
