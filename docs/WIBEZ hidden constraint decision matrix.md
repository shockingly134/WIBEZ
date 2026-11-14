> **Superseded brainstorm.** This is the original design brainstorm; some worked-example figures and mechanisms (compromise cost, Fit/Fun membership, chat-derived interest, float SGD) were corrected.
> What is actually built is described in [`PLANNING-ENGINE.md`](PLANNING-ENGINE.md).

# Score privately, decide fairly, reveal nothing: the WIBEZ algorithm

WIBEZ should use a four-layer pipeline. First, a private intake agent turns each member's DMs into typed constraint records and throws away the reasons. Second, a deterministic solver scores every (member, option) cell as **hard gates × a weighted geometric mean of soft 0–1 factors with a floor**. Third, the solver combines the cells with a one-person-one-vote "fun" score (from chat reactions, shrunk toward a prior) and a debt-weighted "fit" score, then decides between include, split plan and majority using a size-scaled **compromise cost**. Fourth, a group-facing LLM sees only the solver's output, after a Bayesian **attribution gate** has checked that the output does not point at anyone. Every piece has a research anchor. Multiplicative aggregation is the strategy people preferred in Masthoff's group studies. The weighted product model is the standard "drags it down without vetoing" combiner. The price-of-fairness bounds put the 30% and 50% thresholds in the right range for groups of 4–6. Perpetual voting gives fairness debt a principled form with a proven waiting-time bound. Multi-party LLM privacy benchmarks show that prompting alone leaks 10–27% of the time or worse, which is why the group-facing model must never see the private data. Most numeric parameters (ε, weights, curve shapes, decay, τ) have **no empirical calibration for friend-group outings**. They are reasoned defaults that need tuning on real WIBEZ data, and the spec marks them that way. A worked 5-person, 3-option example below shows the whole pipeline. It includes a case where a hidden budget limit is handled with a split plan, and a case where travel debt moves the meeting point.

## The privacy guarantee must come from architecture, not from the model's discretion

Build the privacy layer first, because every other choice depends on it. Recent benchmarks show that frontier models leak private 1:1 information in group settings at rates no product can rely on. In MuPPET (2026), GPT-5.5 leaked **14.2% of the time in 1:1 chats and 26.7% in multi-party chats**, and Gemini 2.5 Pro leaked 9.9% and 23.5%. The best defence brought Gemini down to 9.2%, at a real cost in usefulness ([MuPPET, arXiv 2606.23217](https://arxiv.org/pdf/2606.23217)). PiSAs (2026) tested meeting-allocation tasks with 4–10 users, which closely resemble WIBEZ. A single shared agent had **75–95% appropriateness violations**. Stronger privacy prompts cut violations from 82.8% to 36.9% but also cut task completeness, and leakage was highest for "decision-critical" attributes, the ones that actually decide the outcome. The authors recommend passing on the **operational constraint ("unavailable 10–11"), not the reason** ([PiSAs, arXiv 2607.05318](https://arxiv.org/pdf/2607.05318)). CI-Bench found models consistently weak at working out who the recipient is, but much better at judging what is appropriate when the norms are spelled out explicitly ([CI-Bench, arXiv 2409.13903](https://arxiv.org/html/2409.13903v1)). The governing idea is Nissenbaum's **contextual integrity**: a constraint shared with the bot for planning must not flow on to other members ([Nissenbaum 2004](https://digitalcommons.law.uw.edu/wlr/vol79/iss1/10)).

The architecture therefore has four layers, and there is exactly one path from private data to the group:

| Layer | Sees | Produces | Implementation |
|---|---|---|---|
| 1. Private intake agent (one per member, in DM) | That member's DMs, their own past records | A typed `ConstraintRecord` (below). Reason text is discarded, or encrypted at rest and never read by later layers | LLM with constrained JSON output. A one-tap confirm card when unsure |
| 2. Deterministic solver | All `ConstraintRecord`s, interest signals, debt, reliability, venue data | Ranked options, the chosen mode (include / split / majority), private offers, gate results | Plain code / SQL (consistent with the WIBEZ "numbers come from SQL" invariant) |
| 3. Attribution gate | Solver output, the previous shown state, background priors | Release / revise decision | Deterministic Bayesian enumeration (see below) |
| 4. Group-facing host LLM | **Only** the released solver output plus a whitelist of true, group-level explanation templates | Chat messages, the booking request draft | LLM with explicit, precise norms ("never mention any individual's constraint; never compare before/after") |

The host LLM never receives per-member records. It cannot leak what it was never given, which turns the MuPPET/PiSAs failure mode from a probability into an impossibility. The precise-rules finding from PiSAs (vague rules were worse than none) means the layer-4 system prompt should be a short, concrete list of rules, not a general instruction to "be discreet".

### Data model

```text
ConstraintRecord  (per member, per group; only layers 1–3 can read it)
  member_id, group_id, updated_at, source ∈ {dm, onboarding, feedback}
  halal_required: bool                       # hard gate
  budget_limit_sgd: number | null            # hard gate L (absolute)
  budget_comfort_sgd: number | null          # soft comfort C ≤ L
  has_car: bool                              # sets travel mode
  home_zone: station_id | planning_area      # coarse only, never exact address
  travel_comfort_min: number = 30            # T_comfort, user-adjustable
  availability: [time_window]                # hard gate
  busy_periods: [{start, end, level ∈ {0.5,1}}]   # assignments/workload (soft)
  weekday_late_ok: bool = true               # time-of-week (soft)
  priority_factor: factor_id | null          # optional "matters most" flag
  reason_text_encrypted: blob | null         # never decrypted by solver/host

MemberGroupState  (per member, per group; private)
  debt: float ∈ [0, D_cap]                   # fairness debt
  debt_cap_current: float                    # D_cap, lowered by anti-gaming
  consecutive_exclusions: int
  catered_rounds_recent: int                 # rounds where the plan bent for them
  reason_churn: int                          # distinct self-declared reasons, last 4 plans
  effort_history: [{plan_id, travel_excess_min, budget_stretch}]
  reliability: {S: float, F: float, free_passes_used: [date]}   # Beta counts
  last_checkin_at, last_feedback_at

InterestSignal  (per member, per option; derived from public chat)
  member_id, option_id, class ∈ {suggester, yes, asks_details, emoji,
        hedge, lukewarm, counter, no}, confidence, message_id, ts
  # latest signal wins; silence = no record

GroupState
  plan_history: [{plan_id, option_id, mode, attendees, v_i per member}]
  shown_state: last released option set + explanation template ids
```

Store home locations as coarse zones (nearest MRT station or planning area). The meeting-point literature notes that home location is itself sensitive, and coarse zones are enough for travel-time estimates ([meeting-point notes drawing on Jung et al.](https://ar5iv.arxiv.org/html/1908.09041)).

## Each cell is gates times a floored weighted geometric mean

The basic unit is the **cell** `cell_i(o) ∈ [0,1]`: how well option *o* fits member *i*'s constraints. Interest is kept separate (it feeds Fun), so it is not counted twice.

```text
cell_i(o) = G_i(o) × Π_k max(s_ik(o), ε)^(w_k)       with Σ_k w_k = 1
G_i(o)    = halal_gate × availability_gate × budget_limit_gate      ∈ {0,1}
```

The multiplicative form is chosen on purpose. The weighted product model needs no normalisation, and its weights act as elasticities: a 1% change in a factor moves the score by about w%. It also favours balanced "all-rounders", whereas additive scoring has fixed trade-off rates that can bury a good compromise. A raw zero on any factor zeroes the whole product, which is why the soft factors get a floor ε and true vetoes are moved into the gates ([Tofallis 2014](https://uhra.herts.ac.uk/id/eprint/11986/1/s153.pdf); [Weighted product model](https://en.wikipedia.org/wiki/Weighted_product_model)). With **ε = 0.05 and w = 0.25**, a deal-breaker factor contributes 0.05^0.25 = **0.47**, roughly halving the cell. That is a strong but non-fatal penalty, which is exactly the "drags it down but doesn't zero it" behaviour. A weighted sum would charge only about 0.24 for the same factor, which is too forgiving. The aggregation notes also flag that TOPSIS gives rank reversals when options are added, and that AHP's pairwise weighting is too much work for chat users, so neither is used.

### Factor definitions and utility curves

| Factor | Type | Definition (0–1) | Default parameters |
|---|---|---|---|
| Halal | Gate | 1 if member not halal-required, or venue halal-certified / has a halal option; else 0 | — |
| Availability | Gate | 1 if plan window ⊂ member availability; else 0 | — |
| Budget limit | Gate | 1 if per-head price p ≤ L_i; else 0 | L_i from private record; if absent, no gate |
| Budget fit `s_budget` | Soft | 1 if p ≤ C_i; else `1 − 0.7·((p−C_i)/(L_i−C_i))²` | Reaches 0.3 exactly at L_i |
| Travel `s_travel` | Soft | `(1+e^(−T/k)) / (1+e^((t−T)/k))`, capped at 1, with t = door-to-door minutes **by the member's own mode** | T = travel_comfort_min (30), k = 7 |
| Workload `s_load` | Soft | `1 − β·level·overlap`, where overlap = share of plan within 48h before a busy period | β = 0.4–0.5 |
| Time of week `s_time` | Soft | 1 normally; 0.6 if weekday and end > 22:30 and `weekday_late_ok = false` | 0.6 |
| No car | Mode switch + gate | Sets t to public-transport time; gate = 0 if the return trip needs a train after the last train | Last-train check from OneMap / timetable |

The travel curve is a rescaled logistic decay, the form the accessibility literature uses for "fine up to a point, then drops off" ([CRAN accessibility decay functions](https://cran.uni-muenster.de/web/packages/accessibility/vignettes/decay_functions.html)). With T = 30 and k = 7 it gives 0.82 at 20 min, **0.51 at 30 min**, 0.20 at 40 min and 0.06 at 50 min. The anchors are Singapore's LTMP 2040 targets: **20 minutes to the nearest neighbourhood centre and 45 minutes for 9 in 10 peak journeys** ([LTA 2019](https://www.lta.gov.sg/content/ltagov/en/newsroom/2019/5/2/land-transport-master-plan-2040-bringing-singapore-together.html)). These are commute targets, not leisure ones. People also vary a lot in how much travel they will accept ([Mokhtarian & Chen 2004](https://ideas.repec.org/a/eee/transa/v38y2004i9-10p643-675.html)), so T is a per-person field. The budget curve is gentle just above comfort and steep near the limit (0.96 at +$5 over a $30 comfort with a $50 limit, 0.61 at $45, 0.30 at $50). Weights start equal (w = 0.25 each). A "matters most" flag doubles that factor's weight before renormalising.

Car owners' travel times should include a parking/walk allowance (about 5–10 minutes). Otherwise car owners look cheap to serve and car-less members accumulate all the travel debt. Travel times come from OneMap routing (free, one pair per call, `routeType=pt|drive`) or Google's Route Matrix (transit matrices capped at **100 elements per request**, 10,000 free elements/month) ([Google Routes docs](https://developers.google.com/maps/documentation/routes/compute_route_matrix); [OneMap API overview](https://sheshbabu.com/posts/exploring-singapore-onemap-api)). Precompute a station-to-station matrix and call live APIs only for the shortlisted options.

**Budget specifics.** The budget is discussed openly in the group, so the private record only adds the gates and comfort levels the member chose to share. To pick which price tiers the bot shows, use a **generalised median with a phantom**: the median of members' comfort levels plus one phantom vote at the openly discussed budget. On a one-dimensional line like price, Moulin's generalised medians are exactly the strategy-proof rules, so one person cannot drag the target past the median by exaggerating ([Endriss, coping with manipulation](https://staff.fnwi.uva.nl/u.endriss/teaching/comsoc/2013/slides/comsoc-coping-with-manipulation.pdf)). Always include one option in a cheaper tier. That gives the person with the low limit something to fit, and it means the cheap option's presence points at no one.

## Fun counts reactions once per person, then shrinks toward a prior

Fun measures how reciprocative the group is to an idea. Each member's latest signal on an option is mapped to an interest score `s_io`, with one person counting as one vote. The research supports the designer's ordering, with two corrections. Emoji reactions are near-universally positive: **more than 84% of negative and neutral Telegram messages received positive reactions** ([Tardelli et al., arXiv 2508.06349](https://arxiv.org/html/2508.06349v2)). Courtesy "Join" clicks are common too, and **39.5% of accepted invitations were not attended** in one interview study ([Huang et al., arXiv 1311.0663](https://arxiv.org/pdf/1311.0663)).

| Signal class | s_io | Note |
|---|---|---|
| Suggester | 1.0 | Fixed by design |
| Explicit yes ("I'm in", "count me") | 0.9 | Agreement plus self-ownership is a commitment act ([Purver et al. 2007](https://aclanthology.org/2007.sigdial-1.4.pdf)) |
| Asks details (time / price / where) | 0.7 | Interest, not commitment |
| Emoji / reaction only | 0.5 | Reactions mostly mean social support |
| Hedge ("maybe", "see how", "if free") | 0.4 | Treated like a courtesy acceptance |
| Lukewarm ("ok can", "anything") | 0.3 | |
| Counter-proposes | 0.2 on this option; 0.8 on the counter-option | |
| No | 0.0 | |
| Silent | *missing* (no record) | Handled by shrinkage, not a fixed 0.4 |

```text
Fun(o, S) = ( Σ_{i ∈ S, i responded} s_io  +  c·μ ) / ( n_responded(S) + c )
            μ = 0.5 (group prior), c = 1 pseudo-vote
```

The shrinkage stops a two-person thread from outranking a six-person one. Do not use reply latency as a signal: response time mostly reflects whether someone is free, not how interested they are ([Avrahami et al. 2008](https://www.interruptions.net/literature/Avrahami-CSCW08.pdf)). Detecting agreement in multi-party chat is hard. Per-utterance agreement detection scored **F1 = 0.17** in the classic study, and LLM labellers stay well below humans ([Purver et al.](https://aclanthology.org/2007.sigdial-1.4.pdf); [Finch et al. 2023](https://ar5iv.arxiv.org/html/2309.06490)). So low-confidence or hedge classifications on a shortlisted option should trigger a one-tap card ("Count you in for Sat bowling? Yes / Maybe / No") rather than a guess. Singlish hedges ("can lah", "see how") have no published detection benchmark.

This is "Average" aggregation (Additive Utilitarian) for fun, and the evidence supports it as a default. With real data on travel-destination choices, Average-built group profiles gave the best predictions of the group's choice, reaching **about 50% top-1 accuracy against 37% for human predictors** ([Emamgholizadeh, Delić & Ricci 2023](https://arxiv.org/pdf/2308.03083)). A 2023 UMUAI study found Additive Utilitarian best for divergent and minority groups and a sensible default when the preference pattern is unknown, with **Most Pleasure the worst** ([UMUAI 2023](https://link.springer.com/article/10.1007/s11257-023-09363-0)). Because aggregation predicts real outcomes only moderately, and real groups "were hardly" predicted by standard strategies ([Delić et al. 2016](https://ceur-ws.org/Vol-1685/paper5.pdf)), the bot should offer a shortlist of 2–3 options, never a single dictated pick.

## Option score multiplies fun by debt-weighted fit

The option score combines fun with constraint fit, close to the Multiplicative strategy that Masthoff's participants preferred and that best protected the least-satisfied member ([Masthoff & Gatt](https://abdn.elsevierpure.com/files/3998167/UMUAI06.pdf)):

```text
Fit(o, S) = Σ_{i∈S} w_i · cell_i(o) / Σ_{i∈S} w_i          w_i = 1 + debt_i
V(o, S)   = Fun(o, S)^α · Fit(o, S)^(1−α)                    α = 0.5
A(o)      = { i : cell_i(o) ≥ θ }   (who can realistically attend)   θ = 0.35
```

`V(o, N)` over the whole group N is the **inclusive score**. An excluded member contributes cell = 0 to Fit, so exclusion lowers the score smoothly. That gives "Average Without Misery" behaviour without a hard Least-Misery cut-off. Hard Least Misery should be avoided: it lets one person dictate in groups of five or more, and Masthoff notes that it "seems bad at protecting privacy" because it reveals that someone hated an item. `V(o, A(o))` is the **majority score**, the plan as experienced by the people who would go. Fun is never debt-weighted: debt changes whose *constraints* count more, not whose *taste* counts more, which keeps one person, one vote for fun.

### Compromise cost and the three bands

Compromise cost is the loss, for the people who would go anyway, from choosing the inclusive option instead of the best majority option:

```text
o_maj  = argmax_{o : |A(o)| > n/2} V(o, A(o))
o_inc  = argmax_{o : A(o) = N}    V(o, N)
CC     = ( V(o_maj, A(o_maj)) − V(o_inc, A(o_maj)) ) / V(o_maj, A(o_maj))
```

This is the single-agent form of the **price of fairness**, POF = (best total utility − total utility under the fair choice) / best total utility. Bertsimas, Farias and Trichakis give tight worst-case bounds: proportional (Nash) fairness costs at most `1 − (2√n − 1)/n` and max-min fairness at most `1 − 4n/(n+1)²` ([Bertsimas et al. 2011](https://www.mit.edu/~dbertsim/papers/Fairness/The%20Price%20of%20Fairness.pdf)). For n = 5 these are **30.6% and 44.4%**, almost exactly the designer's 30/50 thresholds. The bounds grow with group size, which is the basis for the size-scaled default.

| n | PF bound | Max-min bound | Default lower / upper threshold |
|---|---|---|---|
| 3 | 17.9% | 25.0% | 20% / 30% |
| 4 | 25.0% | 36.0% | 25% / 40% |
| 5 | 30.6% | 44.4% | **30% / 50%** (designer baseline) |
| 6–7 | 35.0–38.6% | 51.0–56.3% | 35% / 55% |
| ≥ 8 | 41.8% (n=8) | 60.5% (n=8) | 40% / 60% |

The bounds assume divisible, convex choices. A single venue is indivisible, and there max-min fairness can in principle cost almost everything, which is a further reason to keep a majority fallback. The middle band's "try a split plan" is the standard way out of indivisibility: a split turns one all-or-nothing choice into a package.

| CC band | Action |
|---|---|
| CC < lower | **Include.** Recommend `o_inc` (still show 2–3 options). |
| lower ≤ CC ≤ upper | **Try split plan** (below). If a split exists with CC_split < lower, use it. Otherwise **fairness debt decides**: include if any excluded member has `debt ≥ 0.5` or `consecutive_exclusions ≥ 2`; else majority. |
| CC > upper | **Majority.** Recommend `o_maj`; send each excluded member a *private* DM offering the partial plan or a graceful opt-out. Debt accrues automatically. |

**Dry-spell guard (default 3).** If a member has `consecutive_exclusions ≥ 3`, the next plan is restricted to options with `cell ≥ θ` for that member whenever `CC < upper(n)`. Lackner proved that Perpetual Reset bounds the wait at **2n−2 rounds**, which is 8 rounds for n = 5 ([Lackner 2020](https://ojs.aaai.org/index.php/AAAI/article/view/5584)). A guarantee after 3 consecutive exclusions is stricter than theory requires but still workable. A hard "always within the next 2 plans" guarantee would, for n ≥ 8, override the majority over and over.

### Split plans

A split plan is a package `P = {(o_core, S_core), (o_ext, S_ext)}`, for example a halal hawker dinner for everyone followed by bowling for some. The package view comes from sequence recommenders, where fairness across parts matters more than within one item ([Felfernig et al. Ch. 2](https://ase.sai.tugraz.at/wp-content/uploads/sites/34/2014/01/grouprecommendersystemschapter2.pdf)).

```text
v_i(P)   = Σ_parts attend_frac_i(part) · cell_i(part)        # utility for debt
V_split  = V(o_ext, S_ext) · (1 − λ_parts)                    # λ_parts = 0.05 per extra part
CC_split = ( V(o_maj, A(o_maj)) − V_split ) / V(o_maj, A(o_maj))
valid if every member attends ≥ the core part (cell_i(core) ≥ θ)
```

Partial attenders get `v_i = attendance fraction × cell`. Fair division treats partial attendance as fractional utility. That is an inference rather than a published result, but it makes the debt for "excluded" (v = 0) and "joined half" (v ≈ 0.5) fall out of the formula instead of being hand-set.

## Fairness debt is a decayed, capped quota gap

The designer's "weight = 1 + debt, paid back when catered to" is close to Lackner's **Perpetual Reset** rule. Reset has a proven bounded wait, but it fails proportionality, and it wipes out owed debt whenever a plan happens to suit everyone. In Lackner's simulations, **Perpetual Quota was recommended most often**: a voter's weight is the gap between the share they deserve and the satisfaction they actually received ([Lackner 2020](https://ojs.aaai.org/index.php/AAAI/article/view/5584); [Lackner & Maly](https://ar5iv.labs.arxiv.org/html/2104.15058)). The spec therefore uses a quota-gap debt with partial reset, exponential decay, effort credits and a cap.

```text
after plan P executes (use actual attendance):
  v̄ = mean_i v_i(P)
  for each member i:
      gap_i     = v̄ − v_i(P)                     # owed share minus received share
      travel_i  = 0.3 · clip((t_i − median_j t_j − 10) / 30, 0, 1)   if i attended
      stretch_i = 0.3 · clip((p − C_i) / (L_i − C_i), 0, 1)          if i attended and p > C_i
      if plan_was_unanimous(P): gap_i = 0        # independence of unanimous decisions
      if anti_gaming_flag(i):   gap_i = min(gap_i, 0)            # self-declared exclusions stop accruing
      debt_i = clip( λ · debt_i + gap_i + travel_i + stretch_i , 0, debt_cap_i )
      λ = 0.85,  debt_cap_i = 2.0 (lowered to 1.0 while flagged)
```

| Piece | Rule | Grounding |
|---|---|---|
| Partial reset | A good plan subtracts `v_i − v̄` from debt; it does not zero it | Damps the A/B see-saw Stratigi et al. describe when last round's loser is always catered to ([Stratigi et al. 2020](https://homepages.tuni.fi/konstantinos.stefanidis/docs/sac20.pdf)) |
| Decay | λ = 0.85, about 15% forgiveness per plan | Masthoff and Gatt fitted memory decay δ ≈ **0.8–1**: people remember past outcomes strongly ([Masthoff & Gatt](https://abdn.elsevierpure.com/files/3998167/UMUAI06.pdf)) |
| Cap | 2.0 (max weight 3) | The karma experiment capped balances at **2× the starting stock**, beat turn-taking for about 80% of players, and stabilised within about 5 rounds ([Elokda et al. 2024](https://arxiv.org/html/2404.02687v3)); uncapped Perpetual Equality lets one person dominate |
| Unanimity guard | Unanimous = every member has `cell ≥ 0.7` and `s_io ≥ 0.7`; skip the gap term | Reset rules fail independence of unanimous decisions; without the guard, a plan everyone would have picked anyway erases owed debt |

**Effort credits** are how people who go out of their way to attend earn debt. They come from *realised* effort (minutes actually travelled beyond the group median, money actually paid above comfort), not from claimed hardship, which makes them hard to fake. The anti-gaming notes identify realised effort-to-attend as the most objective form of fairness debt. They also warn that it partly measures where someone lives, which is sensitive, so it is stored privately and never shown. If people who live far from everything accrue debt on every plan, a fix is to measure travel excess against the member's own best candidate venue (regret) instead of the group median ([Jung et al.](https://ar5iv.arxiv.org/html/1908.09041)).

**Anti-gaming flag.** Set when `catered_rounds_recent ≥ 3` within the last 4 plans **and** (`reason_churn ≥ 2` or the member self-excluded again). While flagged, self-declared exclusions earn no new gap debt, and the cap drops to 1.0. Effort credits still accrue, so a member who keeps turning up despite constraints is never penalised. Hard constraints (halal, budget limit, no car) are **always honoured and never cost anything**. Making someone "pay" to have a dietary or financial need respected would push people to hide real constraints. Being self-binding is a natural deterrent: lying about halal only removes options for the liar. No published "reason churn" detector exists. This is a design heuristic, and the flag is never shown, never mentioned, and never used to refuse a hard constraint.

**"Next 2 plans" as an up-weight.** A member excluded with debt ≈ 0.7 gets weight 1.7 on the next plan. After 15% decay and no catering, they still carry about 1.6 on the plan after, so the next two plans lean their way strongly without guaranteeing it. The guarantee kicks in through the dry-spell guard after 3 consecutive exclusions. For monitoring, track the Gini of cumulative `v_i` per group and the share of members at or above their fair share. Lackner uses exactly this as a compliance metric ([Lackner 2020](https://ojs.aaai.org/index.php/AAAI/article/view/5584)).

## Debt-weighted travel moves the meeting point over time

Once the activity is chosen, the outlet or area is picked from a finite candidate set using a full n × |V| travel-time matrix. The database literature frames this as an aggregate nearest-neighbour query with **sum** (total travel) and **max** (the last person to arrive) as the two standard aggregates ([Papadias et al. 2005](https://infolab.usc.edu/csci599/Fall2007/papers/b-4.pdf)). Pure sum sacrifices the outlier every time. Pure max drags everyone to an awkward middle and is highly manipulable, because exaggerating "too far" moves it. In a stated-preference study, people cared **most about average travel time, then its spread, and least about their own time**, and only about 5% chose purely selfishly on travel time ([Tilahun & Levinson 2013](https://ideas.repec.org/a/kap/transp/v40y2013i5p1043-1061.html)). That ranking gives the objective:

```text
J(v) = Σ_i w_i · t_iv / Σ_i w_i  +  λ_spread · ( max_i t_iv − median_i t_iv )
w_i = 1 + debt_i,   λ_spread = 0.25,   pick argmin_v J(v)
subject to t_iv ≤ T_cap(mode_i) and last-train feasibility for PT members
```

"Closest to most people" is the weighted mean with all debts at zero. Debt shifts the pick over time, and travel credits (above) put those who travelled far into debt, so the same person does not keep making the long trip.

## Reliability is a private Beta posterior used only for headcount

No-shows are concentrated in a few people. A model built mainly on prior missed appointments reached a **C-statistic of 0.93**, and the three lower-risk quartiles missed only about 0.4% of appointments ([Steiner et al. 2018](https://www.ajmc.com/view/optimizing-number-and-timing-of-appointment-reminders-a-randomized-trial)). Small free events lose a median of about 37% of registrants, against 17% for paid ones ([PheedLoop](https://pheedloop.com/blog/event-data-lab-report-5)). A per-person Beta-Binomial with a prior handles new users and never jumps to extremes after one event ([ETS empirical Bayes](https://www.ets.org/research/policy_research_reports/publications/report/2009/ibbh.html)).

```text
event y = 1 showed, 0 late-cancel/no-show (ALL reasons equal; early cancels not counted)
weight  w = 0.5^(age_days / 90)                       # 90-day half-life
free passes: first K = 2 late cancels per rolling window get weight 0
S = Σ w·y,  F = Σ w·(1−y)
prior: α0 = 0.88·5 = 4.4,  β0 = 0.12·5 = 0.6
r_i = (α0 + S) / (α0 + β0 + S + F), clamped to [0.4, 0.98]

P(attend_i) = P(commit | s_i) · r_i      # P(commit|s) initially = s; 1.0 once explicit yes
E[N] = Σ P(attend_i);  Var[N] = Σ p(1−p);  P(N ≥ M) by exact Poisson-binomial DP
booking size: free-to-add seats → round(E[N] + 0.5·√Var);  prepaid → confirmed payers only
```

A new user sits at 0.88. One late cancel beyond the free passes takes them to 0.73. Three with no shows takes them to 0.55. Peers never see the score, nobody verifies sickness, and the reason never enters the formula. Feedback reasons feed constraints, never reliability.

**Honest dual times and reminders.** Show both times truthfully ("meet 6:45 at Bishan MRT exit A, table booked 7:00"). Send reminders about 3 days and 1 day before. Two reminders beat one (missed appointments **4.4% vs 5.3–5.8%**), and the benefit was concentrated in the high-risk quartile (NNT 25 there vs 76 overall), with no drop in satisfaction ([Steiner et al.](https://www.ajmc.com/view/optimizing-number-and-timing-of-appointment-reminders-a-randomized-trial)). For members with low r, add a private "leave by" nudge instead of a fake earlier time. Deposits cut no-shows sharply but suppress sign-ups (about 35% fewer registrations in one natural experiment), so use them only when the venue itself demands prepayment ([Skift 2026](https://meetings.skift.com/2026/09/02/the-100-experiment-that-slashed-no-show-rates-to-just-10/)).

## The attribution gate releases an output only when no one is likely the cause

Even a perfectly secure computation leaks through its output. In small groups, the output alone can push an attacker's posterior about a targeted member's input toward **1/n** ([Ah-Fat & Huth, arXiv 2009.09524](https://arxiv.org/pdf/2009.09524)). Galois's leakage tooling shows that some single outputs reveal everything ([Galois](https://www.galois.com/articles/measuring-the-privacy-of-computations)). Differential privacy and randomized response do not fit here. A plan is one output, not a population statistic. Hard constraints cannot be noised. And repeated plans with the same friends compose leakage quickly, which is the Dinur–Nissim reconstruction result ([Reconstruction attack](https://en.wikipedia.org/wiki/Reconstruction_attack); [Domingo-Ferrer et al.](https://ar5iv.labs.arxiv.org/html/2011.02352)). The gate is therefore a posterior-attribution check, adapted from quantitative information flow. The notes found no published "plausible deniability score" for group planning, so this is a design synthesis.

```text
inputs: candidate release O = (option set, explanation templates, diff vs shown_state)
        priors p_i(c) = P(member i holds constraint c | what the group openly knows)
for each constraint type c that changed the solver's output:
    for each subset S of members assumed to hold c (enumerate; n ≤ 8, or Monte Carlo):
        P(S) ∝ Π_{i∈S} p_i(c) · Π_{i∉S} (1 − p_i(c)) · 1[solver(S) produces O]
    R_i = Σ_{S ∋ i} P(S | O)            # posterior that i holds it, given O
release iff max_i R_i ≤ τ  (τ = 0.5); otherwise try in order:
    (1) a different near-equal option set   (2) widen to 3 options
    (3) coarser explanation template        (4) defer to the next batched release
    (5) default-based framing that is TRUE  — never an invented reason
```

In the simplest case, the output reveals only that "at least one member has a budget limit below this option", and every member has the same prior p. The formula then reduces to `R = p / (1 − (1−p)^n)`. With p = 0.3 that gives **0.59 for n = 2 (blocked), 0.46 for n = 3, 0.36 for n = 5 and 0.32 for n = 8**. In other words, pairs basically cannot hide a binding constraint, and groups of 3 or more usually can. If someone has openly said "I'm broke this month", their prior rises to about 0.9 and R jumps above 0.9, so the gate falls back to wider sets and coarser wording.

Five rules close the other leaks the notes identify. **Sealed rounds:** collect DMs before showing any plan, and never revise a shown plan within minutes of one person's DM; batch revisions on a fixed schedule. **Output minimisation:** never publish per-constraint counts ("3 of 4 can make it" is identifying), following private scheduling systems that release only the chosen slot or counts ([Kellermann 2011](https://dl.ifip.org/index.html/db/conf/sec/sec2011/Kellermann11.pdf)). **Stable defaults:** halal-friendly or halal-option venues, MRT-accessible and alcohol-optional by default; a default is caused by no one, so it reveals nothing. **Coarse tiers:** show price tiers, not exact caps. **Explanation whitelist:** only true group-level statements such as "here are 3 options across a few price ranges". The designer has ruled out public lines like "this plan fits everyone", so the whitelist excludes them. When every true explanation would identify someone, the host says less. It never invents a cover story. Randomly restricting option sets is honest only if disclosed in "how planning works", so it is noted as an option and not part of the default.

## Check-ins stay rare, one-tap and ignorable

The bot messages someone privately only when there is a decision-relevant gap: a hard constraint is missing for a shortlisted option, an interest classification on a shortlisted option has low confidence (the one-tap card), a member was excluded (the private partial-plan / opt-out offer), or a late cancel occurred. On top of that, at most **one feedback prompt per person per month**, never on consecutive plans, and non-replies are ignored. Survey evidence supports all three choices. Closed items get **1–2% item non-response vs about 18% for open text**, which is worse on mobile ([Pew 2021](https://www.pewresearch.org/decoded/blog/why-do-some-open-ended-survey-questions-result-in-higher-item-nonresponse-rates-than-others/)). Repeated surveys cut response by **10–22 points**, with back-to-back surveys hurting most ([Porter et al. 2004](https://www.purdue.edu/idata/documents/Porter-et-al-2004-survey-fatigue.pdf)). "Prefer not to respond" is chosen only 1.9–4.8% of the time and separates deliberate from accidental missing data ([Miller & Bacigalupa Albaum 2025](https://www.surveypractice.org/article/143682.pdf)). The post-plan card is one question with options such as *price / too far / timing / work / no transport / not my thing / rather not say*, with optional free text only after a tap. Answers update the member's `ConstraintRecord` defaults (for example nudging `travel_comfort_min` down after repeated "too far"), never reliability, and never the group chat.

## End-to-end pipeline pseudocode

```python
def plan_round(group):
    N = group.members; n = len(N)
    lo, hi = thresholds(n)                       # (0.20,0.30) n=3 … (0.40,0.60) n≥8
    recs = {i: intake.load_constraints(i, group) for i in N}   # typed, no reasons
    sig  = classify_latest_signals(group.chat, N)               # InterestSignal per (i,o)
    for (i, o) in low_confidence(sig): send_one_tap_confirm(i, o)   # private, optional
    O = candidate_options(group, price_tiers=phantom_median_tiers(recs, group.open_budget),
                          defaults=["halal_friendly", "mrt_accessible"])
    T = travel_matrix(N, O, modes={i: "drive" if recs[i].has_car else "pt" for i in N})

    cell = {(i, o): G(recs[i], o, T) * wgm(soft_factors(recs[i], o, T), eps=0.05)
            for i in N for o in O}
    w = {i: 1 + state[i].debt for i in N}
    A = {o: [i for i in N if cell[i, o] >= THETA] for o in O}

    V_inc = {o: V(o, N, cell, sig, w) for o in O}
    inc   = [o for o in O if set(A[o]) == set(N)]
    maj   = [o for o in O if len(A[o]) > n / 2]
    o_maj = max(maj, key=lambda o: V(o, A[o], cell, sig, w))
    o_inc = max(inc, key=V_inc.get) if inc else None

    # dry-spell guard
    starved = [i for i in N if state[i].consecutive_exclusions >= 3]

    if o_inc is None: mode, choice = "majority", o_maj
    else:
        base = V(o_maj, A[o_maj], cell, sig, w)
        cc = (base - V(o_inc, A[o_maj], cell, sig, w)) / base
        if cc < lo or (starved and cc < hi):
            mode, choice = "include", o_inc
        elif cc <= hi:
            split = best_split(o_maj, A[o_maj], N, O, cell, sig, w)   # core for all
            if split and (base - split.V) / base < lo:
                mode, choice = "split", split
            elif any(state[x].debt >= 0.5 or state[x].consecutive_exclusions >= 2
                     for x in set(N) - set(A[o_maj])):
                mode, choice = "include", o_inc
            else: mode, choice = "majority", o_maj
        else: mode, choice = "majority", o_maj

    shortlist = top_k_with(choice, V_inc, k=3)        # chat decides; never one dictated pick
    venue = argmin_J(choice, T, w, lam_spread=0.25)   # debt-weighted meeting point
    release = attribution_gate(shortlist, venue, group.shown_state, priors, tau=0.5)
    host_llm.post(release.option_set, release.templates)   # sees only this
    if mode in ("majority", "split"):
        for x in set(N) - set(A[o_maj]): dm_private_offer(x, partial_or_optout(choice, x))
    return release

def after_plan(group, plan, attendance):
    v = {i: attendance[i] * plan.cell[i] for i in group.members}
    update_debt(group, v, plan)            # quota gap, λ=0.85, effort credits, cap, guards
    update_reliability(group, attendance)  # Beta counts, decay, free passes
    maybe_feedback_card(group)             # ≤1/person/month, not back-to-back
```

## Worked example: five friends, three options, one hidden budget limit

**Members and private records** (only the solver sees them). Starting debts come from earlier plans: A 0.6, E 0.3, others 0. Weights are therefore A 1.6, E 1.3, others 1.0.

| Member | Halal | Comfort C / Limit L | T_comfort | Other |
|---|---|---|---|---|
| A | yes | $40 / $60 | 35 min | — |
| B | no | $60 / $100 | 30 | — |
| C | no | **$25 / $32** | 35 | private low limit |
| D | no | $35 / $50 | 30 | assignment due (s_load 0.8 / 0.6 / 0.7) |
| E | no | $40 / $60 | 40 | lives in the far east |

**Options**: O1 = karaoke + dinner, $42, not halal. O2 = halal café + board games, $26. O3 = bowling + halal food court, $35. **Latest chat signals** (s_io; blank = silent, filled by shrinkage):

| | A | B | C | D | E |
|---|---|---|---|---|---|
| O1 | | 1.0 (suggester) | 0.3 (lukewarm) | 0.9 (yes) | 0.5 (emoji) |
| O2 | 0.7 (asks details) | 0.4 (hedge) | 0.9 (yes) | | 0.3 (lukewarm) |
| O3 | 0.9 (yes) | 0.5 (emoji) | 0.4 (hedge) | | 1.0 (suggester) |

**Cells** (gate × weighted geometric mean of budget, travel, load, time; ε = 0.05, w = 0.25):

| | A | B | C | D | E |
|---|---|---|---|---|---|
| O1 ($42, not halal) | **0** (halal) | 0.95 | **0** (> $32 limit) | 0.82 | 0.76 |
| O2 ($26, halal) | 0.97 | 0.91 | 0.95 | 0.84 | 0.76 (45 min travel → 0.33) |
| O3 ($35, halal) | 0.95 | 0.95 | **0** (> $32 limit) | 0.83 | 0.84 |

**Option scores** (α = 0.5, debt-weighted Fit, θ = 0.35):

| Option | A(o) | Fun(N) | Fit(N) | V inclusive | V majority (its attendees) |
|---|---|---|---|---|---|
| O1 | B, D, E | 0.64 | 0.47 | 0.55 | 0.78 |
| O2 | all 5 | 0.56 | 0.89 | **0.705** | 0.705 |
| O3 | A, B, D, E | 0.66 | 0.75 | 0.70 | **0.81** |

**Scenario 1: include.** `o_maj` = O3 (V = 0.806 for ABDE), and `o_inc` = O2. Valued by ABDE, O2 scores 0.645, so **CC = (0.806 − 0.645) / 0.806 = 20%**, below the 30% lower threshold for n = 5. The solver recommends O2 and shows O2, O3 and a cheaper alternative as the shortlist. The host says nothing about why O1 ranks low. Is the release attributable? Halal reveals nothing, because halal-friendly is the default. The budget limit is the only private constraint that changed the ranking, and with p = 0.3 per member, R = 0.36 < τ, so the release passes. **Debt update** (all attended O2; v̄ = 0.885): A falls to 0.42 (0.85 × 0.6 − 0.09), D rises to 0.05, E rises to **0.48** (0.255 decayed + 0.127 gap + 0.10 travel credit for a trip 20 min over the median), and B and C stay at 0.

**Scenario 2: split plan.** Suppose instead the chat cools on O2: A goes lukewarm (0.3), B says no (0.0), E counter-proposes (0.2). Fun for O2 among ABDE drops to 0.25, V to 0.468, and **CC = (0.806 − 0.468) / 0.806 = 42%**, which is in the middle band. The solver builds a split: a halal hawker dinner (~$15, within C's comfort) for all five, then bowling for ABDE. V_split = 0.806 × 0.95 = 0.766, so **CC_split = 5% < 30%** and the split is adopted. C gets a private DM: "Dinner's at 6:30 at [hawker], bowling after for whoever's up for it — want to join for dinner only?" No one is told why. The group sees "dinner 6:30, bowling 8:00", and joining partly is normal enough that it points at no one in particular. C's utility is v_C = 0.5 × 0.95 = 0.47 against v̄ = 0.81, so C's debt goes 0 → **0.34**. That is a meaningful weight (1.34) for the next two plans, without being a guarantee.

**Meeting point flip.** For the next plan (a café, no hidden constraints), the travel matrix is Bishan (A 30, B 28, C 22, D 28, E 38) vs Paya Lebar (A 36, B 38, C 30, D 35, E 22). With all debts at zero, J(Bishan) = 31.7 and J(Paya Lebar) = 33.0, so Bishan wins: closest to most people. With **E's debt at 0.48** from scenario 1, the weighted means flip to J(Bishan) = 32.5 and J(Paya Lebar) = 32.1. The venue moves east, and E's long trips start being paid back. The crossover happens at an E debt of roughly 0.4.

**Headcount.** All five said an explicit yes, so P(attend) = r. Reliabilities: A 0.88 (new), B 0.95 (six recent shows), C 0.73 (one late cancel past the free passes), D 0.84, E 0.88. E[N] = 4.28, SD = 0.77, **P(N ≥ 4) = 0.85**. For a restaurant where an extra seat is free, book for round(4.28 + 0.38) = 5. For prepaid bowling lanes, book only confirmed payers.

## Conclusion

The most important design decision is not a formula but a wall. Once the group-facing model only ever sees solver output, "without revealing who said what" stops depending on how well an LLM behaves and becomes a property you can test: run the attribution gate on every release and log max R_i. The second insight is that the designer's hand-tuned intuitions largely match formal results. The 30/50 thresholds are the price-of-fairness bounds for n ≈ 5. "Weight = 1 + debt" is perpetual voting. "Effort to attend" is the realised-utility signal that the karma and costly-signalling literature points to as the hard-to-fake currency. Building it as a quota gap with partial reset, slow decay and a cap of 2 keeps the behaviour the designer wants while picking up the guarantees: bounded waiting and no unanimity wipe-out. What the research cannot provide is calibration. No study measures friend-group attendance by chat-message type, Singapore leisure travel tolerance, or what attribution probability friends find acceptable. WIBEZ's first ~200 plan outcomes are the dataset that turns these defaults into fitted values, so log every cell, signal, release and attendance from day one.

## Open decisions and parameters needing calibration

**DEFAULTS pending Shananth's confirmation**

| # | Default chosen | Alternatives | Trade-off |
|---|---|---|---|
| 1 | **Size-scaled thresholds**: 20/30 (n=3), 25/40 (n=4), 30/50 (n=5), 35/55 (n=6–7), 40/60 (n≥8), from PF / max-min POF bounds | Fixed 30/50 for all sizes | Fixed thresholds are simpler to explain, but too generous to one person in a trio (where fairness theoretically costs ≤18–25%) and too strict in groups of 8+ (where it can legitimately cost 42–60%) |
| 2 | **Debt rule**: Perpetual-Quota-style gap with partial reset; cap 2.0; λ = 0.85 (~15% decay per plan) | (a) Perpetual Reset (full reset when catered); (b) Perpetual Consensus (conserved total credit); (c) priority tokens (K per month, spent to up-weight soft preferences) | Reset is simplest and has the tightest proven wait (2n−2) but fails proportionality and wipes debt on unanimous plans. Consensus satisfies all three of Lackner's axioms but is harder to explain. Tokens cap gaming by construction but add a visible mechanic and must never apply to hard constraints |
| 3 | **"Next 2 plans" = strong up-weight**; becomes a guarantee only after 3 consecutive exclusions | Hard guarantee within 2 plans | A hard 2-plan guarantee overrides the majority repeatedly once n ≥ 8 and invites oscillation; the up-weight keeps majority viability |
| 4 | **Attribution gate τ = 0.5** | τ = 0.33 (stricter) or 0.67 (looser) | Stricter blocks most releases in groups of 3 and in groups with strong openly known priors. Looser lets "probably them" inferences through. No user study exists on acceptable τ |

**Unvalidated parameters to calibrate on WIBEZ data**

| Parameter | Default | How to calibrate |
|---|---|---|
| Floor ε | 0.05 | Check whether options with one floored factor are ever chosen/attended |
| Soft-factor weights w_k | 0.25 each; ×2 for "matters most" | Fit to chosen shortlists (conditional logit) |
| Travel curve T_comfort, k | 30 min, 7 | Attendance and "too far" feedback by travel time |
| Budget curve shape | quadratic to 0.3 at L | "Price" feedback vs stretch |
| s_load β, s_time late penalty | 0.4–0.5; 0.6 | Feedback "work/timing" rates |
| Interest weights per signal class | table above | Isotonic fit of attendance on signal class |
| Shrinkage μ, c | 0.5, 1 | Held-out prediction of chosen option |
| α (fun vs fit) | 0.5 | Fit to which shortlisted option groups pick |
| θ (attendable cell) | 0.35 | Attendance rate vs cell value |
| Split coordination penalty λ_parts | 0.05/part | Split-plan satisfaction feedback |
| Middle-band debt trigger | debt ≥ 0.5 or 2 consecutive exclusions | Gini of cumulative v_i over time |
| Unanimity cut-off | cell and s ≥ 0.7 for all | Inspect debt trajectories |
| Effort credit scale | 0.3 max per plan; 10-min dead zone; 30-min span | Whether travel debt actually rotates the venue |
| Anti-gaming flag | ≥3 catered of last 4 + churn ≥2 | Manual review of flagged cases (expect very few) |
| λ_spread (meeting point) | 0.25 | Travel-spread complaints |
| Reliability prior m, k | 0.88, 5 | Method of moments once ~200 outcomes exist |
| Half-life H | 90 days | Max log-likelihood of next-plan attendance |
| Free passes K and window | 2; notes suggest per month, a rolling 90 days may suit WIBEZ's plan frequency better | Watch for strategic use of the passes |
| P(commit given signal) | = s, then calibrated | Platt/isotonic on attendance |
| Attribution priors p_i(c) | designer-set, raised for openly known facts | Conservative; review per constraint type |
| Feedback cadence | ≤1/person/month, never consecutive | Response rate trend |
