# Planning engine and attribution gate

Source cross-check: 30 November 2026. The pure TypeScript engine in
`packages/core/src/planning/` is integrated into suggestion ranking. Its
parameters remain designer-set and uncalibrated on real WIBEZ groups. Source
integration is not a live-provider or hosted-journey verification.

## Current application integration

[The ranking route](../apps/api/src/routes/booking-reviews.ts) serves
`GET /suggestion-sets/:id/ranking`. [The API adapter](../apps/api/src/services/suggestion-ranking.ts)
checks set visibility, reads current members and their per-group private limits
(or first-run profile when no group override exists), current options and
reactions, and optional Google Routes travel minutes. Missing/failed travel is
marked unchecked, not guessed. Only the public ranking leaves the service;
member traces are not returned to the group or a model.

[The pure suggestion adapter](../packages/core/src/planning/from-suggestions.ts)
uses `PLANNING_PARAMS_V2`, maps up/down reactions to in/out votes, and aliases
option ids by stored position so exact ties follow the original option order.
It uses the first plan window for timing, available source text for dietary/tax
checks and a source-listed price (minimum first, then maximum). This ranking
adapter is distinct from the individual fit panel's conservative price-range
check. Unknown prices carry `priceKnown: false`, not a claim of free admission;
unknown hours are also explicit. Known non-meal activity types bypass the meal
halal gate. These heuristics are not certification of dietary suitability or
live venue availability.

The app adapter currently sets debt and consecutive exclusions to zero: it
does not persist fairness history. Its attribution call uses the default
`ATTRIBUTION_PARAMS` v2 and a fresh `EMPTY_LEDGER` on every ranking. Defaults
allow up to **3× increased odds per released protected fact**, under the
assumptions detailed below; they do not impose a 2× bound, bound decreases in
belief, or provide a cumulative guarantee across repeated calls. The generated
ledger is not stored. Comfort-budget inputs, uncalibrated priors, side
information and collusion further limit the mathematical guarantee.

The public result contains a permitted order/top/mode/release view and always
`top_attend_count: null`. If the gate releases nothing or fails, options retain
their original order without a selected top. [The suggestion card](../apps/mobile/src/components/suggestion-card.tsx)
consumes the ranking; its best-fit badge is conditional, not a guaranteed demo
outcome. The exact library guarantee and historical experiments below must not
be read as an unconditional privacy guarantee for all product data or behavior.

The following solver discussion begins with the original version-1 formulas;
version-2 additions and attribution experiments are retained with their stated
parameters. Check [params.ts](../packages/core/src/planning/params.ts) and the
adapter for current defaults rather than copying a historical experiment's
thresholds into product copy.

## What it does

`decidePlan(input, params?)` takes the members of one planning round (private
constraints, debt, consecutive exclusions), the candidate options, explicit
votes and door-to-door travel minutes, and returns a mode (`include`,
`majority` or `insufficient_options`), the chosen option, a shortlist of up to
three and the compromise cost. It has no clock, randomness, I/O or database
access. Members and options are sorted by id before any arithmetic, so input
order never changes a result, not even a float in the trace. Money is integer
cents and minutes are integers; bad input throws a `PlanningInputError` with a
code instead of being guessed at.

### Cells

For member i and option o:

    cell_i(o) = G_i(o) · Π_k max(s_k, ε)^(w_k)          ε = 0.05

`G` is 1 only if three hard gates pass: halal (a halal-required member needs a
halal-ok option), availability (caller-supplied; a missing entry means
available) and budget limit (price ≤ limit; a null limit is no gate). The
soft factors are:

- budget: 1 at or below comfort C, then `1 − 0.7·((p−C)/(L−C))²`, reaching
  0.3 exactly at the limit L. If only a limit is given, comfort is the limit.
  If only comfort is given, the curve uses an implied limit of 2C and stays at
  the floor beyond it, with no gate. If neither is given, the factor is 1. If
  C = L, it steps from 1 to the floor.
- travel: `min(1, (1+e^(−T/k)) / (1+e^((t−T)/k)))`, with T the member's
  comfortable minutes and k = 7. At T = 30 that gives 0.82, 0.51, 0.20 and
  0.06 at 20, 30, 40 and 50 minutes.
- time of week: 0.6 when the option ends late on a weekday and the member is
  not ok with that, else 1.
- workload: caller-supplied in [0, 1], default 1.

The weights are 0.25 each. A member's "matters most" factor is doubled before
renormalising, which gives 0.4 / 0.2 / 0.2 / 0.2. A floored factor at weight
0.25 contributes 0.05^0.25 ≈ 0.47: it roughly halves the cell but does not
veto it.

### Option scores

    A(o)   = { i : cell_i(o) ≥ θ }                        θ = 0.35
    Fun(o) = (Σ_{i∈A(o), i voted} vote_i + c·μ) / (voters + c)
             in = 1, maybe = 0.5, out = 0; μ = 0.5, c = 1
    Fit(o) = Σ_{i∈N} w_i·e_i / Σ_{i∈N} w_i
             w_i = 1 + debt_i;  e_i = cell_i(o) if i ∈ A(o), else 0
    W(o)   = Fun(o)^α · Fit(o)^(1−α)                      α = 0.5

### Decision

- `o_inc` is the highest W among options with A(o) = N. `o_maj` is the highest
  W among options with |A(o)| > n/2. Ties go to the smaller option id.
- If there is no `o_maj`, the mode is `insufficient_options`. The shortlist is
  empty and the trace still ranks every option.
- If there is no `o_inc`, the mode is `majority` with `o_maj`.
- Otherwise `CC = max(0, (W(o_maj) − W(o_inc)) / W(o_maj))`. Below the lower
  threshold the mode is `include`. Above the upper threshold it is `majority`.
  In between it is `include` if any member outside A(o_maj) has debt ≥ 0.5 or
  at least 2 consecutive exclusions, and `majority` otherwise.
- The thresholds (lower / upper) scale with group size: n = 2–3 0.20/0.30,
  4 0.25/0.40, 5 0.30/0.50, 6–7 0.35/0.55, ≥ 8 0.40/0.60. In a pair the
  thresholds never matter: a majority is both people, so `o_maj` is inclusive
  and CC is 0.
- The dry-spell guard runs only when the decision would be `majority`. Members
  with at least 3 consecutive exclusions who are outside the chosen option are
  protected. The guard takes the best majority-viable option that every
  protected member can attend. It switches to that option only if
  `(W(o_maj) − W(candidate)) / W(o_maj) < upper`. If no single option covers
  all protected members, the guard does nothing. It is a no-op for anyone
  already in the chosen option.
- The shortlist holds the chosen option first, then other majority-viable
  options by W descending, ties by id, up to three.

Every decision carries a `trace`: per-cell gate results and factor values,
A(o), Fun, Fit and W per option, `o_inc`, `o_maj`, CC, the band, the thresholds,
the dry-spell record and the params version. With it, a decision can be
replayed and explained. The trace is private solver output because it reveals
members' constraints. It must never reach group members or the group-facing
model.

## Differences from the brainstorm, and why

1. **Compromise cost now sees the excluded member.** The brainstorm scored
   both options only over A(o_maj), so an excluded member's fairness debt could
   never affect CC. Here Fit runs over all members, so leaving out a member
   with debt d costs the option in proportion to 1 + d.
2. **Below-θ cells and gated votes no longer count.** The brainstorm's Fit
   credited cells below θ, and its Fun counted votes from members gated out
   of the option. Here a member outside A(o) contributes 0 to Fit and no vote
   to Fun.
3. **There is an explicit no-viable-option outcome.** `max()` over an empty
   majority set used to crash. Now that case returns `insufficient_options`.
4. **Interest comes only from explicit votes.** The brainstorm classified
   chat messages into interest scores. Product rule: ordinary chat makes zero
   model calls. Fun uses only `in | maybe | out` votes (the `request_votes`
   enum). Silence is missing data that the prior absorbs, never a vote.
5. **All money is integer cents.** The brainstorm used float SGD.

Because of 1, 2 and 4, the worked example in the tests (adapted from the
brainstorm's five friends) gives different numbers from the brainstorm's
table: O2 is chosen with CC ≈ 3.7% against O3, not 20%.

## Invariants the tests prove

Over 600 to 12,000 seeded random rounds each (2–8 members, 1–5 options):

- (a) a member who fails a hard gate is never in A(o);
- (b) an `include` decision's option is attendable by everyone;
- (c) the same input gives a deep-equal output;
- (d, e) permuting members or options does not change the mode, chosen option,
  shortlist or CC;
- (f) moving an attendable member's vote from out to maybe, or from maybe to
  in, never lowers W(o);
- (g) raising a price above a member's limit removes them from A(o);
- (h) every cell, factor, Fun, Fit and W is finite and in [0, 1], and CC is in
  [0, 1] or null;
- (i) raising the debt of a member excluded by `o_maj` in an `include` round
  never leaves that member out. Either the round stays `include`, or the
  member is in the new chosen option, or the dry-spell guard moved the plan to
  cover a member with a longer exclusion streak. With `o_maj` unchanged, the
  round stays `include` and CC does not rise.

The first version of (i) said that raising an excluded member's debt never
turns `include` into `majority`. That is false. The extra weight can make an
option the debtor can attend the new `o_maj`, and that option may leave out
someone else with no debt. A worked counterexample is pinned in
`planning.test.ts`. The property was corrected rather than the definition,
because protecting the debtor is what debt is for.

## Attribution gate

Status: a pure TypeScript library in `packages/core/src/planning/attribution/`
with unit and property tests, called by the suggestion-ranking adapter described
above. Its parameters live in the frozen,
versioned `ATTRIBUTION_PARAMS` (version 2; version 1 is kept as
`ATTRIBUTION_PARAMS_V1`). They are kept apart from `PLANNING_PARAMS` because
they do not change what the solver decides, so the solver's `paramsVersion`
and stored traces are unaffected. Every number in this section is an
uncalibrated, designer-set default. The sections below describe the gate in
the order it was built; version 1 behaviour is described where it differs.

### What is guaranteed, in plain words

**Proven, per release, under the version-2 defaults.** When the gate shows
the group something (a plan, a shortlist, or nothing at all), no single
member can use it to more than triple their odds that another member has any
one protected constraint: requires halal, or cannot afford a particular
price on the table. This covers what was shown *and* the fact that the gate
chose to show that much and no more. It holds because the gate decides what
to show by a rule that only uses information every member already has, and
it checks the rule against every record a member could hold, not just the
real ones. The argument is in "Public view selection" and a test re-runs the
gate in every possible world to confirm it. It assumes: the priors the
caller supplies are what members really believe, and members' constraints
are independent of each other; each member acts alone; members know nothing
beyond the threat model; nobody in the group has a budget "comfort" level
set (with one, a small channel through where a ceiling sits within a price
band is not covered); and the leak ledger passed in was built from version-2
releases only. Learning that someone does *not* have a constraint is not
limited at all: the product owner accepted that.

**Not proven.** Across several rounds, the running ledger caps how much any
one release and the running total can move any one fact, but it is a rate
limiter, not a bound: combining releases can reveal more than the sum. Two
or more members comparing notes are not covered. Soft preferences (travel,
comfort budget, late weekdays, workload, availability, what matters most)
are assumed known to everyone and are not protected. The priors (halal 15%,
30% chance a ceiling binds) and the thresholds are designer-set, not fitted
to WIBEZ groups, and the guarantee is only as good as the priors: if a member
has said "I'm broke this month", the caller must pass a sharper prior.
Saying "no option works" goes through the same check, and in every measured
round it failed (it could not be bounded in groups of up to six), so the
group sees "nothing to share yet" instead, with copy that must be true
whether or not a plan exists.

**Measured usefulness.** On two made-up generators (one harsh, one a milder
guess at a friend group), with groups of 3 to 6 and 3 to 4 options, the
version-2 gate shows a plan in about 15–22% of rounds where someone is
priced out or needs halal, and about 40% of rounds where nobody is. Trios
almost never get a plan when someone is constrained (4–5%). Larger groups
do better (22–29% at five or six members on the milder generator). An anchor option (a cheap halal-ok
choice) removes "no option works" entirely but tends to become the plan
itself. These numbers depend on the generators, which are assumptions.

**Current integration limit.** Suggestion ranking calls the solver and gate,
but passes `EMPTY_LEDGER` each time and does not persist the returned release
ledger. Do not describe repeated product rankings as cumulatively bounded.

The gate replaces the brainstorm's "release iff max_i R_i ≤ 0.5". That rule
thresholded absolute belief, so a member whose constraint was already openly
known (prior 0.9) blocked every release, including releases that revealed
nothing. It ignored that the attacker is a member who knows their own record.
It also held other constraint types at their true values, which the attacker
does not know, and it did no accounting across repeated releases.

### Threat model

The attacker is any single group member j. They know the algorithm and every
parameter, the candidate options and their public attributes (price, halal,
late finish), every member's explicit votes, their own private record, and
whatever is released. To be conservative they are also assumed to know every
member's debt, exclusion streak, travel minutes, travel comfort, budget
comfort, workload, availability and time-of-week preference.

What is protected: each other member's hard-gate facts. These are (a) whether
they require halal, and (b) their budget ceiling relative to the options on
the table, meaning which of the round's distinct prices are above it.

What is not protected:

- Soft preferences: travel comfort, budget comfort, late-weekday preference,
  workload, availability and "matters most". The model assumes the attacker
  already knows them.
- The exact ceiling within a tier. Within a tier the exact value only moves
  the soft budget factor (the curve between comfort and limit). The gate fixes
  it at one representative value per tier: the member's real ceiling in their
  real tier, so the real world is reproduced exactly, and otherwise the real
  ceiling clamped into the tier. Comfort is lowered to the ceiling when it
  would sit above it. How the decision depends on the exact ceiling through
  the soft curve is a channel this version does not measure.
- Under `viewSelection: "actual"` (version 1) only: the gate's own choice of
  view. See "What the guarantee does not cover". Under `"public"` (the
  version-2 default) the choice is covered.
- Under `liftDirection: "increase"` (the version-2 default): learning that a
  member does *not* have a constraint.
- Collusion between members. Each attacker is one member.

### Types, worlds and priors

Let q_1 > … > q_D be the round's distinct option prices. A member's protected
type is (halal required ∈ {no, yes}) × (budget tier t ∈ 0..D), where tier t
means priced out of exactly q_1..q_t. Tier D is impossible when some option
is free. A world gives every member other than the attacker a type. Its input
is the real `PlanRoundInput` with only those members' halal flag and ceiling
changed (`worldInput`). The solver, run on that input, gives the view the
group would see in that world.

The caller supplies a prior per member: P(halal) and a distribution over
tiers. Types are independent across members, and halal is independent of
tier. `budgetTierPrior(p, prices, decay)` builds a tier distribution from one
number, the probability that the ceiling binds on at least the most expensive
option. That mass is spread over the deeper tiers geometrically, each tier
getting `decay` (0.5) times the previous tier's mass. `defaultRoundPriors`
gives every member the same neutral prior: halal 0.15, which is roughly
Singapore's Muslim resident share and not a friend-group statistic, and
binding 0.3. These priors are designer-set and uncalibrated. If a member has
said something in chat that sharpens what others believe ("I'm broke this
month"), the caller must pass that sharper prior. The gate is only as good as
its priors. A prior that gives a member's real type probability 0 is
rejected, because the round then contradicts it.

### Lift

For attacker j, a view V and its released value v, the attacker's posterior
is the prior over the other members' types restricted to the worlds whose
view equals v. Attacker j's own record is held at its real value. For each
other member i and each protected predicate c (requires halal; priced out of
q_s, for each distinct price q_s):

    lift = | logit P(c | V = v, own record) − logit P(c) |

A posterior of exactly 0 or 1, from a prior strictly between, is infinite
lift. A predicate with prior 0 or 1 cannot move and has lift 0. Because types
are independent, the attacker's own record does not change the prior on
anyone else, so P(c) is the designer prior. A view passes when the largest
lift over every attacker, target and predicate is at most `liftMax`. In
version 1 that was ln 2: from one release, no member's odds on any protected
fact about another member more than double or halve. Version 2 uses ln 3 and
counts upward movement only ("Defaults, version 2").

This measures what a release adds, not the absolute belief. A member whose
halal requirement is believed at 0.9 does not block a release that does not
depend on it: their posterior stays 0.9 and their lift is 0 (tested). The
brainstorm's closed form for an outsider, p / (1 − (1 − p)^n), is reproduced
exactly: 0.588, 0.457, 0.361 and 0.318 for p = 0.3 and n = 2, 3, 5, 8. With
the attacker conditioning on their own record, the numbers are 1.0, 0.588 and
0.395 for n = 2, 3, 5. Both sets are built from first principles in the
tests. A pair with one binding constraint can release only `none`.

### Lift direction

Every protected predicate is phrased as "has the constraint": requires halal,
or is priced out of price q_s. The lift above is symmetric. Learning that a
member does *not* have a constraint counts as much as learning that they do,
and a posterior of exactly 0 is infinite lift. So choosing an expensive option
everyone can attend "reveals" that nobody is priced out of it, and the release
is blocked. The harm the product cares about is one member coming to believe
that another *has* a limit. `ATTRIBUTION_PARAMS.liftDirection` chooses which
movement counts:

- `"both"` (the version-1 default): lift = |shift|, where shift =
  logit(posterior) − logit(prior). This is the gate described above.
- `"increase"` (the version-2 default): lift = max(0, shift). A posterior of 1 is still infinite lift.
  A posterior of 0 is lift 0. Only this upward lift is checked against
  `liftMax`, reported as the release's `maxLift`, and charged to the ledger.
  Downward movement is measured separately as `maxDecreaseLift` on each view
  evaluation. It is checked against `decreaseLiftMax`, which defaults to
  Infinity (uncapped). Under `"both"`, `decreaseLiftMax` is ignored, because
  downward movement is already part of the lift.

When this switch was added (stage 2) the defaults (`"both"`, Infinity)
reproduced version 1 exactly. Version 2 changed the default to `"increase"`
("Defaults, version 2"). The tests below run on `ATTRIBUTION_PARAMS_V1` with
the direction varied. Under `"increase"`, upward inferences are
bounded exactly as before. The "at least one is priced out" closed forms give
the same lift, witness and ledger charge under both settings. Pairs still
release only `none`, because the unconstrained member learns for certain
that the other is priced out. A brute-force oracle over raw types confirms
the directed lifts.

`"increase"` lets a member learn, with certainty, that another member does
*not* have a constraint. Through the other members, that can still point
toward a third member. The gate measures that joint movement: the posterior
on the third member rises, and that rise is upward lift. Whether a member
should be able to learn "Alice can afford this" from a plan is a product
question. A finite `decreaseLiftMax` brings back a cap on that direction
without charging it to the ledger.

### Views

Most to least informative:

1. `full`: mode word, chosen option and shortlist in order.
2. `chosen_and_shortlist`: the same without the mode word.
3. `chosen_only`: the chosen option alone.
4. `shortlist_set`: the shortlist as a set sorted by id, with no marker of
   which option the solver chose. This is the brainstorm's "widen to a few
   options" fallback. It is coarser than (2) but not comparable with (3),
   since neither can be computed from the other. It sits after (3) because a
   single plan is more useful to a group than a list.
5. `none`: nothing this round. It always passes with lift 0.

The mode word is the most revealing part of a release. `include` means every
member can attend the chosen option, so the posterior on "priced out of that
price" becomes exactly 0 for everyone. Whenever the prior gives any member
positive mass on that, `full` with `include` has infinite lift under
`"both"`. That is the brainstorm's banned line "this plan fits everyone"
showing up as arithmetic. Under `"increase"` that downward certainty costs
nothing (see "Lift direction").
The ordered shortlist also reveals which options a majority can afford.

`chooseRelease(input, decision, priors, ledger?, options?)` returns the most
informative view that passes the lift check and the ledger check below. It
throws `decision_mismatch` if `decision` is not the solver's decision for
`input`. Its result has two parts:

- `release`: the view name, the payload (option ids and the mode word only,
  never a member id), the largest lift, and the method. This is the only part
  that may be handed to code that talks to the group.
- `privateDiagnostics`: which (attacker, target, predicate) attained the
  largest lift, the ledger delta and the next ledger, every view's
  evaluation, the world count, and the pivotal members. It names members and
  falls under the same rule as the solver trace: logs and admin only, never
  members or the group-facing model.

### Computing it

Enumeration is exact. For each member, every type with positive prior becomes
a row of cells through the solver's own `memberCell`. Types whose rows the
solver cannot tell apart are merged into one class. The decision depends on a
row only through which options are attendable and the cell value where they
are, so merging is exact and never an approximation. Halal collapses to one
class wherever every option is halal-ok, and tiers collapse where an extra
gate changes nothing. Worlds are enumerated over classes. Each world is
decided by the solver's own `scoreOption` and `decideFromOptionTraces`, the
two stages `decidePlan` runs. `scoreOption` is memoised per distinct column
of cells, which is about 4× faster than replaying the whole aggregation per
world. The tests compare this fast path with `decidePlan(worldInput(...))` on
more than 3,000 random worlds, drawing a random type inside each class. They
also compare the gate's lifts with an independent brute-force enumeration
over raw types on 40 random rounds.

The work grows as Σ_j Π_{i≠j} (classes of i), up to n · (2(D + 1))^(n−1).
The gate enumerates only when that count is at most `maxExactWorlds` =
60,000. Above it the gate does not sample: it releases `none` with method
`over_limit`. Monte Carlo was rejected for this version. The failures that
matter most are posteriors of exactly 0 or 1 (infinite lift), and a finite
sample cannot tell those apart from small but nonzero ones. Certifying a pass
by sampling would need a confidence bound plus a margin, and would still only
hold with some probability. Method `trivial` means no member's type can
change any cell, so every lift is 0 without enumeration.

`pivotalMembers(input)` lists members whose hard-gate facts alone change the
`full` view when replaced by "no halal requirement, can afford everything",
with others at their real types (leave-one-out). It is reported in the
private diagnostics. It is a diagnostic, not a certificate, and it does not
short-cut the lift check. Two members can each be non-pivotal and jointly
decisive: both priced out of the favourite, so the view changes only if both
are removed. The release still carries lift about them (tested). The only
fast path that is sound is the class merge above, which is stronger than
leave-one-out because it means non-pivotal in every world.

Measured CPU time (`process.cpuUsage`, Node 22, compiled with tsc, on the
development laptop). Each cell is up to 5 random rounds (one for 7 × 5,
three for 8 × 4) with the default prior and the exact limit removed. The machine was heavily loaded by other work during
measurement (load average 120–250), so treat these as pessimistic:

| n \ m | 3 | 4 | 5 |
|---|---|---|---|
| 3 | 6 ms (75 worlds) | 4 ms (75) | 24 ms (192) |
| 4 | 10 ms (256) | 17 ms (1,372) | 19 ms (864) |
| 5 | 35 ms (1,280) | 48 ms (6,480) | 62 ms (12,005) |
| 6 | 51 ms (6,144) | 191 ms (46,656) | 404 ms (100,842) |
| 7 | 304 ms (109,375) | 1.3 s (326,592) | 7.4 s (1,835,008) |
| 8 | 413 ms (131,072) | 2.2 s (625,000) | not measured |

Values are medians with median world counts. The cost per replay is about
3–4 µs, and the fixed overhead dominates small rounds. 8 × 5 would need up
to ~3 × 10^8 replays, which is minutes. With the default limit over 30
random rounds per size, the slowest gate call was 103 ms. A 6 × 4 round at
the median runs exactly in about 190 ms. Half of the 6 × 4 rounds, most
7-member rounds and every 8-member round exceeded the limit and released
`none`.

### Cumulative leakage budget

Repeated releases to the same group compose. `LeakLedger` holds accumulated
lift per (member, predicate). There are two predicates per member: `halal`,
and `budget` as a single entry per member. Budget predicates are defined
relative to each round's prices, which change between rounds, so a key per
price would never accumulate. Each release charges the budget entry the
largest lift over all of that round's price predicates, taken over every
attacker. Under `"increase"` the charge is the directed lift, so downward
movement never spends budget (tested). `applyLedgerDelta` returns the updated ledger. `chooseRelease`
refuses a view that would take any entry above `leakBudget` = ln 4 and falls
back to a less informative one. A view that adds nothing to an entry is never
refused because of it. `none` adds nothing, so the ledger never exceeds the
budget (tested). The ledger is private.

What the sum guarantees. For one release the lift is exact: the posterior
log-odds shift equals the log likelihood ratio log P(v | c) / P(v | ¬c),
computed under the prior. Over releases v_1..v_R, Bayes gives a cumulative
shift of Σ_r log P(v_r | c, v_<r) / P(v_r | ¬c, v_<r). This equals the sum
of per-release log likelihood ratios only if the releases are conditionally
independent given c:

> **Statement.** Fix an attacker j, a target i and a predicate c that is
> defined identically in every round (halal; or "ceiling below x" for a price
> x that appears in every round). Assume (A1) the attacker's prior is the
> supplied prior and the supplied priors in every round are marginals of one
> fixed distribution of the target's type; (A2) the attacker knows nothing
> beyond the threat model; (A3) the attacker uses only the released
> payloads, not which view the gate chose; and (A4) given c, the releases are
> independent: P(v_1..v_R | c) = Π_r P(v_r | c), and likewise given ¬c. Then
> |logit P(c | v_1..v_R) − logit P(c)| ≤ Σ_r lift_r(i, c) ≤ the ledger entry
> ≤ leakBudget.

Under those assumptions this is a sound upper bound. It follows from the
triangle inequality on the sum of log likelihood ratios. (A4) does not hold
for a stable friend group. The same other members' types and the target's
other facts feed every round, so releases are correlated through them. A
later release can "explain away" an earlier one. For example, round 1 is
consistent with "m1 or m2 is priced out", and a later round makes m2 being
priced out unlikely, which together point at m1 more than either release did
alone. The combined shift can then exceed the sum. For a real group, the
ledger is therefore a heuristic rate limiter, not a bound. It caps how much
any single release and the running total can move any one fact. It does not
cap what an attacker can infer by combining releases. A budget predicate
whose threshold is not a price in every round is covered by neither
statement.

A formulation with a real cumulative guarantee: keep the group's release
history (each round's public inputs and released view) and compute the
cumulative posterior exactly. A world is one fixed type per member on the
union of all rounds' price grids, and it is kept only if every past round's
solver run reproduces every past release. Check that posterior's lift
against `leakBudget` directly. It needs stable constraints across rounds,
and the cost grows with the history: each world replays R rounds, and the
tier grid grows. It is not implemented.

### What the version-1 guarantee does not cover

This section describes `viewSelection: "actual"`, the version-1 rule. Stage
3 implemented the fix it sketches (next section) and made it the default.

Under "actual", the gate's choice of view is itself a signal, and the lift
above does not measure it. Releasing `chosen_only` tells everyone that `full` and
`chosen_and_shortlist` failed. Whether they failed depends on every
attacker's real record. In a trio, a release of `none` can tell the two
unconstrained members that the third member had a constraint the solver
used. "`none` has lift 0" is true of its content, not of the fact that it was
chosen. An exact treatment needs view selection to depend only on public
information. One way: evaluate views from finest to coarsest, require each
check to pass for every record an attacker could have rather than only the
real ones, and compute each view's posterior conditioned on the finer views
having failed. All of this is a function of public information, so it can be
computed exactly in one enumeration of all T^n joint worlds. That is now
implemented as `viewSelection: "public"`, with `none` checked as well.

This leak is live in most rounds, not a corner case. It was measured on trios
only (300 seeded rounds each for 3 and 4 options; larger groups were not
measured). For each attacker, every world consistent with the released content
and their own record was enumerated and the gate re-run on it. Under the
default setting ("both", ln 2), some attacker considers possible a world in
which the gate would have chosen a different view in 81% of 3×3 rounds and 62%
of 3×4 rounds; averaged over attackers, the probability they assign to "a
different view would have been chosen" is 0.18 and 0.10. Under "increase",
ln 2, it is live in 84% and 88% of rounds, with averages of 0.45 and 0.42:
every `none` and `shortlist_set` release was live, and 96–100% of
`chosen_only` releases. So under "actual" the per-release lift bound
describes the released content only, and must not be presented as a bound on
everything a member can infer.

### Public view selection

`ATTRIBUTION_PARAMS.viewSelection` chooses how the released view is picked.
`"actual"` is the rule above: the finest view that passes for the real
records. `"public"` closes the leak in the previous section. It is
implemented in `attribution/public-selection.ts`.

**The rule.** Enumerate every joint world once: a class for every member,
the real member included, grouped by the solver's decision headline. Then walk
the views from `full` to `shortlist_set`. At view v, take the worlds not yet
released at a finer view and group them by their v-content c. Release c at v
in all of those worlds when the check passes for every attacker j and *every
record j could hold* (every class of j with positive mass in the group). The
check uses j's posterior over the other members given j's record, "the
v-content is c" and "no finer view was released". The ledger charge for c is
the largest such lift per target, and it must fit `leakBudget`. Worlds that
fail fall through to the next view. Whatever is left is released as `none`,
and `none` is checked the same way, because "nothing was shown" is now an
event with a known set of worlds. If `none` fails, released contents are
withdrawn into `none` one at a time until it passes. Each time the content
withdrawn is the one that most lowers the lift of `none`'s current witness.
Withdrawing a content changes no other content's set of worlds, because its
worlds were released at its own view and never reached a coarser one. In the
limit nothing is released in any world. The posterior is then the prior and
the lift is exactly 0, so the procedure always terminates with every release
passing.

**Proof sketch.** Let Π be what every member knows: the threat-model facts,
the gate's world model (each member's classes and their cell rows), the
priors, the parameters and the ledger. The procedure above reads Π and
nothing else. It never asks which world is real. So it defines a map R from
worlds to releases (view, payload, maxLift) that every attacker can compute.
The gate looks up R at the real world. Attacker j, holding record t_j and
seeing release r, has the posterior π(w | t_j, R(w) = r). For an informative
release r = (v, c), the set {w : R(w) = r} is exactly the group the
procedure evaluated for c at v: the worlds that reached v, have v-content c,
and were not withdrawn. For `none` it is the leftover worlds plus the
withdrawn ones, which is also exactly the group evaluated. The real record
t_j has positive mass in that group, because the real world is in it, so it
is one of the records checked. So j's true posterior is the checked one, and
its lift is at most `liftMax`. `maxLift` in the release is a function of
(v, c) and Π, so it adds nothing. ∎

Assumptions:

- (A0) The world model is public. Each member's cell row under each
  hypothetical type depends only on that type and on the threat-model facts.
  This holds exactly when no member has a budget comfort set. With a
  comfort, the soft budget curve depends on the exact ceiling, and the
  representative ceilings of the hypothetical tiers are derived from the
  real ceiling (see "Types, worlds and priors"). Then the model, and through
  it the selection, can depend slightly on the real ceiling. That is the
  within-tier channel already listed as not protected, and it is not
  measured.
- (A1) Members' types are independent under the supplied prior, and the
  attacker's prior is that prior.
- (A2) One attacker, no collusion, nothing known beyond the threat model.
- (A3) The ledger passed in was built only from public-mode releases, so it
  is itself a function of public history. A ledger built under `"actual"`
  is not public.

The `trivial` and `over_limit` branches depend only on class counts, which
are part of the world model, so under (A0) they reveal nothing either.

**Tested** (`gate-public.test.ts`). For seeded rounds without budget comfort
(so (A0) holds exactly) and every attacker, the test enumerates raw types for
everyone else, re-runs `decidePlan` and the whole gate on every world, and
keeps the worlds whose release equals the real release. The attacker's
posterior over those worlds is what they can really infer. It must equal
`claimedPosteriors`, which is the posterior the gate's lift calculation used,
to 1e-9 for every target and predicate. The real lift must then be at most
`liftMax`. This is checked under both directions, at ln 2 and at ln 16 (the
loose bound releases plans in most rounds, so informative releases are
covered too), and with a non-empty ledger. The same test run under
`"actual"` fails on some rounds under both directions, and on some of them
the true lift exceeds `liftMax`. One counterexample is pinned: in a trio
where one member is priced out of the expensive option, `"actual"` releases
`none` and claims lift 0. That `none` tells a member who can afford both
options that one of the other two is priced out: the true lift is above ln 2.

After the withdrawals, a pruning pass tries to put each withdrawn content
back, latest first, and keeps it released whenever `none` still passes. On
the calibration rounds it turned 5–24 `none` releases per 3,200 rounds into
plans (about 1% of rounds at ln 4), so the greedy order is not what mainly
limits release rates. Letting withdrawn worlds fall through to coarser
views, instead of straight to `none`, might release more. It is not
implemented.

**Cost.** A public evaluation enumerates all T^n joint worlds, where T is
the number of classes per member, instead of n · T^(n−1) for "actual". It
also adds an n² pairwise update per world. `maxExactWorlds` is compared with
the joint count in public mode, which is smaller than the "actual" count
whenever T < n. Measured CPU time per call (Node 22, tsc build, harsh
generator, `increase`, exact limit removed, 21 rounds per cell, machine
under heavy load from other work, load average 15–30):

| n × m | actual: median ms (median worlds) | public: median ms (median worlds) | µs per world, actual / public |
|---|---|---|---|
| 3 × 3 | 1.7 (56) | 1.8 (80) | 31 / 35 |
| 3 × 4 | 3.0 (108) | 1.8 (216) | 36 / 13 |
| 4 × 3 | 1.5 (304) | 1.9 (320) | 5.0 / 7.7 |
| 4 × 4 | 3.1 (660) | 2.5 (900) | 5.9 / 3.4 |
| 5 × 3 | 2.1 (1,280) | 2.3 (1,024) | 1.2 / 1.5 |
| 5 × 4 | 7.0 (6,372) | 10.9 (7,560) | 1.3 / 1.6 |
| 6 × 3 | 6.5 (6,144) | 6.0 (4,096) | 0.9 / 1.1 |
| 6 × 4 | 19.8 (18,750) | 37 (15,625) | 1.0 / 1.4 |
| 7 × 3 | 60 (34,816) | 38 (20,480) | 1.4 / 1.3 |

Small rounds are dominated by fixed overhead (pivotality, model building).
Per world, public costs about 1.1–1.5× actual once worlds dominate. The
slowest single public call measured was 460 ms (7 × 3). With the 60,000
limit, 55 of 1,600 harsh calibration rounds were over the limit under
public and 52 under actual, all with 6 members. Above the limit both modes
release `none` with method `over_limit`, which depends only on class counts
and so is public.

### "No plan" (`insufficient_options`)

When no option has a majority, every view says the same thing: "no option
works for most of you". Under the threat model it tells each member j that,
for every option j can attend, a majority of the *others* cannot. In a trio
that is certain knowledge about both others whenever j can attend something.
In larger groups it is a strong statement about the group as a whole, and
through j's own record about specific members. It is a statement about the
others, made to everyone at once.

Measured on rounds where the solver found no plan (harsh generator, filtered
to `insufficient_options`, default priors, `increase`; 40 rounds per cell
except 26 exact rounds for 6 × 4). The lift is that of the statement itself,
over every attacker record:

| n × m | rounds without a plan (of generated) | median lift of "no plan" | ≤ ln 2 | ≤ ln 4 | infinite |
|---|---|---|---|---|---|
| 3 × 3 | 7.1% | ∞ | 0% | 0% | 85% |
| 3 × 4 | 3.2% | ∞ | 0% | 0% | 85% |
| 4 × 3 | 19.4% | 2.90 | 0% | 0% | 0% |
| 4 × 4 | 11.3% | 2.94 | 0% | 0% | 0% |
| 5 × 3 | 6.5% | 3.15 | 0% | 0% | 0% |
| 5 × 4 | 3.2% | 3.93 | 0% | 0% | 0% |
| 6 × 3 | 9.0% | 2.21 | 0% | 5% | 0% |
| 6 × 4 | 5.0% | 2.21 | 0% | 0% | 0% |

So the explicit statement cannot be bounded in groups of up to six on this
generator. A lift of 2.2–3.9 means a member's odds that another member is
priced out (or requires halal) multiply by about 9 to 50. In trios it is
usually certainty. It was never releasable at ln 2 and almost never at ln 4.

What the gate does instead, under public selection: a no-plan world is
treated like any other. Its content fails, so it is released as `none`, and
`none` is checked and bounded (it pools no-plan worlds with worlds whose plan
could not be shown). That is honest only if the group-facing copy for `none`
is true in both cases. It must not say "nothing works". Something like "We
can't share a plan for this round yet. Adding another option, such as a
cheaper halal-ok one, could help" is true whether or not a plan exists. The
structural fix is the anchor option below: with a cheap halal-ok option on
the table, `insufficient_options` did not occur at all in the calibration
rounds. Both behaviours are tested in `gate-public.test.ts` ("no plan").

### Anchor option

`anchorOptions(options, priceFloorCents)` and `hasAnchorOption` in
`planning/anchor.ts` return the options that are halal-ok and priced at or
below a public price floor. They read only option attributes, never a member
record, so whether a round has an anchor is public. The solver's decision rule
is unchanged. An anchor guarantees an inclusive plan only for members whose
ceiling is at or above the floor; a member priced out of the anchor (or
unavailable for it) still breaks the guarantee.

Measured with the calibration harness (below), floor $10, 200 rounds per
(n, m) cell, n = 3..6, m = 3..4, 1,600 rounds per generator. "Natural" rounds
are as generated; in "injected" rounds the last option is replaced by a
halal-ok option at $10.

| | harsh | mild |
|---|---|---|
| natural rounds with an anchor | 649 (41%) | 556 (35%) |
| `insufficient_options`, rounds without an anchor | 65 of 951 | 2 of 1,044 |
| `insufficient_options`, rounds with an anchor | 0 | 0 |
| anchor chosen when present (natural) | 481 of 649 (74%) | 190 of 556 (34%) |
| anchor chosen when injected | 1,217 of 1,600 (76%) | 766 of 1,600 (48%) |

Share of exact rounds with an informative release (not `none`), v2 setting
(public, increase, ln 3) and the v1-style settings for comparison:

| setting | harsh: no anchor | harsh: anchor | harsh: injected | mild: no anchor | mild: anchor | mild: injected |
|---|---|---|---|---|---|---|
| public / increase / ln 2 | 4% | 12% | 8% | 14% | 19% | 16% |
| public / increase / ln 3 | 13% | 24% | 22% | 31% | 34% | 32% |
| public / increase / ln 4 | 21% | 35% | 32% | 42% | 45% | 43% |
| actual / increase / ln 2 | 65% | 85% | 86% | 95% | 98% | 98% |
| actual / both / ln 2 | 14% | 39% | 30% | 37% | 47% | 48% |

What this shows. An anchor removes "no plan" entirely on both generators.
It raises the public release rate on the harsh generator (13% → 22–24% at
ln 3) and barely moves it on the mild one (31% → 32–34%). But under the
harsh generator the anchor is chosen three times out of four, so on that
distribution it largely *becomes* the plan: the cheap halal-ok option wins
because it is the one everyone can attend. That is close to the "it always
wins, so the feature is pointless" case. Under the mild generator it wins
about half the time when injected. The natural/anchor split is also not a
controlled comparison: rounds that happen to contain a cheap halal-ok option
differ in other ways. The injected column is the controlled one.

### Calibration

`planning/sim/` is a pure harness: `generateRound(spec, rng, n, m)` with a
seeded LCG, and `measureCell`, which runs the solver and the gate for each
setting and counts releases by view, split by binding / non-binding (someone
is hard-gated out of some option) and by anchor present / absent. It has no
clock; the runs below were driven by scripts outside the repo. Priors are
`defaultRoundPriors` (halal 0.15, binding 0.3, decay 0.5), empty ledger,
`maxExactWorlds` 60,000. Over-limit rounds are excluded from percentages
(harsh: 52 actual / 55 public of 1,600; mild: 60 / 64; all with 6 members).

Two generators, both stated assumptions, not data:

- **harsh**: the property tests' distribution. Halal 0.25; a ceiling with
  probability 0.6, uniform $10–$60; comfort half the time; prices uniform on
  {$0, $5, …, $60}; options halal-ok 0.6. 89% of rounds bind.
- **mild**, an assumed friend group: halal 0.1; a ceiling with probability
  0.3, uniform $20–$80; comfort half the time; prices uniform on {$10, $15,
  $20, $25, $30, $35, $40, $50}; options halal-ok 0.8. 44% of rounds bind.

Both: votes on 60% of (member, option) pairs, uniform over in / maybe / out;
travel 0–60 minutes; random debt and streaks. 200 rounds per (n, m) for
n = 3..6 and m = 3..4, so 1,600 rounds per generator.

Views released, % of exact rounds (binding rounds: harsh 1,367–1,370, mild
663–666; non-binding: harsh 178, mild 873–874):

| generator | setting | binding: full | c+s | chosen | set | none | non-binding: full | c+s | chosen | set | none |
|---|---|---|---|---|---|---|---|---|---|---|---|
| harsh | actual / both / ln 2 | 0 | 0 | 18 | 2 | 80 | 2 | 1 | 15 | 43 | 39 |
| | actual / both / ln 3 | 0 | 2 | 24 | 11 | 63 | 3 | 3 | 15 | 51 | 28 |
| | actual / both / ln 4 | 2 | 3 | 30 | 13 | 53 | 4 | 3 | 17 | 48 | 27 |
| | actual / increase / ln 2 | 17 | 4 | 35 | 13 | 30 | 99 | 0 | 1 | 0 | 0 |
| | actual / increase / ln 3 | 25 | 6 | 38 | 9 | 22 | 100 | 0 | 0 | 0 | 0 |
| | actual / increase / ln 4 | 30 | 7 | 39 | 7 | 16 | 100 | 0 | 0 | 0 | 0 |
| | public / both / ln 2 | 0 | 0 | 6 | 0 | 94 | 0 | 0 | 10 | 0 | 90 |
| | public / both / ln 3 | 0 | 0 | 5 | 1 | 94 | 0 | 0 | 10 | 0 | 90 |
| | public / both / ln 4 | 1 | 1 | 5 | 4 | 89 | 0 | 0 | 10 | 1 | 90 |
| | public / increase / ln 2 | 2 | 0 | 3 | 1 | 94 | 16 | 0 | 2 | 0 | 82 |
| | **public / increase / ln 3** | 8 | 0 | 4 | 2 | 85 | 36 | 0 | 2 | 0 | 62 |
| | public / increase / ln 4 | 13 | 1 | 5 | 4 | 77 | 53 | 0 | 2 | 1 | 44 |
| mild | actual / both / ln 2 | 0 | 0 | 11 | 5 | 84 | 0 | 1 | 10 | 47 | 41 |
| | actual / both / ln 3 | 0 | 2 | 20 | 22 | 57 | 0 | 3 | 14 | 50 | 33 |
| | actual / both / ln 4 | 0 | 3 | 30 | 23 | 44 | 0 | 5 | 21 | 46 | 28 |
| | actual / increase / ln 2 | 46 | 5 | 24 | 17 | 9 | 100 | 0 | 0 | 0 | 0 |
| | actual / increase / ln 3 | 56 | 5 | 23 | 10 | 6 | 100 | 0 | 0 | 0 | 0 |
| | actual / increase / ln 4 | 61 | 5 | 24 | 5 | 5 | 100 | 0 | 0 | 0 | 0 |
| | public / both / ln 2 | 0 | 0 | 0 | 0 | 100 | 0 | 0 | 0 | 0 | 100 |
| | public / both / ln 3 | 0 | 0 | 0 | 0 | 100 | 0 | 0 | 0 | 0 | 100 |
| | public / both / ln 4 | 0 | 0 | 0 | 5 | 95 | 0 | 0 | 0 | 1 | 99 |
| | public / increase / ln 2 | 6 | 0 | 0 | 1 | 93 | 23 | 0 | 0 | 0 | 77 |
| | **public / increase / ln 3** | 19 | 0 | 0 | 3 | 78 | 39 | 0 | 0 | 0 | 60 |
| | public / increase / ln 4 | 28 | 0 | 0 | 5 | 68 | 51 | 0 | 0 | 1 | 48 |

Binding rounds with an informative release, by group size (% of exact
binding rounds; public / increase):

| generator | liftMax | n = 3 | n = 4 | n = 5 | n = 6 |
|---|---|---|---|---|---|
| harsh | ln 2 | 1 | 7 | 6 | 10 |
| | ln 3 | 4 | 17 | 14 | 24 |
| | ln 4 | 11 | 24 | 19 | 37 |
| mild | ln 2 | 0 | 10 | 7 | 10 |
| | ln 3 | 5 | 26 | 22 | 29 |
| | ln 4 | 12 | 43 | 31 | 39 |

The anchor split is in "Anchor option" above.

What this shows:

- Making the bound sound is expensive. `actual / increase` releases a plan in
  70% (harsh) and 91% (mild) of binding rounds and in every non-binding
  round, but most of those
  releases tell members more than the check said (see "What the guarantee
  does not cover"). Under `public / increase / ln 3`, the sound version, it
  is 15% (harsh) and 22% (mild) of binding rounds, and 38–40% of
  non-binding ones.
- Even rounds where nobody is gated out usually release `none`. That is not
  a bug. If plans were shown whenever nobody is constrained and withheld
  otherwise, `none` would itself say "someone has a limit". To keep `none`
  within the bound, the gate must also withhold many unconstrained plans.
- `public / both` releases almost nothing: learning that someone *can*
  afford an option is a posterior of 0 on "priced out", which is infinite
  symmetric lift for some attacker record in nearly every round.
- Trios are nearly hopeless under any sound setting: 1–12% of binding rounds.
  In a trio, "someone else is constrained" points at one of only two people.
- Release rates rise with group size and with liftMax. They are far below
  what the stage-2 tables (measured under `actual`) suggested.

### Defaults, version 2

`ATTRIBUTION_PARAMS.version` is 2. `ATTRIBUTION_PARAMS_V1` keeps version 1
for replaying old releases. Three values changed:

- `liftDirection: "increase"`. The product owner accepted counting only
  inferences that a member *has* a limit. A member may learn, even with
  certainty, that another member can afford an option or does not require
  halal. `decreaseLiftMax` stays Infinity.
- `viewSelection: "public"`, because the proof sketch and the soundness test
  above hold for it, and the version-1 rule demonstrably leaks.
- `liftMax: ln 3`. Recommendation and trade-off: at ln 3, from one release,
  any other member's odds of having any one protected constraint (requiring
  halal, or being priced out of a given price) can at most triple. If a
  member's prior chance of being priced out of the most expensive option is
  30%, one release can raise someone's belief about it to at most about 56%.
  At ln 2 the cap is doubling (to at most 46%), but the gate then shows a plan
  in only 6–7% of binding rounds and 16–23% of non-binding ones, which is too
  rare to be worth having. At ln 4 the cap is quadrupling (to at most 63%),
  and plans appear in 23–32% of binding rounds and about half of non-binding
  ones. ln 3 roughly doubles the release rate of ln 2 for a 50% looser
  per-release cap. Whether 15–22% of binding rounds is useful enough is a
  product question this library cannot answer. None of these numbers is
  fitted to WIBEZ data.

`leakBudget` stays ln 4, so one ln 3 release can use about 79% of a member's
budget entry. `maxExactWorlds` stays 60,000 and now caps the joint count.

Existing tests changed because of these default changes (each now passes
`ATTRIBUTION_PARAMS_V1`, or variants of it, explicitly, because its
expectation is about the version-1 ladder):

- `gate-direction.test.ts`: BOTH and INCREASE are built from version 1
  instead of the defaults; "the defaults are unchanged" became "version 1 is
  kept as a constant; version 2 changes exactly direction, selection and
  liftMax"; "explicit both is identical to the default" became "the version-1
  constant is the version-2 defaults with direction, selection and liftMax
  set back"; three calls that relied on the default meaning "both" now pass
  BOTH.
- `gate-properties.test.ts`: "the released view never exceeds liftMax, and
  every view it skipped failed a check", "`none` always passes with lift 0"
  and "agrees with an independent brute-force enumeration" run on version 1.
  Under public selection `none` has its own lift, a withdrawn view passes its
  check but is not released, and the oracle measures plain content lift. The
  public analogues are in `gate-public.test.ts`.
- `gate.test.ts`: "a pair cannot hide a binding constraint", "chooseRelease
  falls back to a less informative view when the budget refuses the best one"
  and "repeated releases to the same group stop at the budget" run on
  version 1; their expected views are the version-1 ladder.

No assertion was loosened. The other gate tests run unchanged under the new
defaults.

### Release rates under version 1 (stage 2 measurement)

The release rates below come from the property tests' seeded generator
(`genRound` in `attribution/__tests__/helpers.ts`), with n and m fixed and
300 rounds per cell. The answer depends on that generator, and it has
frequent real constraints:

- Each member requires halal with probability 0.25 (24.2% sampled). They have
  a ceiling with probability 0.6 (59.0% sampled), drawn uniformly from $10 to
  $60 in $1 steps. Comfort is set half the time, at or below the ceiling.
- Option prices are drawn uniformly from {$0, $5, …, $60}, so 7.5% of
  options are free. An option is halal-ok with probability 0.6 (58.9%).
- 32.3% of (member, option) pairs are gated out: 24.7% by price and 9.9% by
  halal. 95.1% of rounds have at least one member gated out of at least one
  option. That is the "binding" split below.
- Votes: each (member, option) pair is voted on with probability 0.6, uniform
  over in, maybe and out. Debt, streak and travel are random. The gate uses
  `defaultRoundPriors` (halal 0.15, binding 0.3, decay 0.5), empty ledger,
  exact method only.

Cells are percentages of the exact rounds, binding first, then non-binding.
The counts in brackets are binding / non-binding rounds. In 6 × 4, 88 of
300 rounds exceeded `maxExactWorlds` and released `none` (`over_limit`).
They are left out. No other cell had an over-limit round. The non-binding
samples are small (3 to 32 rounds per cell).

| n × m | setting | binding: full | c+s | chosen | set | none | non-binding: full | c+s | chosen | set | none |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 3 × 3 (277 / 23) | (a) both, ln 2 | 1 | 0 | 13 | 0 | 85 | 0 | 4 | 9 | 83 | 4 |
|  | (b) increase, ln 2 | 13 | 2 | 30 | 13 | 42 | 100 | 0 | 0 | 0 | 0 |
|  | (c) increase, ln 3 | 16 | 3 | 32 | 12 | 38 | 100 | 0 | 0 | 0 | 0 |
|  | (d) increase, ln 4 | 22 | 4 | 34 | 12 | 29 | 100 | 0 | 0 | 0 | 0 |
|  | (e) both, ln 4 | 1 | 2 | 24 | 3 | 70 | 0 | 4 | 13 | 78 | 4 |
| 3 × 4 (285 / 15) | (a) both, ln 2 | 0 | 0 | 16 | 1 | 82 | 0 | 0 | 27 | 20 | 53 |
|  | (b) increase, ln 2 | 11 | 3 | 34 | 11 | 41 | 100 | 0 | 0 | 0 | 0 |
|  | (c) increase, ln 3 | 13 | 3 | 34 | 11 | 39 | 100 | 0 | 0 | 0 | 0 |
|  | (d) increase, ln 4 | 15 | 4 | 39 | 11 | 32 | 100 | 0 | 0 | 0 | 0 |
|  | (e) both, ln 4 | 0 | 0 | 24 | 4 | 73 | 0 | 0 | 33 | 27 | 40 |
| 4 × 3 (268 / 32) | (a) both, ln 2 | 0 | 0 | 13 | 1 | 85 | 9 | 6 | 12 | 44 | 28 |
|  | (b) increase, ln 2 | 14 | 5 | 37 | 9 | 35 | 100 | 0 | 0 | 0 | 0 |
|  | (c) increase, ln 3 | 21 | 7 | 35 | 8 | 29 | 100 | 0 | 0 | 0 | 0 |
|  | (d) increase, ln 4 | 27 | 10 | 32 | 7 | 25 | 100 | 0 | 0 | 0 | 0 |
|  | (e) both, ln 4 | 1 | 3 | 25 | 3 | 68 | 9 | 9 | 16 | 62 | 3 |
| 4 × 4 (288 / 12) | (a) both, ln 2 | 0 | 0 | 11 | 2 | 86 | 0 | 0 | 8 | 0 | 92 |
|  | (b) increase, ln 2 | 13 | 1 | 40 | 5 | 40 | 100 | 0 | 0 | 0 | 0 |
|  | (c) increase, ln 3 | 19 | 1 | 45 | 5 | 30 | 100 | 0 | 0 | 0 | 0 |
|  | (d) increase, ln 4 | 24 | 2 | 45 | 2 | 26 | 100 | 0 | 0 | 0 | 0 |
|  | (e) both, ln 4 | 0 | 0 | 26 | 8 | 65 | 0 | 0 | 17 | 17 | 67 |
| 5 × 3 (290 / 10) | (a) both, ln 2 | 1 | 0 | 18 | 2 | 79 | 20 | 0 | 10 | 60 | 10 |
|  | (b) increase, ln 2 | 15 | 4 | 36 | 10 | 34 | 100 | 0 | 0 | 0 | 0 |
|  | (c) increase, ln 3 | 23 | 7 | 36 | 7 | 26 | 100 | 0 | 0 | 0 | 0 |
|  | (d) increase, ln 4 | 32 | 8 | 35 | 5 | 19 | 100 | 0 | 0 | 0 | 0 |
|  | (e) both, ln 4 | 6 | 4 | 27 | 31 | 32 | 20 | 0 | 20 | 60 | 0 |
| 5 × 4 (297 / 3) | (a) both, ln 2 | 0 | 0 | 15 | 5 | 80 | 33 | 0 | 0 | 33 | 33 |
|  | (b) increase, ln 2 | 9 | 2 | 38 | 9 | 41 | 100 | 0 | 0 | 0 | 0 |
|  | (c) increase, ln 3 | 13 | 4 | 50 | 7 | 26 | 100 | 0 | 0 | 0 | 0 |
|  | (d) increase, ln 4 | 19 | 5 | 52 | 6 | 18 | 100 | 0 | 0 | 0 | 0 |
|  | (e) both, ln 4 | 1 | 1 | 29 | 16 | 53 | 33 | 0 | 0 | 67 | 0 |
| 6 × 3 (289 / 11) | (a) both, ln 2 | 0 | 0 | 25 | 2 | 72 | 0 | 0 | 27 | 73 | 0 |
|  | (b) increase, ln 2 | 18 | 7 | 38 | 9 | 28 | 100 | 0 | 0 | 0 | 0 |
|  | (c) increase, ln 3 | 34 | 11 | 33 | 7 | 15 | 100 | 0 | 0 | 0 | 0 |
|  | (d) increase, ln 4 | 45 | 13 | 27 | 4 | 10 | 100 | 0 | 0 | 0 | 0 |
|  | (e) both, ln 4 | 5 | 13 | 34 | 27 | 21 | 0 | 18 | 36 | 45 | 0 |
| 6 × 4 (204 / 8) | (a) both, ln 2 | 0 | 0 | 23 | 3 | 74 | 0 | 0 | 12 | 0 | 88 |
|  | (b) increase, ln 2 | 15 | 3 | 37 | 11 | 33 | 100 | 0 | 0 | 0 | 0 |
|  | (c) increase, ln 3 | 29 | 3 | 42 | 9 | 17 | 100 | 0 | 0 | 0 | 0 |
|  | (d) increase, ln 4 | 38 | 4 | 36 | 10 | 12 | 100 | 0 | 0 | 0 | 0 |
|  | (e) both, ln 4 | 1 | 4 | 38 | 21 | 35 | 0 | 0 | 25 | 25 | 50 |
| all (2198 / 114) | (a) both, ln 2 | 0 | 0 | 17 | 2 | 81 | 5 | 3 | 14 | 45 | 33 |
|  | (b) increase, ln 2 | 13 | 3 | 36 | 10 | 37 | 100 | 0 | 0 | 0 | 0 |
|  | (c) increase, ln 3 | 21 | 5 | 38 | 8 | 28 | 100 | 0 | 0 | 0 | 0 |
|  | (d) increase, ln 4 | 27 | 6 | 38 | 7 | 22 | 100 | 0 | 0 | 0 | 0 |
|  | (e) both, ln 4 | 2 | 4 | 28 | 14 | 52 | 5 | 5 | 20 | 52 | 18 |

What this shows, on this generator only:

All of these rates are under "actual" selection, whose bound covers content
only, so they overstate what a sound gate can release ("Calibration" above).

- With the version-1 defaults, (a), the gate releases `none` in 81% of binding rounds
  and `full` in 0.2%. It also releases `none` in a third of the rounds where
  nobody is gated out of anything. That is the symmetric definition at work:
  "everyone can attend" is a posterior of 0.
- `"increase"`, (b), releases `full` in every non-binding round (114 of 114)
  and cuts `none` in binding rounds from 81% to 37%. Raising liftMax to ln 4
  under `"both"`, (e), only gets to 52%.
- Under (b), the remaining `none` rounds (817 of 2,198 binding rounds) mostly
  come from finite upward lifts above ln 2. In 186 of them (23%) the solver
  found no plan (`insufficient_options`). Every view of "no plan" is blocked
  in all 186 under (a) and (b), and in 184 under (d). The smallest lift over
  the informative views is infinite in only 62 rounds, and 61 of those are
  trios. Of the 631 `none` rounds with a plan, 209 would pass at ln 3, 133
  more at ln 4, and 268 need more than ln 4. `none` rises with the number of
  members gated out of the chosen option: 25% with none excluded (`include`),
  40% in majority mode with exactly one excluded, 60% with two. So it is not
  specific to one excluded member. Trios are slightly worse (35% `none` with
  a plan, against 26–33% for 4–6 members).

That says nothing yet about real WIBEZ groups. Real groups probably have far
fewer binding rounds than 95%. Choosing `liftDirection` and `liftMax` is a
product decision. It trades release rate against what a member can infer
about another member from one plan. `"increase"` with ln 2 still bounds how
far any member's belief that another *has* a limit can move, exactly as
before, but it lets members learn freely that others do *not*. (At stage 2
the defaults were left at `"both"`, ln 2; version 2 changed them.) The other levers are coarser default framings
(halal-ok-by-default venues remove the halal channel entirely) and fewer
revealing views. None of `liftMax` (ln 2), `leakBudget` (ln 4), the priors
(halal 0.15, binding 0.3, decay 0.5), `maxExactWorlds` (60,000) or the
direction is fitted to data.

### Changes to the solver files

`decidePlan` was split into its two existing stages, both exported without
changing behaviour. `scoreOption` computes A(o), Fun, Fit and W for one
option, and `decideFromOptionTraces` makes the decision. `decideFromCells`
runs both on given cells, and `cellInputFor` is the per-cell lookup. The 66
existing solver tests pass unchanged.

## Remaining integration and research work

- Structured constraints and the private forms now exist, and suggestion ranking
  invokes the solver and attribution gate. Those are no longer deferred work.
- Persisting a per-group attribution release history and calibrating priors and
  thresholds remain unfinished. Persistence alone would not establish the
  cumulative bound that the theory section explicitly leaves open.
- The app adapter supplies zero debt and exclusion streaks. A persisted fairness
  ledger, meeting-point integration and product calibration remain separate
  work. The repository's pure simulator is an experiment tool, not evidence of
  observed real-group outcomes.
- Covering comfort-budget channels, stronger cumulative inference protection,
  and more useful safe selection rules remain research/product decisions.
- Split plans (a core part for everyone plus an extension for some) remain
  outside the integrated flow.

Headcount forecasting and LLM inference are outside this pure engine. Firebase
models prepare or review inputs; deterministic code performs ranking. See
[the hybrid specification](hackathon/HYBRID-INFERENCE.md) for that boundary.
