import { describe, expect, it, vi } from "vitest";
import { createClient } from "../client";
import {
  createPlanSuggestionsClient, ChooseSuggestionSchema, ModelSuggestionsOutputSchema, RefineSuggestionSetSchema,
  StartSuggestionSetSchema, SuggestionAvailabilitySchema, SuggestionCardMetaSchema,
  SuggestionReactionBodySchema, BrowserModelSuggestionsSchema, ModelInputSchema, ModelOutputBodySchema, ModelFailedBodySchema, SUGGESTIONS_RESPONSE_SCHEMA,
} from "../plan-suggestions";

const window = { start: "2026-12-05T10:00:00+08:00", end: "2026-12-05T13:00:00+08:00", preference: 1 };

describe("plan suggestion schemas", () => {
  it("bounds the start body and rejects unknown keys", () => {
    expect(StartSuggestionSetSchema.safeParse({ headcount: 4, windows: [window] }).success).toBe(true);
    expect(StartSuggestionSetSchema.safeParse({ headcount: 4, windows: [window], description: "x".repeat(301) }).success).toBe(false);
    expect(StartSuggestionSetSchema.safeParse({ headcount: 4, windows: [window], budget_cap_cents: 12.5 }).success).toBe(false);
    expect(StartSuggestionSetSchema.safeParse({ headcount: 4, windows: [] }).success).toBe(false);
    expect(StartSuggestionSetSchema.safeParse({ headcount: 4, windows: [window], member_names: ["A"] }).success).toBe(false);
  });
  it("caps the refine prompt at 300 characters", () => {
    expect(RefineSuggestionSetSchema.safeParse({ prompt: "cheaper" }).success).toBe(true);
    expect(RefineSuggestionSetSchema.safeParse({ prompt: "" }).success).toBe(false);
    expect(RefineSuggestionSetSchema.safeParse({ prompt: "y".repeat(301) }).success).toBe(false);
  });
  it("has no availability value that asserts a slot is free", () => {
    expect(SuggestionAvailabilitySchema.options).toEqual(["not_checked", "hours_listed"]);
    expect(SuggestionAvailabilitySchema.safeParse("available").success).toBe(false);
  });
  it("accepts up, down and null reactions only", () => {
    for (const reaction of ["up", "down", null]) expect(SuggestionReactionBodySchema.safeParse({ reaction }).success).toBe(true);
    expect(SuggestionReactionBodySchema.safeParse({ reaction: "love" }).success).toBe(false);
  });
  it("requires a full plan shape to choose", () => {
    const id = "6b0c3f3e-7f55-4d1e-9a8a-0f5f3d7b3c11";
    expect(ChooseSuggestionSchema.safeParse({ suggestion_id: id, windows: [window], headcount: 4, needs_booking: false }).success).toBe(true);
    expect(ChooseSuggestionSchema.safeParse({ suggestion_id: id, windows: [window], headcount: 0, needs_booking: false }).success).toBe(false);
  });
  it("rejects model output with extra keys or more than eight options", () => {
    const one = { title: "t", activity_type: "bowling", venue_name: "v", source_url: "https://a.sg", why_it_fits: "w" };
    expect(ModelSuggestionsOutputSchema.safeParse({ suggestions: [one] }).success).toBe(true);
    expect(ModelSuggestionsOutputSchema.safeParse({ suggestions: [{ ...one, availability: "available" }] }).success).toBe(false);
    // Over-fetch once: up to eight checked options, three shown, the rest held for "Show more".
    expect(ModelSuggestionsOutputSchema.safeParse({ suggestions: Array(8).fill(one) }).success).toBe(true);
    expect(ModelSuggestionsOutputSchema.safeParse({ suggestions: Array(9).fill(one) }).success).toBe(false);
    expect(ModelSuggestionsOutputSchema.safeParse({ suggestions: [one], note: "hi" }).success).toBe(false);
  });
  it("describes the chat card meta", () => {
    expect(SuggestionCardMetaSchema.safeParse({ card: "plan_suggestions", set_id: "6b0c3f3e-7f55-4d1e-9a8a-0f5f3d7b3c11", version: 2, option_count: 3 }).success).toBe(true);
  });
});

describe("plan suggestion client", () => {
  it("calls each endpoint with the documented method and path", async () => {
    const calls: [string, string, unknown][] = [];
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      calls.push([init.method!, url.replace("http://test", ""), init.body ? JSON.parse(init.body as string) : undefined]);
      return { ok: true, status: 200, json: async () => ({ data: {} }) };
    }) as unknown as typeof globalThis.fetch;
    const api = createClient({ baseUrl: "http://test", fetch });
    await api.suggestions.startSuggestionSet("g", { headcount: 3, windows: [window] });
    await api.suggestions.getSuggestionSet("s");
    await api.suggestions.refineSuggestionSet("s", "cheaper");
    await api.suggestions.removeSuggestion("s", "o");
    await api.suggestions.shareSuggestionSet("s");
    await api.suggestions.reactToSuggestion("o", null);
    await api.suggestions.chooseSuggestion("s", { suggestion_id: "o", windows: [window], headcount: 3, needs_booking: false });
    await api.suggestions.listSuggestionSets("g");
    expect(calls.map(([m, p]) => `${m} ${p}`)).toEqual([
      "POST /groups/g/suggestion-sets", "GET /suggestion-sets/s", "POST /suggestion-sets/s/refine",
      "DELETE /suggestion-sets/s/suggestions/o", "POST /suggestion-sets/s/share", "PUT /suggestions/o/reaction",
      "POST /suggestion-sets/s/choose", "GET /groups/g/suggestion-sets",
    ]);
    expect(calls[2]![2]).toEqual({ prompt: "cheaper" });
    expect(calls[5]![2]).toEqual({ reaction: null });
  });
});

describe("browser inference contract", () => {
  const option = {title:"Bowling",activity_type:"bowling",venue_name:"Lanes",area:"",source_url:"https://a.sg",price_min_sgd:"5.50",price_max_sgd:"",hours_snippet:"",why_it_fits:"Group activity"};
  it("accepts bounded all-string output, rejecting numeric/null/extra fields", () => {
    expect(BrowserModelSuggestionsSchema.safeParse({suggestions:[option]}).success).toBe(true);
    for (const bad of [{...option,price_min_sgd:5.5},{...option,area:null},{...option,member_names:["A"]}])
      expect(BrowserModelSuggestionsSchema.safeParse({suggestions:[bad]}).success).toBe(false);
    expect(BrowserModelSuggestionsSchema.safeParse({suggestions:Array(8).fill(option)}).success).toBe(true);
    expect(BrowserModelSuggestionsSchema.safeParse({suggestions:Array(9).fill(option)}).success).toBe(false);
    expect(BrowserModelSuggestionsSchema.safeParse({suggestions:[{...option,price_min_sgd:'x'.repeat(13)}]}).success).toBe(false);
  });
  it("exports a JSON schema without nullable fields and bounds submitted raw output", () => {
    const item = SUGGESTIONS_RESPONSE_SCHEMA.properties.suggestions.items;
    expect([...item.required].sort()).toEqual(Object.keys(option).sort());
    expect(Object.values(item.properties).every(p => p.type === 'string')).toBe(true);
    expect(ModelInputSchema.safeParse({version:1,system:'system',prompt:'prompt',schema:SUGGESTIONS_RESPONSE_SCHEMA}).success).toBe(true);
    const body = {version:1,raw:JSON.stringify({suggestions:[option]}),source:'IN_CLOUD',model:'gemini-test'};
    expect(ModelOutputBodySchema.safeParse(body).success).toBe(true);
    for (const extra of [{raw:'x'.repeat(20001)},{version:0},{source:'unknown'},{sources:[]}])
      expect(ModelOutputBodySchema.safeParse({...body,...extra}).success).toBe(false);
    expect(ModelFailedBodySchema.safeParse({version:1,code:'no_model'}).success).toBe(true);
    expect(ModelFailedBodySchema.safeParse({version:1,code:'arbitrary provider response'}).success).toBe(false);
  });
  it("exposes the three handoff client calls", async () => {
    const request = vi.fn(async () => ({})) as never;
    const client = createPlanSuggestionsClient(request);
    await client.getModelInput('set');
    await client.submitModelOutput('set',{version:1,raw:'{}',source:'ON_DEVICE',model:'nano'});
    await client.failModel('set',{version:1,code:'model_error'});
    expect(request).toHaveBeenNthCalledWith(1,'GET','/suggestion-sets/set/model-input');
    expect(request).toHaveBeenNthCalledWith(2,'POST','/suggestion-sets/set/model-output',expect.objectContaining({source:'ON_DEVICE'}));
    expect(request).toHaveBeenNthCalledWith(3,'POST','/suggestion-sets/set/model-failed',{version:1,code:'model_error'});
  });
});
