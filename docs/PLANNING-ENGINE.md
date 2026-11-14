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

## Deliberately deferred, in order

1. Storage for constraints, plus the private form members fill in. Debt and
   streaks are inputs until then, and zero.
2. The attribution gate with a leakage budget, which checks that a released
   plan does not point at whoever caused it.
3. The fairness ledger (debt update after each round), meeting-point choice
   and the simulator used to tune parameters.
4. Split plans (a core part for everyone plus an extension for some). The
   middle band currently falls straight through to the debt rule.

Headcount forecasting and anything involving an LLM are out of scope for this
engine.
