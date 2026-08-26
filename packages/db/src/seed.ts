/**
 * Seed script — `pnpm db:seed --users=50`
 *
 * Produces a database you can actually develop against: real Singapore
 * neighbourhoods, groups with overlapping membership, and requests sitting at
 * every one of the 13 queue statuses so the admin console has something to
 * render in every filter.
 *
 * Requests are moved into place with `transition_request()`, never with a
 * direct UPDATE — seed data that could not have arisen legally is worse than
 * no seed data.
 */

import postgres from "postgres";
import { loadRootEnv } from "@wibez/core";
import { recomputeAllRequests } from "./priority-store";

loadRootEnv();

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}

const userCount = Number(
  process.argv.find((a) => a.startsWith("--users="))?.split("=")[1] ?? 50,
);

const sql = postgres(DATABASE_URL);

// ── Singapore-shaped fixture data ────────────────────────────────────────────

const NEIGHBOURHOODS = [
  "Tampines", "Jurong East", "Bishan", "Serangoon", "Clementi", "Punggol",
  "Bedok", "Woodlands", "Queenstown", "Toa Payoh", "Ang Mo Kio", "Pasir Ris",
];

const GIVEN = [
  "Wei Ming", "Siti", "Arun", "Priya", "Jia Hui", "Marcus", "Nur", "Daniel",
  "Xin Yi", "Rahul", "Cheryl", "Faizal", "Hui Ling", "Joel", "Aisha", "Kenneth",
  "Meera", "Zhi Hao", "Nadia", "Bryan", "Shu Ting", "Ivan", "Lakshmi", "Ryan",
];
const FAMILY = [
  "Tan", "Lim", "Lee", "Ng", "Wong", "Chan", "Kumar", "Rahman", "Goh", "Teo",
  "Ong", "Sim", "Chua", "Menon", "Yeo", "Koh",
];

const ACTIVITIES = [
  "badminton", "bowling", "karaoke", "dining", "bouldering", "kayaking",
  "board games", "futsal", "cycling", "escape room",
];
/** venues.bookable = true drives the published "what we can book" list */
const BOOKABLE = new Set(["badminton", "bowling", "karaoke", "dining"]);

const INTERESTS = [
  "sports", "food", "music", "films", "hiking", "gaming", "photography",
  "reading", "coffee", "climbing",
];

const VENUES: [string, string, string][] = [
  ["Singapore Badminton Hall", "100 Guillemard Rd", "badminton"],
  ["OCBC Arena Hall 2", "5 Stadium Dr", "badminton"],
  ["Orchid Bowl @ SAFRA Tampines", "1/2 Tampines St 92", "bowling"],
  ["K Star Karaoke Bugis", "201 Victoria St", "karaoke"],
  ["Old Airport Road Food Centre", "51 Old Airport Rd", "dining"],
  ["Boulder Movement Bugis", "213 Henderson Rd", "bouldering"],
  ["Kallang Water Sports Centre", "10 Stadium Blvd", "kayaking"],
];

const GROUP_NAMES = [
  "The Crew", "Weekend Warriors", "Friday Night", "Shuttle Buddies",
  "East Side Eats", "Court Kakis", "Sunday Runners", "Late Night Karaoke",
  "Bishan Ballers", "Makan Squad", "Boulder Gang", "Kayak Kakis",
];

// ── helpers ──────────────────────────────────────────────────────────────────

const rand = <T>(a: readonly T[]): T => a[Math.floor(Math.random() * a.length)]!;
const randInt = (lo: number, hi: number) => lo + Math.floor(Math.random() * (hi - lo + 1));
const sample = <T>(a: readonly T[], n: number): T[] =>
  [...a].sort(() => Math.random() - 0.5).slice(0, n);
const hoursFromNow = (h: number) => new Date(Date.now() + h * 3_600_000);
const daysFromNow = (d: number) => hoursFromNow(d * 24);

/** Every seeded user is over 18 — the age gate stays on in dev. */
function adultDob(): string {
  const age = randInt(19, 38);
  const d = new Date();
  d.setFullYear(d.getFullYear() - age);
  d.setMonth(randInt(0, 11), randInt(1, 28));
  return d.toISOString().slice(0, 10);
}

const token = () => Math.random().toString(36).slice(2, 12);

/** The 13 queue statuses, and the actor scope each hop needs. */
const PATHS: Record<string, ("member" | "admin" | "system")[]> = {
  draft:        [],
  voting:       ["member"],
  queued:       ["member"],
  self_serve:   ["member"],
  cancelled:    ["member"],
  under_review: ["member", "admin"],
  info_needed:  ["member", "admin", "admin"],
  held:         ["member", "admin"],
  quoted:       ["member", "admin", "admin"],
  accepted:     ["member", "admin", "admin", "member"],
  booked:       ["member", "admin", "admin", "member", "admin"],
  declined:     ["member", "admin", "admin"],
  expired:      ["member", "system"],
};

const STATUS_STEPS: Record<string, string[]> = {
  draft:        [],
  voting:       ["voting"],
  queued:       ["queued"],
  self_serve:   ["self_serve"],
  cancelled:    ["cancelled"],
  under_review: ["queued", "under_review"],
  info_needed:  ["queued", "under_review", "info_needed"],
  held:         ["queued", "held"],
  quoted:       ["queued", "under_review", "quoted"],
  accepted:     ["queued", "under_review", "quoted", "accepted"],
  booked:       ["queued", "under_review", "quoted", "accepted", "booked"],
  declined:     ["queued", "under_review", "declined"],
  expired:      ["queued", "expired"],
};

const REASONS: Record<string, string> = {
  declined: "The hall is fully booked that weekend. Next Saturday has 7pm free if that works.",
  held:     "There is an open report involving a member of this group.",
};

// ── run ──────────────────────────────────────────────────────────────────────

async function main() {
  console.log(`Seeding ${userCount} users into ${DATABASE_URL!.replace(/:[^:@]*@/, ":***@")}`);

  // Wipe in dependency order. Never touches the migration journal.
  await sql`
    TRUNCATE
      host_actions, attendance, wibez_scores, reports, blocks,
      match_results, match_runs, match_pool,
      event_interests, post_comments, post_likes, post_media, posts,
      payments, receipts, bookings, quotes,
      request_votes, activity_requests,
      threads, group_invites, group_members, groups,
      verifications, personality, profiles, venues, users
    RESTART IDENTITY CASCADE`;

  // ── venues ────────────────────────────────────────────────────────────────
  const venues = await sql`
    INSERT INTO venues ${sql(
      VENUES.map(([name, address, activity_type]) => ({
        name, address,
        neighbourhood: rand(NEIGHBOURHOODS),
        activity_type,
        bookable: BOOKABLE.has(activity_type),
      })),
    )} RETURNING id, activity_type`;

  // ── users ─────────────────────────────────────────────────────────────────
  const userRows = Array.from({ length: userCount }, (_, i) => ({
    firebase_uid: `seed-uid-${i}`,
    display_name: `${rand(GIVEN)} ${rand(FAMILY)}`,
    phone: `+6580${String(100000 + i).slice(-6)}`,
    email: `seed${i}@wibez.test`,
    dob: adultDob(),
    role: i === 0 ? ("admin" as const) : ("member" as const),
  }));
  const users = await sql`INSERT INTO users ${sql(userRows)} RETURNING id, role`;
  const admin = users.find((u) => u.role === "admin")!;
  const members = users.filter((u) => u.role !== "admin");
  console.log(`  users            ${users.length} (1 admin)`);

  await sql`INSERT INTO profiles ${sql(
    users.map((u) => ({
      user_id: u.id,
      bio: "Up for most things if the timing works.",
      neighbourhood: rand(NEIGHBOURHOODS),
      languages: ["en"],
      interests: sample(INTERESTS, 3),
      availability: { weeknights: true, weekends: true },
    })),
  )}`;

  // Reliability spread, so priority ranking has something to separate.
  await sql`INSERT INTO wibez_scores ${sql(
    users.map((u) => {
      const attended = randInt(0, 14);
      const noShow = randInt(0, 3);
      return {
        user_id: u.id,
        score: Math.max(0, Math.min(100, 60 + attended * 3 - noShow * 12)),
        attended_count: attended,
        no_show_count: noShow,
        conduct_flags: 0,
      };
    }),
  )}`;

  await sql`INSERT INTO verifications ${sql(
    users.map((u) => ({ user_id: u.id, kind: "phone" as const,
                        status: "verified" as const, verified_at: new Date() })),
  )}`;

  // ── groups ────────────────────────────────────────────────────────────────
  const groupCount = Math.max(3, Math.min(GROUP_NAMES.length, Math.floor(userCount / 4)));
  const groups = await sql`
    INSERT INTO groups ${sql(
      sample(GROUP_NAMES, groupCount).map((name) => ({
        name, kind: "invite" as const,
        created_by: rand(members).id,
        neighbourhood: rand(NEIGHBOURHOODS),
      })),
    )} RETURNING id, created_by`;

  const membership = new Map<string, string[]>();
  for (const g of groups) {
    const others = sample(members.filter((m) => m.id !== g.created_by), randInt(3, 7));
    const ids = [g.created_by, ...others.map((o) => o.id)];
    membership.set(g.id, ids);
    await sql`INSERT INTO group_members ${sql(
      ids.map((user_id, i) => ({
        group_id: g.id, user_id, role: i === 0 ? ("owner" as const) : ("member" as const),
      })),
    )}`;
    await sql`INSERT INTO threads ${sql({
      group_id: g.id, firestore_path: `groups/${g.id}/messages`,
    })}`;
    await sql`INSERT INTO group_invites ${sql({
      group_id: g.id, token: token(), created_by: g.created_by,
      expires_at: daysFromNow(14), max_uses: 20,
    })}`;
  }
  console.log(`  groups           ${groups.length} with invites and threads`);

  // ── requests, one per status, then a spread ───────────────────────────────
  const statuses = Object.keys(STATUS_STEPS);
  const requestCount = Math.max(statuses.length, groups.length * 3);
  let quoted = 0, booked = 0;

  for (let i = 0; i < requestCount; i++) {
    const target = statuses[i % statuses.length]!;
    const group = groups[i % groups.length]!;
    const memberIds = membership.get(group.id)!;
    const author = memberIds[0]!;
    const activity = rand(ACTIVITIES);
    const requested = randInt(4, 8);

    // `expired` needs a window in the past; everything else looks forward.
    const startsIn = target === "expired" ? -48 : randInt(48, 24 * 20);

    const [req] = await sql`
      INSERT INTO activity_requests ${sql({
        group_id: group.id,
        created_by: author,
        source: Math.random() < 0.6 ? "host" : "manual",
        activity_type: activity,
        title: `${activity} on ${startsIn > 0 ? "Saturday" : "last week"}`,
        description: "Someone floated it in the chat and it stuck.",
        // Passed as real values — postgres.js serialises them into jsonb.
        // JSON.stringify here would store a jsonb *string*, not an array.
        preferred_windows: [
          { start: hoursFromNow(startsIn), end: hoursFromNow(startsIn + 2), preference: 0 },
          { start: hoursFromNow(startsIn + 24), end: hoursFromNow(startsIn + 26), preference: 1 },
        ],
        headcount_requested: requested,
        headcount_confirmed: target === "draft" ? 0 : requested,
        budget_per_head_cents: randInt(8, 40) * 100,
        needs_booking: target !== "self_serve",
        venue_preference: rand(NEIGHBOURHOODS),
      })} RETURNING id`;
    const reqId = req!.id as string;

    await sql`INSERT INTO request_votes ${sql(
      memberIds.map((user_id, n) => ({
        request_id: reqId, user_id,
        vote: n < requested ? ("in" as const) : ("maybe" as const),
        window_prefs: [0],
      })),
    )}`;

    const steps = STATUS_STEPS[target]!;
    const scopes = PATHS[target]!;
    for (let s = 0; s < steps.length; s++) {
      const scope = scopes[s]!;
      const actor =
        scope === "member" ? author : scope === "admin" ? admin.id : null;
      await sql`SELECT transition_request(
        ${reqId}::uuid, ${steps[s]!}::request_status, ${actor}::uuid, ${REASONS[steps[s]!] ?? null})`;
    }

    // Quotes exist from `quoted` onward; a booking and receipt once booked.
    if (["quoted", "accepted", "booked"].includes(target)) {
      const perHead = randInt(10, 30) * 100;
      const venueTotal = perHead * requested;
      const fee = 200 * requested;
      const [q] = await sql`
        INSERT INTO quotes ${sql({
          request_id: reqId, admin_id: admin.id,
          line_items: [
            { label: `${activity} — 2 hours`, qty: 1, unit_cents: venueTotal },
            { label: "WIBEZ booking fee", qty: requested, unit_cents: 200 },
          ],
          venue_total_cents: venueTotal,
          platform_fee_cents: fee,
          total_cents: venueTotal + fee,
          per_head_cents: Math.round((venueTotal + fee) / requested),
          chosen_window: { start: hoursFromNow(startsIn), end: hoursFromNow(startsIn + 2) },
          expires_at: daysFromNow(2),
          status: target === "quoted" ? "sent" : "accepted",
        })} RETURNING id`;
      quoted++;

      if (target === "booked") {
        const venue = venues.find((v) => v.activity_type === activity) ?? venues[0]!;
        await sql`INSERT INTO bookings ${sql({
          request_id: reqId, quote_id: q!.id, venue_id: venue.id,
          vendor: "Seeded Vendor", external_ref: `SEED-${token().toUpperCase()}`,
          booked_by: admin.id, booked_at: new Date(), status: "confirmed" as const,
        })}`;
        booked++;
      }
    }
  }
  console.log(`  requests         ${requestCount} across all ${statuses.length} statuses`);
  console.log(`  quotes           ${quoted} (${booked} booked)`);

  // ── attendance on booked requests, feeding the meters ─────────────────────
  const bookedReqs = await sql`
    SELECT id, group_id FROM activity_requests WHERE status = 'booked'`;
  for (const r of bookedReqs) {
    const ids = membership.get(r.group_id as string) ?? [];
    if (ids.length === 0) continue;
    await sql`INSERT INTO attendance ${sql(
      ids.map((user_id) => ({
        user_id, request_id: r.id,
        outcome: Math.random() < 0.85 ? ("attended" as const) : ("no_show" as const),
        method: "admin" as const,
      })),
    )} ON CONFLICT DO NOTHING`;
  }

  // ── feed ──────────────────────────────────────────────────────────────────
  const posts = await sql`
    INSERT INTO posts ${sql(
      Array.from({ length: Math.max(6, groups.length * 2) }, (_, i) => {
        const g = groups[i % groups.length]!;
        const recap = i % 3 !== 0;
        return {
          author_id: rand(membership.get(g.id)!),
          group_id: g.id,
          kind: recap ? ("recap" as const) : ("open_event" as const),
          caption: recap
            ? "Good turnout, same time next week."
            : "Two spots left, come along if you are free.",
          activity_type: rand(ACTIVITIES),
          event_at: recap ? null : daysFromNow(randInt(2, 12)),
          capacity: recap ? null : randInt(6, 12),
          visibility: "public" as const,
        };
      }),
    )} RETURNING id, kind`;

  await sql`INSERT INTO post_likes ${sql(
    posts.flatMap((p) =>
      sample(members, randInt(1, 6)).map((m) => ({ post_id: p.id, user_id: m.id })),
    ),
  )} ON CONFLICT DO NOTHING`;

  const openEvents = posts.filter((p) => p.kind === "open_event");
  if (openEvents.length > 0) {
    await sql`INSERT INTO event_interests ${sql(
      openEvents.flatMap((p) =>
        sample(members, randInt(1, 4)).map((m) => ({
          post_id: p.id, user_id: m.id, status: "interested" as const,
        })),
      ),
    )} ON CONFLICT DO NOTHING`;
  }
  console.log(`  posts            ${posts.length} (${openEvents.length} open events)`);

  // ── one open report, so /admin/reports and the `held` rule have a subject ──
  await sql`INSERT INTO reports ${sql({
    reporter_id: members[0]!.id,
    reported_user_id: members[1]!.id,
    group_id: groups[0]!.id,
    reason: "conduct",
    detail: "Seeded report so the triage queue and the held hard-rule are exercisable.",
    status: "open" as const,
  })}`;

  // Real scores, computed the same way the API computes them.
  const scored = await recomputeAllRequests(sql);
  console.log(`  priority         ${scored} requests scored`);

  const counts = await sql`
    SELECT status::text AS status, count(*)::int AS n
    FROM activity_requests GROUP BY status ORDER BY status`;
  console.log("\n  queue by status:");
  for (const c of counts) console.log(`    ${String(c.status).padEnd(14)} ${c.n}`);

  console.log("\nSeed complete.");
  await sql.end();
}

main().catch(async (err) => {
  console.error(err);
  await sql.end();
  process.exit(1);
});
