import {
  QuoteDraftModelOutputSchema, TASK_CLOUD_FIELDS, type QuoteDraftFailed, type QuoteDraftGenerationState,
  type QuoteDraftModelInput, type QuoteDraftSubmit,
} from "@wibez/core";
import { runTask, type RunDeps } from "./run-task";

export type QuoteDraftApi = {
  quoteDraftModelInput(id: string): Promise<QuoteDraftModelInput>;
  submitQuoteDraft(id: string, body: QuoteDraftSubmit): Promise<QuoteDraftGenerationState>;
  failQuoteDraft(id: string, body: QuoteDraftFailed): Promise<QuoteDraftGenerationState>;
};

/** The request and quota reservation already exist. Retry the same ID; never reserve here. */
export async function runQuoteDraft(api: QuoteDraftApi, input: {quoteRequestId:string}, deps:RunDeps):Promise<QuoteDraftGenerationState> {
  const model = await api.quoteDraftModelInput(input.quoteRequestId);
  const claim = {claim:model.claim,generation_version:model.generation_version};
  const result = await runTask({task:"quote_draft",system:model.system,prompt:model.prompt,schema:model.schema,
    parse:QuoteDraftModelOutputSchema, fieldsSent:[...TASK_CLOUD_FIELDS.quote_draft],cloudModel:deps.config.reviewModel},deps);
  if(result.status === "ok" && result.source === "in_cloud")
    return api.submitQuoteDraft(input.quoteRequestId,{...claim,raw:JSON.stringify(result.value),source:"in_cloud",model:deps.config.reviewModel});
  const code = result.route.kind === "needs_connection" ? "offline"
    : result.route.kind === "off" ? "cloud_off"
    : result.status === "ok" ? "unusable_answer"
    : result.error === "model_error" ? "model_error" : "unusable_answer";
  return api.failQuoteDraft(input.quoteRequestId,{...claim,code});
}
