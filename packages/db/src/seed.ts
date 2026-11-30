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
 *
 * Reproducible: every random choice comes from a generator seeded by
 * `--seed=N` (default 1), so two runs with the same arguments produce the same
 * names, groups, memberships and edge cases. Only timestamps move, because
 * they are relative to now — a plan has to be in the future to be plannable.
 */

import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { requireRootEnv } from "@wibez/core/node";
import { recomputeAllRequests } from "./priority-store";
import { recomputeAllWibez } from "./wibez-store";

requireRootEnv("DATABASE_URL");

const DATABASE_URL = process.env.DATABASE_URL;
if (!DATABASE_URL) {
  console.error("DATABASE_URL is not set.");
  process.exit(1);
}

const arg = (name: string, fallback: number) =>
  Number(process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1] ?? fallback);
const userCount = arg("users", 50);
const seedValue = arg("seed", 1);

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

/** mulberry32: small, fast, and the same sequence for the same seed everywhere. */
function seeded(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}
const random = seeded(seedValue);

const rand = <T>(a: readonly T[]): T => a[Math.floor(random() * a.length)]!;
const randInt = (lo: number, hi: number) => lo + Math.floor(random() * (hi - lo + 1));
/** Fisher–Yates, so the sample does not depend on the engine's sort. */
const sample = <T>(a: readonly T[], n: number): T[] => {
  const copy = [...a];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  }
  return copy.slice(0, n);
};
const hoursFromNow = (h: number) => new Date(Date.now() + h * 3_600_000);
const daysFromNow = (d: number) => hoursFromNow(d * 24);

type SeedPlan = {
  id: string; organiser: string; admin: string; activity: string; venue: string;
  headcount: number; window: { start: Date; end: Date };
};

/**
 * What a plan needs before Postgres lets it move to `quoted` (migration 0041,
 * P0041): confirmed details and an admin-approved quote request whose snapshot
 * matches the plan, with the quote it produced. Returns that quote's id.
 */
async function approvedQuote(plan: SeedPlan, quote: {
  line_items: { label: string; qty: number; unit_cents: number }[];
  venue_total_cents: number; platform_fee_cents: number; total_cents: number; per_head_cents: number;
}): Promise<string> {
  await sql`UPDATE activity_requests SET decided_at = NOW(), decided_by = ${plan.organiser}, selected_window_index = 0
    WHERE id = ${plan.id}`;
  const window = { start: plan.window.start.toISOString(), end: plan.window.end.toISOString() };
  const [qr] = await sql`
    INSERT INTO quote_requests ${sql({
      request_id: plan.id, requested_by: plan.organiser, idempotency_key: randomUUID(),
      revision_number: 0, status: "approved",
      snapshot: { venue_name: plan.venue, activity_type: plan.activity, chosen_window: window, headcount: plan.headcount, source_url: null },
    })} RETURNING id`;
  const [q] = await sql`
    INSERT INTO quotes ${sql({
      request_id: plan.id, admin_id: plan.admin, quote_request_id: qr!.id, ...quote,
      chosen_window: window, expires_at: daysFromNow(2), status: "sent",
    })} RETURNING id`;
  await sql`UPDATE quote_requests SET quote_id = ${q!.id} WHERE id = ${qr!.id}`;
  return q!.id as string;
}

/** Booking needs the accepted quote paid in full (P0042): one captured PayNow transfer. */
async function paidInFull(plan: SeedPlan, quoteId: string) {
  const [q] = await sql`UPDATE quotes SET status = 'accepted' WHERE id = ${quoteId} RETURNING total_cents`;
  await sql`INSERT INTO payments ${sql({
    user_id: plan.organiser, request_id: plan.id, kind: "activity", rail: "paynow",
    amount_cents: q!.total_cents as number, status: "captured", confirmed_by: plan.admin,
  })}`;
}

const token = () => random().toString(36).slice(2, 12);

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
  console.log(`Seeding ${userCount} users (seed ${seedValue}) into ${DATABASE_URL!.replace(/:[^:@]*@/, ":***@")}`);

  // Wipe in dependency order. Never touches the migration journal.
  // Named explicitly even where CASCADE would reach them, so a reader can see
  // what a seed wipes. Sign-in state goes too: the users it belonged to do.
  await sql`
    TRUNCATE
      plan_evidence, host_runs, host_actions, attendance, wibez_scores, reports, blocks,
      settlements, expense_shares, expenses, payout_proxies,
      dev_message_reactions, dev_typing, dev_messages, thread_reads, request_nudges,
      request_vote_history, plan_revisions,
      sessions, auth_codes, auth_ticket_uses, login_attempts,
      user_follows, user_connections, user_stories, social_images,
      match_results, match_runs, match_pool,
      event_interests, post_comments, post_likes, post_media, posts,
      refunds, cancellation_charges, deposit_settlements, plan_change_proposals,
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
    // No date of birth: the invite beta does not collect one (CLAUDE.md rule 10).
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
        // Explicit since 0029 made new groups default to off: the seed below
        // writes host-sourced plans and host actions for these groups.
        host_enabled: true,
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
    const venue = rand(NEIGHBOURHOODS);

    // `expired` needs a window in the past; everything else looks forward.
    const startsIn = target === "expired" ? -48 : randInt(48, 24 * 20);
    // One instant each: the quote snapshot must equal the plan's time to the millisecond.
    const firstStart = hoursFromNow(startsIn), firstEnd = hoursFromNow(startsIn + 2);

    const [req] = await sql`
      INSERT INTO activity_requests ${sql({
        group_id: group.id,
        created_by: author,
        source: random() < 0.6 ? "host" : "manual",
        activity_type: activity,
        title: `${activity} on ${startsIn > 0 ? "Saturday" : "last week"}`,
        description: "Someone floated it in the chat and it stuck.",
        // Passed as real values — postgres.js serialises them into jsonb.
        // JSON.stringify here would store a jsonb *string*, not an array.
        preferred_windows: [
          { start: firstStart, end: firstEnd, preference: 0 },
          { start: hoursFromNow(startsIn + 24), end: hoursFromNow(startsIn + 26), preference: 1 },
        ],
        headcount_requested: requested,
        headcount_confirmed: target === "draft" ? 0 : requested,
        budget_per_head_cents: randInt(8, 40) * 100,
        needs_booking: target !== "self_serve",
        venue_preference: venue,
      })} RETURNING id`;
    const reqId = req!.id as string;

    await sql`INSERT INTO request_votes ${sql(
      memberIds.map((user_id, n) => ({
        request_id: reqId, user_id,
        vote: n < requested ? ("in" as const) : ("maybe" as const),
        window_prefs: [0],
      })),
    )}`;

    const plan: SeedPlan = {
      id: reqId, organiser: author, admin: admin.id, activity, venue,
      headcount: requested, window: { start: firstStart, end: firstEnd },
    };
    let quoteId: string | null = null;
    const steps = STATUS_STEPS[target]!;
    const scopes = PATHS[target]!;
    for (let s = 0; s < steps.length; s++) {
      const scope = scopes[s]!;
      const actor =
        scope === "member" ? author : scope === "admin" ? admin.id : null;
      // Quotes exist from `quoted` onward, made the way the admin makes them.
      if (steps[s] === "quoted") {
        const perHead = randInt(10, 30) * 100;
        const venueTotal = perHead * requested;
        const fee = 200 * requested;
        quoteId = await approvedQuote(plan, {
          // Venue cost only. The platform fee is its own column and its own
          // line on the receipt — folding it in here is exactly the hidden
          // margin PRODUCT §7 forbids.
          line_items: [{ label: `${activity} — 2 hours`, qty: 1, unit_cents: venueTotal }],
          venue_total_cents: venueTotal,
          platform_fee_cents: fee,
          total_cents: venueTotal + fee,
          per_head_cents: Math.round((venueTotal + fee) / requested),
        });
      }
      if (steps[s] === "booked") await paidInFull(plan, quoteId!);
      await sql`SELECT transition_request(
        ${reqId}::uuid, ${steps[s]!}::request_status, ${actor}::uuid, ${REASONS[steps[s]!] ?? null})`;
    }
    if (target === "accepted") await sql`UPDATE quotes SET status = 'accepted' WHERE id = ${quoteId}`;

    // A booking and receipt once booked.
    if (quoteId) {
      const q = { id: quoteId };
      quoted++;

      if (target === "booked") {
        const venue = venues.find((v) => v.activity_type === activity) ?? venues[0]!;
        await sql`INSERT INTO bookings ${sql({
          request_id: reqId, quote_id: q.id, venue_id: venue.id,
          vendor: "Seeded Vendor", external_ref: `SEED-${token().toUpperCase()}`,
          booked_by: admin.id, booked_at: new Date(), status: "confirmed" as const,
        })}`;
        booked++;
      }
    }
  }
  console.log(`  requests         ${requestCount} across all ${statuses.length} statuses`);
  console.log(`  quotes           ${quoted} (${booked} booked)`);

  // ── past activities, so the meters have a real history behind them ────────
  // Every group gets a few completed activities. Without these the Wibez meter
  // would be a number with nothing under it, and the priority formula's
  // reliability term would be flat across every group.
  let pastCount = 0;
  for (const group of groups) {
    const memberIds = membership.get(group.id)!;
    for (let k = 0; k < randInt(2, 6); k++) {
      const daysAgo = randInt(7, 120);
      const activity = rand(ACTIVITIES);
      const pastVenue = rand(NEIGHBOURHOODS);
      const pastStart = hoursFromNow(-daysAgo * 24), pastEnd = hoursFromNow(-daysAgo * 24 + 2);
      const [past] = await sql`
        INSERT INTO activity_requests ${sql({
          group_id: group.id,
          created_by: memberIds[0]!,
          source: "host",
          activity_type: activity,
          title: `${activity}, ${daysAgo} days ago`,
          preferred_windows: [{
            start: pastStart,
            end: pastEnd,
            preference: 0,
          }],
          headcount_requested: memberIds.length,
          headcount_confirmed: memberIds.length,
          budget_per_head_cents: randInt(8, 40) * 100,
          venue_preference: pastVenue,
        })} RETURNING id`;
      const pastPlan: SeedPlan = {
        id: past!.id as string, organiser: memberIds[0]!, admin: admin.id, activity, venue: pastVenue,
        headcount: memberIds.length,
        window: { start: pastStart, end: pastEnd },
      };
      let pastQuote = "";

      // Walked through the real machine, like every other seeded request.
      for (const [status, actor] of [
        ["queued", memberIds[0]!], ["under_review", admin.id], ["quoted", admin.id],
        ["accepted", memberIds[0]!], ["booked", admin.id],
      ] as [string, string][]) {
        if (status === "quoted") {
          const venueTotal = randInt(10, 30) * 100 * memberIds.length;
          const fee = 200 * memberIds.length;
          pastQuote = await approvedQuote(pastPlan, {
            line_items: [{ label: `${activity} — 2 hours`, qty: 1, unit_cents: venueTotal }],
            venue_total_cents: venueTotal, platform_fee_cents: fee, total_cents: venueTotal + fee,
            per_head_cents: Math.round((venueTotal + fee) / memberIds.length),
          });
        }
        if (status === "booked") await paidInFull(pastPlan, pastQuote);
        await sql`SELECT transition_request(
          ${past!.id}::uuid, ${status}::request_status, ${actor}::uuid, NULL)`;
      }

      // A believable spread: most people show up, a few do not.
      await sql`INSERT INTO attendance ${sql(
        memberIds.map((user_id) => {
          const roll = random();
          return {
            user_id, request_id: past!.id,
            outcome: roll < 0.82 ? ("attended" as const)
                   : roll < 0.93 ? ("excused" as const)
                   : ("no_show" as const),
            method: "admin" as const,
            // Recorded when the activity happened, not when the seed ran.
            recorded_at: hoursFromNow(-daysAgo * 24 + 3),
          };
        }),
      )} ON CONFLICT DO NOTHING`;
      pastCount++;
    }
  }
  console.log(`  past activities  ${pastCount} booked, with attendance`);

  // ── feed ──────────────────────────────────────────────────────────────────
  const posts = await sql`
    INSERT INTO posts ${sql(
      Array.from({ length: Math.max(6, groups.length * 2) }, (_, i) => {
        const g = groups[i % groups.length]!;
        const recap = i % 3 !== 0;
        const activity = rand(ACTIVITIES);
        return {
          author_id: rand(membership.get(g.id)!),
          group_id: g.id,
          kind: recap ? ("recap" as const) : ("open_event" as const),
          // No numbers in the caption — the card already shows the real count,
          // and two figures that can disagree is exactly the bug the receipt
          // gate exists to catch.
          caption: recap
            ? rand([
                "Good turnout, same time next week.",
                "Worth it. Booking the same slot again.",
                "Everyone showed up for once.",
                "Better than expected, honestly.",
              ])
            : rand([
                `Doing ${activity}, come along if you are free.`,
                `Got a few places open for ${activity}.`,
                `${activity} — all welcome, no experience needed.`,
              ]),
          activity_type: activity,
          event_at: recap ? null : daysFromNow(randInt(2, 12)),
          capacity: recap ? null : randInt(6, 12),
          visibility: "public" as const,
          // Spread across the last three weeks so the feed reads like a feed.
          created_at: hoursFromNow(-randInt(1, 24 * 21)),
        };
      }),
    )} RETURNING id, kind`;

  await sql`INSERT INTO post_likes ${sql(
    posts.flatMap((p) =>
      sample(members, randInt(1, 6)).map((m) => ({ post_id: p.id, user_id: m.id })),
    ),
  )} ON CONFLICT DO NOTHING`;

  /**
   * Comments, because a feed with likes and no replies reads as a graveyard —
   * and the post detail screen had nothing at all to show. Recaps get a reaction
   * to something that happened; open events get the question people actually
   * ask, which is whether there is still room.
   */
  const RECAP_REPLIES = [
    "Was good, count me in next time.",
    "Same slot next week?",
    "Gutted I missed this one.",
    "Best one so far.",
    "Who is organising the next?",
  ];
  const EVENT_REPLIES = [
    "Is there still space?",
    "What time does it finish?",
    "First time — is that alright?",
    "Can I bring a friend?",
    "Just joined, see you there.",
  ];

  const comments = posts.flatMap((p) =>
    sample(members, randInt(0, 3)).map((m) => ({
      post_id: p.id,
      user_id: m.id,
      body: rand(p.kind === "recap" ? RECAP_REPLIES : EVENT_REPLIES),
      created_at: hoursFromNow(-randInt(1, 24 * 14)),
    })),
  );
  if (comments.length > 0) {
    await sql`INSERT INTO post_comments ${sql(comments)}`;
  }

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
  console.log(`  posts            ${posts.length} (${openEvents.length} open events, ${comments.length} comments)`);

  // ── one open report, so /admin/reports and the `held` rule have a subject ──
  await sql`INSERT INTO reports ${sql({
    reporter_id: members[0]!.id,
    reported_user_id: members[1]!.id,
    group_id: groups[0]!.id,
    reason: "conduct",
    detail: "Seeded report so the triage queue and the held hard-rule are exercisable.",
    status: "open" as const,
  })}`;

  // ── edge cases, so every state a screen has to handle has a subject ───────
  // Drawn from the first three groups in order, so they are the same on every
  // run with the same seed. CI seeds ten users, which still gives three groups
  // of at least four.
  const [g0, g1, g2] = groups as unknown as { id: string }[];
  const m0 = membership.get(g0!.id)!;
  const m1 = membership.get(g1!.id)!;
  const inHours = (h: number) => [{ start: hoursFromNow(h), end: hoursFromNow(h + 2), preference: 0 }];

  // Two overlapping plans in one chat (MULTIPLE-PLANS cases 1–3 and 8): their
  // own organisers, opposite answers from the same person, and a material edit
  // on A that superseded A's votes without touching B's.
  const plan = async (creator: string, activity_type: string, title: string, hours: number) => {
    const [row] = await sql`
      INSERT INTO activity_requests ${sql({
        group_id: g0!.id, created_by: creator, activity_type, title,
        preferred_windows: inHours(hours), headcount_requested: 4, budget_per_head_cents: 1200,
      })} RETURNING id`;
    await sql`SELECT transition_request(${row!.id}::uuid, 'voting'::request_status, ${creator}::uuid)`;
    return row!.id as string;
  };
  const planA = await plan(m0[0]!, "badminton", "Overlap A: badminton on Saturday", 24 * 5);
  const planB = await plan(m0[1]!, "dining", "Overlap B: dinner on Friday", 24 * 4);
  const vote = (request_id: string, user_id: string, v: "in" | "out" | "maybe") =>
    sql`INSERT INTO request_votes ${sql({ request_id, user_id, vote: v, window_prefs: [0] })}`;
  await vote(planA, m0[1]!, "in");
  await vote(planA, m0[2]!, "in");
  await vote(planB, m0[2]!, "out");
  await vote(planB, m0[0]!, "maybe");
  await sql`UPDATE activity_requests SET budget_per_head_cents = 1500 WHERE id = ${planA}`;
  await vote(planA, m0[2]!, "in");
  await sql`UPDATE activity_requests SET organiser_id = ${m0[2]!} WHERE id = ${planB}`;
  await sql`
    UPDATE activity_requests r SET headcount_confirmed = (
      SELECT count(*)::int FROM request_votes v WHERE v.request_id = r.id AND v.vote = 'in')
    WHERE r.id IN (${planA}, ${planB})`;

  // Chat in every group, one message deleted the way the API deletes it.
  for (const g of groups as unknown as { id: string }[]) {
    const ids = membership.get(g.id)!;
    const [thread] = await sql`SELECT id FROM threads WHERE group_id = ${g.id}`;
    await sql`INSERT INTO dev_messages ${sql([
      { thread_id: thread!.id, author_id: ids[0]!, body: "Who is free this weekend?",
        created_at: hoursFromNow(-30) },
      { thread_id: thread!.id, author_id: ids[1]!, body: "Saturday works for me.",
        created_at: hoursFromNow(-29) },
      { thread_id: thread!.id, author_id: ids[2]!, body: "Same, after lunch.",
        created_at: hoursFromNow(-28) },
    ])}`;
  }
  const [thread0] = await sql`SELECT id FROM threads WHERE group_id = ${g0!.id}`;
  await sql`INSERT INTO dev_messages ${sql({
    thread_id: thread0!.id, author_id: m0[1]!, body: "", deleted_at: hoursFromNow(-26),
    created_at: hoursFromNow(-27),
  })}`;

  // Money: one shared expense, one settlement claimed and one confirmed, so the
  // balance screen shows pending separately from settled.
  await sql.begin(async (tx) => {
    const [expense] = await tx`
      INSERT INTO expenses ${tx({
        group_id: g0!.id, paid_by: m0[0]!, created_by: m0[0]!, description: "Court booking",
        total_cents: 3000, split_mode: "equal",
      })} RETURNING id`;
    await tx`INSERT INTO expense_shares ${tx(
      [m0[0]!, m0[1]!, m0[2]!].map((user_id) => ({ expense_id: expense!.id, user_id, amount_cents: 1000 })),
    )}`;
  });
  // Multi-row inserts take their columns from the first row, so every row
  // names every column.
  await sql`INSERT INTO settlements ${sql([
    { group_id: g0!.id, from_user_id: m0[1]!, to_user_id: m0[0]!, amount_cents: 1000,
      status: "claimed", reference: "SEED-CLAIMED", confirmed_at: null },
    { group_id: g0!.id, from_user_id: m0[2]!, to_user_id: m0[0]!, amount_cents: 1000,
      status: "confirmed", reference: "SEED-CONFIRMED", confirmed_at: hoursFromNow(-2) },
  ])}`;

  // Membership: one person removed by the owner and one who left (ADR06), and
  // an invite in each dead state the join page explains.
  const removedId = m1[m1.length - 1]!;
  const leftId = m1[m1.length - 2]!;
  await sql`UPDATE group_members SET left_at = NOW(), removed_at = NOW(), removed_by = ${m1[0]!}
            WHERE group_id = ${g1!.id} AND user_id = ${removedId}`;
  await sql`UPDATE group_members SET left_at = NOW()
            WHERE group_id = ${g1!.id} AND user_id = ${leftId}`;
  await sql`INSERT INTO group_invites ${sql([
    { group_id: g1!.id, token: `seed-revoked-${seedValue}`, created_by: m1[0]!,
      expires_at: daysFromNow(14), revoked_at: hoursFromNow(-1), max_uses: 20, use_count: 0 },
    { group_id: g1!.id, token: `seed-expired-${seedValue}`, created_by: m1[0]!,
      expires_at: hoursFromNow(-1), revoked_at: null, max_uses: 20, use_count: 0 },
    { group_id: g1!.id, token: `seed-full-${seedValue}`, created_by: m1[0]!,
      expires_at: daysFromNow(14), revoked_at: null, max_uses: 2, use_count: 2 },
  ])}`;

  // A blocked pair, and an archived group whose history is still readable.
  await sql`INSERT INTO blocks ${sql({ blocker_id: members[2]!.id, blocked_id: members[3]!.id })}
            ON CONFLICT DO NOTHING`;
  await sql`UPDATE groups SET archived_at = NOW() - interval '3 days' WHERE id = ${g2!.id}`;
  console.log("  edge cases       2 overlapping plans, removed + left members, 3 dead invites,");
  console.log("                   chat with a deletion, pending + confirmed settlement, archived group");

  // Real scores, computed exactly the way the API computes them.
  const metered = await recomputeAllWibez(sql);
  console.log(`  wibez meters     ${metered} computed from attendance`);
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
