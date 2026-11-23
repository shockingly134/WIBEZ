/**
 * Local demo data for the ranking engine and the Before we book card.
 * Development databases only. Every venue is a clearly marked demo on
 * example.com, never a real business.
 *
 *   pnpm --filter @wibez/api exec tsx scripts/seed-booking-demo.ts <group-id> <host-user-id>
 *
 * Safe to run again: it removes its own previous demo set first.
 */
import { createHash } from "node:crypto";
import { BOOKING_REVIEW_RESPONSE_SCHEMA } from "@wibez/core";
import { buildBookingReviewPrompt, gateBookingReview, prepareBookingPages } from "@wibez/ai";
import { sql } from "../src/db";

const MARK = "[demo] ranking and booking review";
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const sgt = (iso: string) => new Date(`${iso}+08:00`).toISOString();

async function main() {
  const [groupId, hostId] = process.argv.slice(2);
  if (!groupId || !hostId) throw new Error("usage: seed-booking-demo.ts <group-id> <host-user-id>");
  const url = process.env.DATABASE_URL ?? "";
  if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url)) throw new Error("Refusing: this seed only runs against a local database.");

  const members = (await sql`SELECT user_id FROM group_members WHERE group_id = ${groupId}::uuid AND left_at IS NULL ORDER BY joined_at`).map((r) => r.user_id as string);
  if (!members.includes(hostId)) throw new Error("The host is not a member of that group.");
  const others = members.filter((m) => m !== hostId);
  const [thread] = await sql`SELECT id FROM threads WHERE group_id = ${groupId}::uuid`;
  if (!thread) throw new Error("That group has no chat thread.");

  // Clean up the previous run.
  const old = await sql`SELECT id FROM suggestion_sets WHERE group_id = ${groupId}::uuid AND description = ${MARK}`;
  for (const o of old) {
    await sql`DELETE FROM dev_messages WHERE meta->>'set_id' = ${o.id as string}`;
    await sql`DELETE FROM host_actions WHERE tool = 'booking_review' AND input->>'set_id' = ${o.id as string}`;
    await sql`DELETE FROM suggestion_sets WHERE id = ${o.id}`;
  }

  await sql`UPDATE groups SET host_enabled = true WHERE id = ${groupId}::uuid`;

  // Private limits: the engine reads these; nobody else ever sees them.
  const limits = [
    { user: hostId, limit: 4500, comfort: 3000, halal: false, car: false, station: "Tampines" },
    { user: others[0], limit: 3000, comfort: 2500, halal: false, car: false, station: "Jurong East" },
    { user: others[1], limit: null, comfort: null, halal: true, car: false, station: "Woodlands" },
    { user: others[2], limit: 8000, comfort: 5000, halal: false, car: true, station: "Bishan" },
  ].filter((l) => l.user);
  for (const l of limits) {
    await sql`INSERT INTO member_planning_constraints (group_id, user_id, budget_limit_cents, budget_comfort_cents, halal_required, has_car, home_station, travel_comfort_min)
      VALUES (${groupId}::uuid, ${l.user!}, ${l.limit}, ${l.comfort}, ${l.halal}, ${l.car}, ${l.station}, 40)
      ON CONFLICT (group_id, user_id) DO UPDATE SET budget_limit_cents = EXCLUDED.budget_limit_cents, budget_comfort_cents = EXCLUDED.budget_comfort_cents,
        halal_required = EXCLUDED.halal_required, has_car = EXCLUDED.has_car, home_station = EXCLUDED.home_station, travel_comfort_min = 40, updated_at = now()`;
  }

  const windows = [{ start: sgt("2026-11-28T19:00:00"), end: sgt("2026-11-28T22:30:00"), preference: 0 }];
  const [set] = await sql`INSERT INTO suggestion_sets (group_id, created_by, status, current_version, headcount, windows, candidate_dates,
      budget_cap_cents, description, activity_hint, shared_at)
    VALUES (${groupId}::uuid, ${hostId}, 'shared', 1, ${members.length}, ${JSON.stringify(windows)}, '["2026-11-28"]', 4000, ${MARK}, 'karaoke', now())
    RETURNING id`;
  const setId = set!.id as string;

  const KTV_URL = "https://example.com/demo/starlight-ktv/party-rooms";
  const options = [
    { title: "Karaoke night at Starlight KTV (demo)", venue: "Starlight KTV (demo)", area: "Bugis", price: 2800, url: KTV_URL,
      source: "Starlight KTV party rooms from $28++ per pax · halal-certified kitchen", hours: "Open daily 12pm to 2am", why: "Private rooms for groups, near the MRT." },
    { title: "Board games at Meeple Den (demo)", venue: "Meeple Den (demo)", area: "Tampines", price: null, url: "https://example.com/demo/meeple-den",
      source: "Meeple Den board game cafe", hours: null, why: "Hundreds of games and space for a big table." },
    { title: "Omakase dinner at Kaiseki Nine (demo)", venue: "Kaiseki Nine (demo)", area: "Tanjong Pagar", price: 6800, url: "https://example.com/demo/kaiseki-nine",
      source: "Kaiseki Nine omakase $68++ per person", hours: "Dinner 6pm to 11pm", why: "A treat night with a counter for the group." },
  ];
  const ids: string[] = [];
  for (const [i, o] of options.entries()) {
    const [row] = await sql`INSERT INTO suggestions (set_id, version, position, title, activity_type, venue_name, area, price_min_cents, price_max_cents,
        availability, hours_snippet, source_url, source_title, source_sha256, checked_at, why_it_fits)
      VALUES (${setId}, 1, ${i}, ${o.title}, 'karaoke', ${o.venue}, ${o.area}, ${o.price}, ${o.price}, ${o.hours ? "hours_listed" : "not_checked"},
        ${o.hours}, ${o.url}, ${o.source}, ${sha(o.source)}, now(), ${o.why}) RETURNING id`;
    ids.push(row!.id as string);
  }
  await sql`INSERT INTO dev_messages (thread_id, author_id, body, kind, meta)
    VALUES (${thread.id}, ${hostId}, 'Shared 3 options suggested by W, the AI assistant.', 'host',
      ${JSON.stringify({ card: "plan_suggestions", set_id: setId, version: 1, option_count: 3 })})`;

  // Reactions: two up on karaoke, one down on omakase.
  if (others[0]) await sql`INSERT INTO suggestion_reactions (suggestion_id, user_id, reaction) VALUES (${ids[0]!}, ${others[0]}, 'up')`;
  if (others[2]) await sql`INSERT INTO suggestion_reactions (suggestion_id, user_id, reaction) VALUES (${ids[0]!}, ${others[2]}, 'up')`;
  if (others[3]) await sql`INSERT INTO suggestion_reactions (suggestion_id, user_id, reaction) VALUES (${ids[2]!}, ${others[3]}, 'down')`;

  // A finished booking check for the karaoke option, run through the real gate.
  const pages = prepareBookingPages([{
    url: KTV_URL, title: "Starlight KTV party room terms (demo)",
    content: "Party rooms from $28++ per pax. Prices are subject to 10% service charge and 9% GST. A deposit of $50 is required to hold a room. " +
      "Cancellations made less than 24 hours before the booking are non-refundable. Minimum spend $150 per room. Rooms are held for 3 hours. " +
      "Outside food and drinks are not allowed. Guests must be 18 and above to order alcohol.",
  }]);
  const q = (quote: string) => ({ quote, source_url: KTV_URL });
  const raw = JSON.stringify({
    listed_price: q("Party rooms from $28++ per pax"),
    service_and_tax: q("subject to 10% service charge and 9% GST"),
    deposit: q("A deposit of $50 is required to hold a room"),
    cancellation: q("Cancellations made less than 24 hours before the booking are non-refundable"),
    minimum_spend: q("Minimum spend $150 per room"),
    time_limit: q("Rooms are held for 3 hours"),
    other_terms: [{ label: "Outside food", ...q("Outside food and drinks are not allowed") }, { label: "Age", ...q("Guests must be 18 and above to order alcohol") }],
  });
  const gate = gateBookingReview({ raw, pages, headcount: members.length });
  if (!gate.ok) throw new Error("demo answer failed the gate");
  const { system, prompt } = buildBookingReviewPrompt({ venueName: options[0]!.venue, date: "2026-11-28", headcount: members.length }, pages);
  void BOOKING_REVIEW_RESPONSE_SCHEMA;
  const input = { actor_id: hostId, set_id: setId, suggestion_id: ids[0], venue_name: options[0]!.venue, date: "2026-11-28", headcount: members.length, pages, system, prompt, prompt_sha256: sha(prompt) };
  const [review] = await sql`INSERT INTO host_actions (group_id, tool, input, host_state, dispatched_at)
    VALUES (${groupId}::uuid, 'booking_review', ${JSON.stringify(input)}, 'completed', now()) RETURNING id`;
  const [msg] = await sql`INSERT INTO dev_messages (thread_id, author_id, body, kind, meta)
    VALUES (${thread.id}, ${hostId}, ${`Wants to book ${options[0]!.venue}. W, the AI assistant, checked the venue's terms.`}, 'host',
      ${JSON.stringify({ card: "booking_review", review_id: review!.id, set_id: setId })}) RETURNING id`;
  await sql`UPDATE host_actions SET output = ${JSON.stringify({ terms: gate.terms, money: gate.money, dropped: gate.dropped, source: "in_cloud", model: "demo seed", message_id: msg!.id })}
    WHERE id = ${review!.id}`;

  console.log(`Demo set ${setId} with ${ids.length} options and booking check ${review!.id} in group ${groupId}.`);
  console.log(`Per person ${gate.money.per_head_cents} cents, group total ${gate.money.group_total_cents} cents for ${members.length}.`);
}

main().then(() => sql.end()).catch(async (e) => { console.error(e instanceof Error ? e.message : e); await sql.end(); process.exit(1); });
