/**
 * Judge demo seed: `pnpm db:seed:demo`
 *
 * Creates the five accounts, two groups with their chat, private planning
 * profiles and a shared set of four real Kallang options in each (src/demo/story.ts).
 * Safe to run again: it deletes only the accounts on the demo email domain and
 * the groups they own, then writes everything fresh with dates relative to now.
 *
 * Password: DEMO_PASSWORD from the root .env (at least 12 characters). Without
 * one, a random password is generated and printed once to this terminal. It is
 * never written to the repository.
 *
 * `--organiser=you@example.com` (or DEMO_ORGANISER_EMAIL) puts a real test
 * account in Priya's place, so it owns both demo groups with four fictional
 * friends. An existing account keeps its password, name and everything else
 * it has; only the demo groups it owns are replaced on each run. A new account
 * is created verified, with DEMO_PASSWORD.
 *
 * A database that is not on this machine needs `--allow-remote`, so a demo is
 * never written into the wrong database by accident. It refuses outright when
 * NODE_ENV is production unless `--allow-remote` is also given.
 */

import { createHash, randomBytes } from "node:crypto";
import postgres from "postgres";
import { requireRootEnv } from "@wibez/core/node";
import { hashDemoPassword } from "./demo/password";
import { CHECKED_AT, GROUPS, MEMBERS, OPTIONS, chatTime, demoSaturday, sgtIso, type DemoGroup, type DemoMemberKey } from "./demo/story";

requireRootEnv("DATABASE_URL");
const DATABASE_URL = process.env.DATABASE_URL!;
const allowRemote = process.argv.includes("--allow-remote");
const DOMAIN = (process.env.DEMO_EMAIL_DOMAIN || "demo.wibez.test").toLowerCase();
const ORGANISER_EMAIL = (process.argv.find((a) => a.startsWith("--organiser="))?.slice("--organiser=".length)
  ?? process.env.DEMO_ORGANISER_EMAIL ?? "").trim().toLowerCase();
const DEMO_GROUP_NAMES = GROUPS.map((g) => g.name);

function refuse(why: string): never {
  console.error(`db:seed:demo refused: ${why}`);
  process.exit(1);
}

const host = (() => { try { return new URL(DATABASE_URL).hostname; } catch { return ""; } })();
const isLocal = host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "";
if (!isLocal && !allowRemote) refuse(`DATABASE_URL points at ${host}, which is not local. Pass --allow-remote to seed the demo there.`);
if (process.env.NODE_ENV === "production" && !allowRemote) refuse("NODE_ENV is production. Pass --allow-remote if you really mean it.");
if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(DOMAIN)) refuse("DEMO_EMAIL_DOMAIN is not a domain name.");
if (ORGANISER_EMAIL && !/^[^\s@]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(ORGANISER_EMAIL)) refuse("--organiser is not an email address.");

let password = process.env.DEMO_PASSWORD ?? "";
let generated = false;
if (!password) { password = randomBytes(9).toString("base64url"); generated = true; }
if (password.length < 12) refuse("DEMO_PASSWORD must be at least 12 characters.");

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
const sql = postgres(DATABASE_URL, { max: 1 });

async function main() {
  const now = new Date();
  const demoEmails = MEMBERS.map((m) => `${m.emailLocal}@${DOMAIN}`);
  const organiserKey = MEMBERS[0]!.key;
  const emails = demoEmails.map((e, i) => (i === 0 && ORGANISER_EMAIL ? ORGANISER_EMAIL : e));
  const hashes = await Promise.all(MEMBERS.map(() => hashDemoPassword(password)));
  let organiserReused = false;

  await sql.begin(async (tx) => {
    // ── clear the previous demo, and nothing else ───────────────────────────
    // The fictional accounts on the demo domain are replaced. A real organiser
    // account is never deleted: only the demo groups it owns are.
    const fictional = demoEmails.filter((e) => e !== ORGANISER_EMAIL);
    const old = await tx`SELECT id FROM users WHERE lower(email) = ANY(${fictional})`;
    const oldIds = old.map((u) => u.id as string);
    if (oldIds.length) {
      await tx`DELETE FROM groups WHERE created_by = ANY(${oldIds}::uuid[])`;
      await tx`DELETE FROM users WHERE id = ANY(${oldIds}::uuid[])`;
    }
    let organiserId: string | null = null;
    if (ORGANISER_EMAIL) {
      const [existing] = await tx`SELECT id FROM users WHERE lower(email) = ${ORGANISER_EMAIL} AND deleted_at IS NULL`;
      if (existing) {
        organiserId = existing.id as string;
        organiserReused = true;
        await tx`DELETE FROM groups WHERE created_by = ${organiserId} AND name = ANY(${DEMO_GROUP_NAMES})`;
      }
    }

    // ── people ──────────────────────────────────────────────────────────────
    const ids = {} as Record<DemoMemberKey, string>;
    for (const [i, m] of MEMBERS.entries()) {
      if (m.key === organiserKey && organiserId) {
        ids[m.key] = organiserId;
        await tx`INSERT INTO profiles (user_id, bio, neighbourhood, languages, interests, availability)
          VALUES (${organiserId}, ${m.bio}, ${m.neighbourhood}, ${["en"]}, ${["climbing", "karaoke", "food"]}, ${tx.json({ weekends: true })})
          ON CONFLICT (user_id) DO NOTHING`;
        continue;
      }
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
    for (const g of GROUPS) await seedGroup(tx, g, ids, now);
  });

  for (const g of GROUPS) {
    console.log(`Demo seeded: "${g.name}", ${g.members.length} members, ${g.chat.length} chat lines, ${OPTIONS.length} real options for Saturday ${demoSaturday(now, g.weeksLater)}.`);
  }
  console.log("Sign in as any of:");
  for (const e of emails) console.log(`  ${e}`);
  console.log(`Judge account: ${emails[0]} (has no planning profile yet, so it sees the first-run questions).`);
  if (organiserReused) console.log(`${emails[0]} already existed: it keeps its own password. The other accounts use the password below.`);
  console.log(generated
    ? `Password (generated, shown once; set DEMO_PASSWORD in .env to choose your own): ${password}`
    : "Password: the DEMO_PASSWORD value in your .env.");
}

type Tx = postgres.TransactionSql;

/** One group: members, chat, the options W found, shared to chat the way shareSuggestionSet does it, then votes. */
async function seedGroup(tx: Tx, g: DemoGroup, ids: Record<DemoMemberKey, string>, now: Date) {
  const owner = ids[g.owner];
  const ownerName = MEMBERS.find((m) => m.key === g.owner)!.displayName;
  const [group] = await tx`INSERT INTO groups (name, kind, created_by, neighbourhood, host_enabled)
    VALUES (${g.name}, 'invite', ${owner}, 'Kallang', true) RETURNING id`;
  const groupId = group!.id as string;
  for (const key of g.members) {
    await tx`INSERT INTO group_members (group_id, user_id, role, joined_at)
      VALUES (${groupId}, ${ids[key]}, ${key === g.owner ? "owner" : "member"}, ${new Date(now.getTime() - 30 * 86_400_000)})`;
  }
  const [thread] = await tx`INSERT INTO threads (group_id, firestore_path) VALUES (${groupId}, ${`groups/${groupId}/messages`}) RETURNING id`;
  for (const [daysAgo, time, author, body] of g.chat) {
    await tx`INSERT INTO dev_messages (thread_id, author_id, body, kind, created_at)
      VALUES (${thread!.id}, ${ids[author]}, ${body}, 'text', ${chatTime(now, daysAgo, time)})`;
  }

  const date = demoSaturday(now, g.weeksLater);
  const windows = [{ start: sgtIso(date, "14:00"), end: sgtIso(date, "21:00") }];
  const sharedAt = new Date(now.getTime() - 20 * 60_000);
  const [set] = await tx`INSERT INTO suggestion_sets (group_id, created_by, status, current_version, description,
      budget_cap_cents, headcount, windows, candidate_dates, activity_hint, created_at, updated_at)
    VALUES (${groupId}, ${owner}, 'ready', 1, ${g.description}, 4000, ${g.members.length}, ${tx.json(windows)},
      ${tx.json([date])}, ${g.activityHint}, ${new Date(sharedAt.getTime() - 5 * 60_000)}, ${sharedAt})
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

  const meta = { card: "plan_suggestions", set_id: setId, version: 1, option_count: OPTIONS.length };
  const [audit] = await tx`INSERT INTO host_actions (group_id, tool, input, host_state)
    VALUES (${groupId}, 'share_suggestions', ${tx.json({ actor_id: owner, set_id: setId, version: 1 })}, 'approved') RETURNING id`;
  const [card] = await tx`INSERT INTO dev_messages (thread_id, author_id, body, kind, meta, created_at)
    VALUES (${thread!.id}, ${owner}, ${`${g.shareNote}\n${ownerName} shared ${OPTIONS.length} options suggested by W, the AI assistant.`},
      'host', ${tx.json(meta)}, ${sharedAt}) RETURNING id`;
  await tx`UPDATE suggestion_sets SET status = 'shared', shared_at = ${sharedAt}, shared_message_id = ${card!.id} WHERE id = ${setId}`;
  await tx`UPDATE host_actions SET output = ${tx.json({ message_id: card!.id })}, host_state = 'completed', dispatched_at = ${sharedAt} WHERE id = ${audit!.id}`;

  for (const [who, index, reaction] of g.reactions) {
    await tx`INSERT INTO suggestion_reactions (suggestion_id, user_id, reaction) VALUES (${optionIds[index]!}, ${ids[who]}, ${reaction})`;
  }
}

main().then(() => sql.end()).catch(async (error) => {
  console.error(error);
  await sql.end();
  process.exit(1);
});
