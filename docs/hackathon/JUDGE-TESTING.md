# WIBEZ: testing notes for judges

WIBEZ helps friends in Singapore choose an outing together. The demonstrated planning flow uses Firebase AI Logic hybrid inference: private model tasks run with Gemini Nano on a supported device; public research can use cloud Gemini.

**Publication status, 30 November:** a hosted URL and production judge login have not been verified in this pass. Replace the fields below only after an external browser test. Local fixture validation does not establish hosted readiness.

- **Live app:** pending verified public URL.
- **Judge access:** supply a tested account and instructions privately through the submission. Do not put its password in this repository.
- **Code:** this repository, Apache 2.0.
- **Browser:** use a compatible desktop Chrome installation for on-device AI. Follow the app's availability/setup message. If Nano is unsupported or unavailable, private drafting remains manual; it does not fall back to cloud AI. Native AI support is not claimed.

## Short judge journey

1. Sign in and complete or skip the first-run planning questions. Open **Chats → Kallang Saturday crew** if the prepared demo data is present.
2. Open **Plan something → Draft from chat**. On a Nano-ready computer, review the extracted activity, dates, headcount and budget. Area is chosen manually. If private AI is unavailable, fill in the form directly.
3. Review the public description, then request options. Open **View details** to inspect source evidence. Compare and vote in the group chat. Venue information is dated evidence, not a guarantee of current availability or price.
4. Tap **Would this work for me?**. The app fetches your saved constraints from WIBEZ and checks price/dietary evidence in code. A device-local personal note can additionally be checked with Nano. A budget-only result does not prove model inference. Missing evidence can produce **Can't tell yet**; a failed constraints read offers **Try again**.
5. If held alternatives exist, **Show more** reveals options already fetched. **Try a different budget** reruns code locally without changing your saved limit. Neither action promises a positive fit.
6. Where available, review the booking terms and source quotes before creating a request. A request is not a confirmed venue booking. A reviewed sample bill can demonstrate assigning shares; no payment is required.
7. Reopen **You → What left your device** after actions. Inspect individual task routes and declared fields. The ledger is a local snapshot of hybrid-task metadata, not a complete network or billing audit.

The local demo seed contains fictional people and conversations, dated source-backed venue examples and AI illustrations. Never describe it as real private chat, fresh retrieval or a completed booking. The second climbing group is useful for comparison, but a particular ranking or “Best fit” badge is not a guaranteed judge step.

## Task routing and privacy

| Task | Policy | What to verify |
|---|---|---|
| Draft from chat | `only_on_device` | Model input stays out of cloud AI. Chat is already stored on the WIBEZ backend and must be fetched first. |
| Personal-note fit check | `only_on_device` | Saved structured limits come from WIBEZ; the private note remains on the device. Only the individual sees the result. |
| Short public share note | `prefer_on_device` | The task can fall back to cloud. Check the observed source before labelling it. |
| Public venue options | `prefer_in_cloud`, or `only_in_cloud` above the character budget | Reviewed public plan fields and retrieved evidence; not raw group chat. |
| Refinement / booking review | `only_in_cloud` | Source-grounded public inputs; human review still required. |

Cloud field selection is not a general personal-data redactor: review free text before sending. The separate general W Assistant uses a different provider/context path and is outside this hybrid demonstration. A local task still needs surrounding WIBEZ API reads; do not claim the entire app works offline.

## If something is unavailable

- Use the manual planning form if Nano is absent, downloading, switched off or returns unusable output. A local fit check may still show only deterministic price/dietary checks.
- An API/network failure is not an empty set of private limits. Retry after restoring the connection.
- Cloud tasks need configured Firebase AI Logic/App Check and connectivity. Fixtures do not prove either works live.
- A configured mode or ledger badge alone is not proof of execution location. The SDK wrapper can derive the displayed source from the selected mode when the response omits it; corroborate successful inference with runtime evidence.

## Operator preparation (not judge actions)

Use [the recording checklist](video/RECORDING-CHECKLIST.md) to capture genuine local/cloud evidence and [the release handoff](JUDGE-POLISH-2026-11-30.md) for this pass's results and remaining gates. Seed only a deliberately isolated demo database after reviewing the seed instructions; do not reset a hosted database as part of a judge walkthrough.

Before submission, test the actual public URL and judge sign-in from a separate browser profile, confirm source links and request states, and verify the public video while signed out. This document does not certify those checks complete.
