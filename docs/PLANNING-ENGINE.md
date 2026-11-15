# Planning engine — phase 1

Status: a pure TypeScript library in `packages/core/src/planning/` with unit
and property tests. Nothing in the app uses it yet: no route, screen, table or
model prompt calls it. Every numeric parameter below is an uncalibrated
default, reasoned from the original brainstorm
(`docs/WIBEZ hidden constraint decision matrix.md`) and not fitted to WIBEZ
data. All of them live in the frozen, versioned `PLANNING_PARAMS` (version 1).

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
with unit and property tests. Like the solver, nothing in the app calls it: no
route, screen, table or model prompt. Its parameters live in the frozen,
versioned `ATTRIBUTION_PARAMS` (version 1). They are kept apart from
`PLANNING_PARAMS` because they do not change what the solver decides, so the
solver's `paramsVersion` and stored traces are unaffected. Every number in
this section is an uncalibrated, designer-set default.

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
- The gate's own choice of view. See "What the guarantee does not cover".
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
lift over every attacker, target and predicate is at most `liftMax` = ln 2:
from one release, no member's odds on any protected fact about another member
more than double or halve.

This measures what a release adds, not the absolute belief. A member whose
halal requirement is believed at 0.9 does not block a release that does not
depend on it: their posterior stays 0.9 and their lift is 0 (tested). The
brainstorm's closed form for an outsider, p / (1 − (1 − p)^n), is reproduced
exactly: 0.588, 0.457, 0.361 and 0.318 for p = 0.3 and n = 2, 3, 5, 8. With
the attacker conditioning on their own record, the numbers are 1.0, 0.588 and
0.395 for n = 2, 3, 5. Both sets are built from first principles in the
tests. A pair with one binding constraint can release only `none`.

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
positive mass on that, `full` with `include` has infinite lift. That is the
brainstorm's banned line "this plan fits everyone" showing up as arithmetic.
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
attacker. `applyLedgerDelta` returns the updated ledger. `chooseRelease`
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

### What the guarantee does not cover

The gate's choice of view is itself a signal, and the lift above does not
measure it. Releasing `chosen_only` tells everyone that `full` and
`chosen_and_shortlist` failed. Whether they failed depends on every
attacker's real record. In a trio, a release of `none` can tell the two
unconstrained members that the third member had a constraint the solver
used. "`none` has lift 0" is true of its content, not of the fact that it was
chosen. An exact treatment needs view selection to depend only on public
information. One way: evaluate views from finest to coarsest, require each
check to pass for every record an attacker could have rather than only the
real ones, and compute each view's posterior conditioned on the finer views
having failed. All of this is a function of public information, so it can be
computed exactly in one enumeration of all T^n joint worlds. That is about
T/n times the current cost. It is not implemented. It would also be stricter
than the current check, which already releases rarely (below), so it needs
calibration work before it is useful.

### What the defaults do, and what is uncalibrated

On a random generator with frequent real constraints (half the members have
a ceiling between 15 and 60 dollars, option prices from 10 to 70 dollars,
halal-ok 60% of the time, 30 rounds per size), the default prior and
thresholds released `none` in about 80% of 3- to 6-member rounds. They never
released `full` and released `chosen_and_shortlist` once. Most other
releases were `chosen_only` or `shortlist_set`. That says nothing yet about
real WIBEZ groups. It does mean `liftMax`, `leakBudget`, the binding and
halal priors and the tier shape need calibration before the gate can be
relied on to release plans. The other levers are coarser default framings
(halal-ok-by-default venues remove the halal channel entirely) and fewer
revealing views. None of `liftMax` (ln 2), `leakBudget` (ln 4), the priors
(halal 0.15, binding 0.3, decay 0.5) or `maxExactWorlds` (60,000) is fitted
to data.

### Changes to the solver files

`decidePlan` was split into its two existing stages, both exported without
changing behaviour. `scoreOption` computes A(o), Fun, Fit and W for one
option, and `decideFromOptionTraces` makes the decision. `decideFromCells`
runs both on given cells, and `cellInputFor` is the per-cell lookup. The 66
existing solver tests pass unchanged.

## Deliberately deferred, in order

1. Storage for constraints, plus the private form members fill in. Debt and
   streaks are inputs until then, and zero.
2. Wiring the attribution gate into the release path, persisting its ledger
   per group, and calibrating its priors and thresholds (see "Attribution
   gate"; the library exists, nothing calls it).
3. The fairness ledger (debt update after each round), meeting-point choice
   and the simulator used to tune parameters.
4. Split plans (a core part for everyone plus an extension for some). The
   middle band currently falls straight through to the debt rule.

Headcount forecasting and anything involving an LLM are out of scope for this
engine.
