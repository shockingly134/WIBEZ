import type { ChatBriefModelOutput } from "@wibez/core";

/**
 * Few-shot examples for Draft from chat on Gemini Nano. Nano is small and has
 * seen little Singlish, so before each call we pick the 3 examples closest to
 * the chat and put them in front of it. No training, no network: the bank is
 * this file, and the pick runs on the device like the rest of the task.
 *
 * Rules for the bank:
 *  - Invented chats only. No real group's messages (no consent).
 *  - Each answer copies phrases exactly from its own chat, the same contract
 *    as the real task. A test checks this.
 *  - Kept apart from the 20 eval fixtures (a test checks overlap), or the eval
 *    would be scoring the model on answers it was just shown.
 *  - Each one teaches a trap the fixtures showed: a past event, a day someone
 *    rejected, a price that is not per person, an option the group dropped,
 *    or a chat with no plan at all.
 *
 * Safety does not depend on the examples. resolveBrief() checks every phrase
 * against the real chat, so a phrase copied from an example is dropped.
 */

export type SinglishExample = { chat: string; out: ChatBriefModelOutput; teaches: string };

const ex = (chat: string, teaches: string, o: Partial<ChatBriefModelOutput>): SinglishExample => ({
  chat, teaches,
  out: { activity_phrase: "", day_phrases: [], headcount_phrase: "", budget_phrase: "", description: "", ...o },
});

export const SINGLISH_EXAMPLES: readonly SinglishExample[] = [
  ex("Hafiz: bo jio ah\nCheryl: ok ok this time jio you. laser tag sat night?\nHafiz: can, 7 of us confirm\nCheryl: keep it under $35 pls",
    "bo jio, plan in the middle of banter",
    { activity_phrase: "laser tag", day_phrases: ["sat night"], headcount_phrase: "7 of us", budget_phrase: "under $35", description: "Laser tag night so nobody is left out" }),
  ex("Wen: last sat the ktv damn shiok\nArjun: ya but this round try ice skating?\nWen: sun can\nArjun: 4 pax",
    "a past outing is not the plan",
    { activity_phrase: "ice skating", day_phrases: ["sun"], headcount_phrase: "4 pax", description: "Trying something new after a fun night out" }),
  ex("Mei Ling: fri cannot, got OT\nSam: then sat lor\nMei Ling: sat ok. go cycling at east coast?\nSam: wah shiok",
    "a day someone rejected is not a day",
    { activity_phrase: "cycling", day_phrases: ["sat"], description: "Easy ride by the sea" }),
  ex("Jas: sian week, need to unwind\nKai: spa? damn ex leh\nJas: ok then kayaking, $40 per pax max\nKai: next sun morning?",
    "an option the group dropped",
    { activity_phrase: "kayaking", day_phrases: ["next sun morning"], budget_phrase: "$40 per pax max", description: "Unwinding on the water after a long week" }),
  ex("Ryan: who wanna chope a court? badminton tues 8pm\nNadia: me! bring my sis, so 4 of us",
    "chope, time with the day",
    { activity_phrase: "badminton", day_phrases: ["tues 8pm"], headcount_phrase: "4 of us", description: "Weeknight badminton" }),
  ex("Faris: drinks thurs after work?\nJoanne: ok but must catch last MRT hor\nFaris: 3 of us only, budget $50 can",
    "last MRT is a constraint, not a day",
    { activity_phrase: "drinks", day_phrases: ["thurs"], headcount_phrase: "3 of us", budget_phrase: "budget $50", description: "After-work drinks, home before the last train" }),
  ex("Shu: whatever also ok\nIrfan: then hawker lah, cheap and good\nShu: tonight? 5 of us",
    "an open answer, then a pick",
    { activity_phrase: "hawker", day_phrases: ["tonight"], headcount_phrase: "5 of us", description: "Cheap and good hawker dinner" }),
  ex("Elaine: durian party at my place sat?\nVik: ok i bring 2 more friends\nElaine: so about ten of us",
    "headcount in words, not the extra friends",
    { activity_phrase: "durian party", day_phrases: ["sat"], headcount_phrase: "ten of us", description: "Durian at home with friends of friends" }),
  ex("Hong: grab there cost $12 nia\nPei: ok. trampoline park sun afternoon, entry $28 each\nHong: 6 pax",
    "a taxi fare is not the budget",
    { activity_phrase: "trampoline park", day_phrases: ["sun afternoon"], headcount_phrase: "6 pax", budget_phrase: "$28 each", description: "Bouncy afternoon out" }),
  ex("Daniel: paintball sat or sun?\nAmira: either can\nDaniel: ok both, 10 people",
    "two possible days",
    { activity_phrase: "paintball", day_phrases: ["sat", "sun"], headcount_phrase: "10 people", description: "Big group paintball" }),
  ex("Yusof: jom go eat prata tmr morning\nAnand: ok machan, 3 of us",
    "Malay and Tamil words",
    { activity_phrase: "prata", day_phrases: ["tmr morning"], headcount_phrase: "3 of us", description: "Prata breakfast" }),
  ex("Clara: so sian, nothing to do\nBen: same lor\nClara: haha",
    "no plan at all: leave everything empty",
    { description: "Bored, no plan yet" }),
  ex("Ah Boy: steady, go archery\nKelly: next wed night can?\nAh Boy: jialat, wed got class. thurs night better\nKelly: ok thurs night",
    "a day that changed",
    { activity_phrase: "archery", day_phrases: ["thurs night"], description: "Trying archery on a weeknight" }),
  ex("Sara: high tea next sat?\nLiyana: i ok, but cheaper pls, 30 dollars max\nSara: fine, 4 of us",
    "money in words",
    { activity_phrase: "high tea", day_phrases: ["next sat"], headcount_phrase: "4 of us", budget_phrase: "30 dollars max", description: "Budget-friendly high tea" }),
  ex("Terence: looking for chess kakis sun afternoon, need 2 more",
    "\"need 2 more\" is not the headcount",
    { activity_phrase: "chess", day_phrases: ["sun afternoon"], description: "Casual chess, open to more players" }),
  ex("JOEL: SKATING TONIGHT?? 😂\nRina: lol ok\nJoel: 3 pax, $20 max ok",
    "shouting and emoji: copy as written",
    { activity_phrase: "SKATING", day_phrases: ["TONIGHT"], headcount_phrase: "3 pax", budget_phrase: "$20 max", description: "Last-minute skating" }),
  ex("Ivy: if rain we go indoor climbing instead\nMax: sat afternoon then\nIvy: ya, 5 pax",
    "a rain plan that became the plan",
    { activity_phrase: "indoor climbing", day_phrases: ["sat afternoon"], headcount_phrase: "5 pax", description: "Rain-proof climbing" }),
  ex("Kev: wanna play pool fri nite?\nTasha: ok, 4 of us",
    "short forms like nite",
    { activity_phrase: "pool", day_phrases: ["fri nite"], headcount_phrase: "4 of us", description: "Friday pool" }),
  ex("Ong: this coming sat cannot, next sat?\nLisa: next sat ok. go zoo?\nOng: ok, 2 adults 2 kids so 4",
    "this coming vs next, and a summed headcount",
    { activity_phrase: "zoo", day_phrases: ["next sat"], headcount_phrase: "so 4", description: "Family day at the zoo" }),
  ex("Hana: omakase fri? like $80 to $100 per person\nZack: wah atas. ok lah once in a while\nHana: 2 of us",
    "a price range: copy the whole range",
    { activity_phrase: "omakase", day_phrases: ["fri"], headcount_phrase: "2 of us", budget_phrase: "$80 to $100 per person", description: "A treat dinner" }),
];

/** Shown when nothing in the chat matches: a past event, a fare that is not the budget, and an empty chat. */
export const DEFAULT_EXAMPLES = [1, 8, 11] as const;

export const EXAMPLES_MAX = 3;
/** Characters held back from the chat for the examples, so the prompt still fits Nano. */
export const EXAMPLES_RESERVE_CHARS = 1_500;

const STOP = new Set(["the", "to", "at", "of", "and", "or", "in", "on", "for", "is", "it", "we", "you", "go", "so", "me", "my", "us", "this", "that", "then", "ok"]);

/** Words that can match between chats. Speaker names are dropped so they never drive the pick. */
export function exampleTokens(chat: string): Set<string> {
  const body = chat.split("\n").map((line) => line.replace(/^[^:\n]{1,40}:\s*/, "")).join(" ");
  return new Set(body.toLowerCase().normalize("NFKC").split(/[^a-z0-9$]+/).filter((w) => w.length >= 2 && !STOP.has(w)));
}

const BANK_TOKENS = SINGLISH_EXAMPLES.map((e) => exampleTokens(e.chat));
const DF = new Map<string, number>();
for (const tokens of BANK_TOKENS) for (const w of tokens) DF.set(w, (DF.get(w) ?? 0) + 1);

/**
 * The k examples sharing the most words with the chat, rare words counting
 * more (inverse document frequency). Ties go to the earlier example, so the
 * pick is the same every time for the same chat.
 */
export function pickExamples(chat: string, k: number = EXAMPLES_MAX): SinglishExample[] {
  const n = Math.max(0, Math.min(EXAMPLES_MAX, Math.floor(k)));
  if (n === 0) return [];
  const words = exampleTokens(chat);
  const scored = BANK_TOKENS.map((tokens, i) => {
    let score = 0;
    for (const w of tokens) if (words.has(w)) score += Math.log(1 + SINGLISH_EXAMPLES.length / DF.get(w)!);
    return { i, score };
  }).filter((s) => s.score > 0).sort((a, b) => b.score - a.score || a.i - b.i).map((s) => s.i);
  for (const d of DEFAULT_EXAMPLES) if (!scored.includes(d)) scored.push(d);
  return scored.slice(0, n).map((i) => SINGLISH_EXAMPLES[i]!);
}

const shot = (e: SinglishExample) => `Chat:\n${e.chat}\nAnswer: ${JSON.stringify(e.out)}`;

/**
 * The chat with its examples in front. Examples are dropped from the end
 * until the whole prompt fits maxChars; the chat itself is never cut here
 * (chatTranscript already sized it). With no examples the prompt is the chat
 * alone, exactly as before.
 */
export function promptWithExamples(chat: string, examples: readonly SinglishExample[], maxChars: number): string {
  const kept = [...examples];
  while (kept.length) {
    const prompt = [
      "Examples from other chats. They show the format only: copy phrases ONLY from the chat after them.",
      ...kept.map(shot),
      "Now this chat:",
      chat,
    ].join("\n\n");
    if (prompt.length <= maxChars) return prompt;
    kept.pop();
  }
  return chat;
}
