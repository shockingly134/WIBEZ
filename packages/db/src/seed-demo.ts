/**
 * Judge demo seed: `pnpm db:seed:demo`
 *
 * Creates the five accounts, the group, a week of chat, private planning
 * profiles and a shared set of four real Kallang options (src/demo/story.ts).
 * Safe to run again: it deletes only the accounts on the demo email domain and
 * the groups they own, then writes everything fresh with dates relative to now.
 *
 * Password: DEMO_PASSWORD from the root .env (at least 12 characters). Without
 * one, a random password is generated and printed once to this terminal. It is
 * never written to the repository.
 *
 * A database that is not on this machine needs `--allow-remote`, so a demo is
 * never written into the wrong database by accident. It refuses outright when
 * NODE_ENV is production unless `--allow-remote` is also given.
 */

import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";
import { requireRootEnv } from "@wibez/core/node";
import { hashDemoPassword } from "./demo/password";
import { CHAT, CHECKED_AT, GROUP_NAME, MEMBERS, OPTIONS, REACTIONS, chatTime, demoSaturday, sgtIso, type DemoMemberKey } from "./demo/story";

requireRootEnv("DATABASE_URL");
const DATABASE_URL = process.env.DATABASE_URL!;
const allowRemote = process.argv.includes("--allow-remote");
const DOMAIN = (process.env.DEMO_EMAIL_DOMAIN || "demo.wibez.test").toLowerCase();

function refuse(why: string): never {
  console.error(`db:seed:demo refused: ${why}`);
  process.exit(1);
}

const host = (() => { try { return new URL(DATABASE_URL).hostname; } catch { return ""; } })();
const isLocal = host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "";
if (!isLocal && !allowRemote) refuse(`DATABASE_URL points at ${host}, which is not local. Pass --allow-remote to seed the demo there.`);
if (process.env.NODE_ENV === "production" && !allowRemote) refuse("NODE_ENV is production. Pass --allow-remote if you really mean it.");
if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(DOMAIN)) refuse("DEMO_EMAIL_DOMAIN is not a domain name.");

let password = process.env.DEMO_PASSWORD ?? "";
let generated = false;
if (!password) { password = randomBytes(9).toString("base64url"); generated = true; }
if (password.length < 12) refuse("DEMO_PASSWORD must be at least 12 characters.");

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const sql = postgres(DATABASE_URL, { max: 1 });

async function main() {
  const now = new Date();
  const emails = MEMBERS.map((m) => `${m.emailLocal}@${DOMAIN}`);
  const hashes = await Promise.all(MEMBERS.map(() => hashDemoPassword(password)));

  await sql.begin(async (tx) => {
    // ── clear the previous demo, and nothing else ───────────────────────────
    const old = await tx`SELECT id FROM users WHERE lower(email) = ANY(${emails})`;
    const oldIds = old.map((u) => u.id as string);
    if (oldIds.length) {
      await tx`DELETE FROM groups WHERE created_by = ANY(${oldIds}::uuid[])`;
      await tx`DELETE FROM users WHERE id = ANY(${oldIds}::uuid[])`;
    }

    // ── people ──────────────────────────────────────────────────────────────
    const ids = {} as Record<DemoMemberKey, string>;
    for (const [i, m] of MEMBERS.entries()) {
      const [u] = await tx`INSERT INTO users (email, email_verified_at, display_name, password_hash, password_changed_at)
        VALUES (${emails[i]!}, now(), ${m.displayName}, ${hashes[i]!}, now()) RETURNING id`;
      ids[m.key] = u!.id as string;
      await tx`INSERT INTO profiles (user_id, bio, neighbourhood, languages, interests, availability)
        VALUES (${u!.id}, ${m.bio}, ${m.neighbourhood}, ${["en"]}, ${["climbing", "karaoke", "food"]}, ${tx.json({ weekends: true })})`;
      if (m.profile) {
        const p = m.profile;
        await tx`INSERT INTO user_planning_profiles (user_id, region, home_station, travel_modes, budget_comfort_cents,
            budget_limit_cents, halal_required, priorities, weekday_late_ok)
          VALUES (${u!.id}, ${p.region}, ${p.home_station}, ${p.travel_modes}, ${p.budget_comfort_cents},
            ${p.budget_limit_cents}, ${p.halal_required}, ${p.priorities}, ${p.weekday_late_ok})`;
      }
    }
    const owner = ids.priya;

    // ── the group and its chat ──────────────────────────────────────────────
    const [group] = await tx`INSERT INTO groups (name, kind, created_by, neighbourhood, host_enabled)
      VALUES (${GROUP_NAME}, 'invite', ${owner}, 'Kallang', true) RETURNING id`;
    const groupId = group!.id as string;
    for (const m of MEMBERS) {
      await tx`INSERT INTO group_members (group_id, user_id, role, joined_at)
        VALUES (${groupId}, ${ids[m.key]}, ${m.key === "priya" ? "owner" : "member"}, ${new Date(now.getTime() - 30 * 86_400_000)})`;
    }
    const [thread] = await tx`INSERT INTO threads (group_id, firestore_path) VALUES (${groupId}, ${`groups/${groupId}/messages`}) RETURNING id`;
    for (const [daysAgo, time, author, body] of CHAT) {
      await tx`INSERT INTO dev_messages (thread_id, author_id, body, kind, created_at)
        VALUES (${thread!.id}, ${ids[author]}, ${body}, 'text', ${chatTime(now, daysAgo, time)})`;
    }

    // ── the options W found, already shared to the group ────────────────────
    const date = demoSaturday(now);
    const windows = [{ start: sgtIso(date, "14:00"), end: sgtIso(date, "21:00") }];
    const sharedAt = new Date(now.getTime() - 20 * 60_000);
    const [set] = await tx`INSERT INTO suggestion_sets (group_id, created_by, status, current_version, description,
        budget_cap_cents, headcount, windows, candidate_dates, activity_hint, shared_at, created_at, updated_at)
      VALUES (${groupId}, ${owner}, 'ready', 1, 'Welcome-back meetup for Arun: climbing or karaoke, then a halal dinner',
        4000, ${MEMBERS.length}, ${tx.json(windows)}, ${tx.json([date])}, 'climbing or karaoke', null,
        ${new Date(sharedAt.getTime() - 5 * 60_000)}, ${sharedAt})
      RETURNING id`;
    const setId = set!.id as string;
    const optionIds: string[] = [];
    for (const [position, o] of OPTIONS.entries()) {
      const [row] = await tx`INSERT INTO suggestions (set_id, version, position, title, activity_type, venue_name, area,
          price_min_cents, price_max_cents, over_budget, availability, hours_snippet, source_url, source_title,
          source_sha256, checked_at, why_it_fits)
        VALUES (${setId}, 1, ${position}, ${o.title}, ${o.activity_type}, ${o.venue_name}, ${o.area},
          ${o.price_min_cents}, ${o.price_max_cents}, ${o.price_min_cents !== null && o.price_min_cents > 4000},
          ${o.hours_snippet ? "hours_listed" : "not_checked"}, ${o.hours_snippet}, ${o.source_url}, ${o.source},
          ${sha256(o.source)}, ${CHECKED_AT}, ${o.why_it_fits})
        RETURNING id`;
      optionIds.push(row!.id as string);
    }

    // Shared the way shareSuggestionSet does it: an audited host action, then the card in chat.
    const meta = { card: "plan_suggestions", set_id: setId, version: 1, option_count: OPTIONS.length };
    const [audit] = await tx`INSERT INTO host_actions (group_id, tool, input, host_state)
      VALUES (${groupId}, 'share_suggestions', ${tx.json({ actor_id: owner, set_id: setId, version: 1 })}, 'approved') RETURNING id`;
    const [card] = await tx`INSERT INTO dev_messages (thread_id, author_id, body, kind, meta, created_at)
      VALUES (${thread!.id}, ${owner}, ${`Here's what W found for Saturday, vote away!\nPriya Nair shared ${OPTIONS.length} options suggested by W, the AI assistant.`},
        'host', ${tx.json(meta)}, ${sharedAt}) RETURNING id`;
    await tx`UPDATE suggestion_sets SET status = 'shared', shared_at = ${sharedAt}, shared_message_id = ${card!.id} WHERE id = ${setId}`;
    await tx`UPDATE host_actions SET output = ${tx.json({ message_id: card!.id })}, host_state = 'completed', dispatched_at = ${sharedAt} WHERE id = ${audit!.id}`;

    for (const [who, index, reaction] of REACTIONS) {
      await tx`INSERT INTO suggestion_reactions (suggestion_id, user_id, reaction) VALUES (${optionIds[index]!}, ${ids[who]}, ${reaction})`;
    }
  });

  console.log(`Demo seeded: "${GROUP_NAME}", ${MEMBERS.length} members, ${CHAT.length} chat lines, ${OPTIONS.length} real options for Saturday ${demoSaturday(now)}.`);
  console.log("Sign in as any of:");
  for (const e of emails) console.log(`  ${e}`);
  console.log(`Judge account: ${emails[0]} (has no planning profile yet, so it sees the first-run questions).`);
  console.log(generated
    ? `Password (generated, shown once; set DEMO_PASSWORD in .env to choose your own): ${password}`
    : "Password: the DEMO_PASSWORD value in your .env.");
}

main().then(() => sql.end()).catch(async (error) => {
  console.error(error);
  await sql.end();
  process.exit(1);
});
