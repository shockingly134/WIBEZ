# Judge journey and video handoff — 30 November 2026

Deadline: **1 December, 06:00 Singapore time** (30 November, 14:00 PST), per the [official rules](https://firebasehybridaihackathon.devpost.com/rules). The public YouTube demonstration must be at most three minutes and use English or English subtitles. The prepared cut is 2:55; the actual exported video still needs inspection.

## State and scope

Started from verified `origin/main` **fc17a346aac383cf6cc0160cf5e8f9d0e9089f23**. PRs #28–31 were merged and there were no open PRs at the initial check. Main includes the backend preflight work, plan lifecycle and policy work, and frontend plan screens. Older plans do not establish what currently works.

Implementation is isolated on `codex/judge-ux-script-polish`, in `.local/judge-ux-script-polish`. The original checkout's uncommitted Cloud Run ADC/identity preparation was preserved on its existing branch and is not included here. No remote settings, production database, deployment, merge or paid provider operation was performed. This is a focused last-day pass, not a replacement for the broader release audit or proof that the whole product works.

## Confirmed findings and fixes

Baseline locations below refer to the main revision above, before these fixes. Replacement locations are linked for review.

| Severity | Baseline location and concrete failure | Evidence and implemented fix |
|---|---|---|
| P1 | `apps/mobile/src/components/fit-check.tsx:48–52`: a failed constraints read becomes null budgets/false halal requirement. A successful personal-note model result can then look positive without checking the saved restrictions. | Both API failures were swallowed. [Constraint loading](../../apps/mobile/src/ai/fit-check.ts#L35) now rejects, and the [panel](../../apps/mobile/src/components/fit-check.tsx#L74) gives no verdict and offers retry. Regression distinguishes genuinely empty limits from failed loading; local browser outage/recovery was exercised. |
| P1 | `apps/mobile/src/components/fit-check.tsx:21–24`: generated title/name/area could supply “halal” or “++” evidence; selecting only the minimum price could clear a range whose upper end exceeds the limit. For example, $15–25 against a $20 ceiling. | [Source mapping and price checks](../../apps/mobile/src/ai/fit-check.ts#L27) now exclude generated prose, account for source-stated charges and retain both price bounds. Crossing ranges and missing prices with a budget stay uncertain even if a model says “fits.” Regression cases exercise these failures. This is not certification of dietary suitability or a live venue price. |
| P2 | `apps/mobile/src/lib/session.ts:26–34,95` and `apps/mobile/app/_layout.tsx:17,117`: screens mount while saved credentials are still loading. Refreshing a protected group URL can issue an anonymous first request and leave “Authentication required.” | Reproduced in the local browser before the fix. [Session restoration](../../apps/mobile/src/lib/session.ts#L26) is now shared once, and API credentials wait for it. Tests cover concurrent first requests, failed storage reads and sign-out without resurrecting the stored token. The same group URL refresh succeeded after the fix. The navigator still mounts immediately. |
| P2 | `apps/mobile/src/components/fit-check.tsx:67,109,115,120,126`: no stale-run guard, small close/trigger controls, no invalid-budget feedback, and “Nothing was saved or sent” despite API reads. Closing or switching context could leave an obsolete async result available to update the panel. | [Panel lifecycle and controls](../../apps/mobile/src/components/fit-check.tsx#L37) now invalidate old runs on close, identity, group, option version and unmount; expose retry, labelled budget input and format feedback; use 48px minimum controls and accurate privacy copy. Layout/error/retry were browser-checked. In-flight identity-switch/model cancellation was reviewed statically, not exercised against a real model; invalidation does not cancel an already-started SDK call. |
| P2 | `docs/hackathon/JUDGE-TESTING.md:36,38,44,57–58,78`: promised fixed ranking/badge outcomes, area extraction, wholly local limits/offline operation, and encouraged remote reseeding as a walkthrough step. It also assumed judge credentials and a deployment URL without validation. | [Judge guide](JUDGE-TESTING.md) now follows actual controls and fallback states, separates backend storage from cloud-model inputs, marks hosted access unverified and removes remote reseeding from the judge journey. No particular ranking, live source freshness or successful cloud call is promised by the seed. |

## Video review and changes

The user confirmed that voiceover is not recorded. The [revised script](VIDEO-SCRIPT.md) keeps all five boundary chapters but speaks in concrete actions. Its **294 words** replace the previous 313-word copy; narration, timeline and draft subtitles match. Scene seven now covers source terms, request status and a reviewed bill split, with a visible time cut. Fresh receipt OCR is omitted to reduce recording dependencies; it must not be implied by manual bill entry.

The end card still needs a real public URL. Narration is conditional on genuine matching footage. A configured routing mode, derived ledger source, fixture card or deterministic fit verdict does not prove a successful model call. The [checklist](video/RECORDING-CHECKLIST.md) retains these evidence gates and the [package validation](video/VALIDATION.md) records what was checked.

## Validation

- Mobile unit/regression suite: **46 files, 694 tests passed**, using mocked/native adapters and fixture inputs. Seven regression cases were added: five fit cases and two session-restoration cases. No live model/search call ran.
- Mobile TypeScript check: passed.
- Production Expo web export: passed with synthetic public local configuration, blank provider credentials and dotenv disabled. This validates bundling, not production configuration or hosting.
- Targeted ESLint on changed application/test files: passed with no warnings or errors.
- Disposable local Postgres database: migration 40 and demo seed completed. Existing databases and real user content were not used.
- Local Chrome at desktop width and 390×844: synthetic login → group chat → source-priced private check; crossing-range uncertainty, malformed/valid trial budgets, 48×48 close target, API stopped → no-verdict error → API restored → retry recovery, and saved-session group URL refresh. The private device note was empty: these are code/API/UI checks, not Nano validation. Temporary viewport override was reset.
- Script package: ten contiguous scenes, five chapters, 175 seconds; 294 words consistent across four files; 25 monotonic draft cues, at most two 42-character lines each, all at least one second; checked local links. Subtitle timing is provisional until human audio exists.

API/core code was not changed in this pass; their full suites, container build, hosted Firebase authentication, migrations against production, Cloud Run startup and live AI/OCR were not rerun or certified here.

## Smallest remaining path tonight

1. **Agree the cut now (Chetan + Shan):** use the revised 2:55 script and one synthetic group. Freeze additional features. If booking review cannot be captured, revise its shot and narration honestly before recording.
2. **Shan:** rehearse the exact UI path on the Nano-ready computer; capture real local drafting/personal-note inference, cloud venue generation, held-option reuse, manual fallback and current ledger rows. Retain source evidence separately without credentials or private content. App Check success on 26 November is useful prior evidence, not proof of the full journey.
3. **Chetan:** verify the intended hosted frontend/API URLs, reachable database, migrations, scheduler/worker arrangement, CORS, approved `wibezhackathon` identity and private judge access. Cloud Run identity/ADC preparation remains separate existing work. This pass did not inspect or alter current cloud state; anything already completed needs a current hosted smoke-test result. Deployment requires separate explicit authorization.
4. **Together:** test public sign-in and the core planning journey from a fresh browser profile. Ensure normal users can actually reach the demonstrated result. If hosting/access is still blocked, establish that before polishing more screens; a local fixture run is not a substitute.
5. **Record and submit with buffer:** record human voice/founder clips, align captions, export and watch the whole film, check the public YouTube video signed out, fill actual URLs/access instructions, disclose pre-existing versus hackathon work, and finish submission before 06:00. Preparing documents does not perform any of these steps.

Suggested message to Shan:

> I tightened the script to 294 words / 2:55 and focused the last UI fixes on private-fit reliability and refresh/retry states. Please use the revised script/checklist and one group story. Prioritise real Nano drafting + personal-note fit, cloud venue generation, Show more reuse, manual fallback and the refreshed ledger. The bill scene now uses a reviewed split; no fresh OCR claim. Let's freeze features, verify the hosted judge journey, then record and leave time to export, upload and test the submission links.
