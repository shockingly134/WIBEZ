# Cloud Run identity and production preparation

Prepared 28 November; refreshed 30 November 2026 on `codex/cloud-run-adc-release` from current main. PR28 and PR32 are merged. Historical test results below retain their original scope.
Cloud Run service identity was explicitly selected by the owner. No deployed
service, IAM binding, secret version or Firebase setting was changed.

## Keyless Firebase Admin

For Cloud Run, use Application Default Credentials from an attached,
user-managed service account. The API now supports an explicit
`FIREBASE_AUTH_CREDENTIAL_MODE=adc` with `FIREBASE_PROJECT_ID=wibezhackathon`.
The SDK still runs `verifyIdToken(token, true)` for signature/project/expiry,
revocation and disabled-user checks. WIBEZ identity linking and roles are
unchanged. No custom token minting or Firebase user mutation was added.

`certificate` is the backward-compatible default for existing installations.
It still requires the complete matching project/email/key. Incomplete
certificates and unknown modes never fall back to ambient ADC. ADC mode
refuses legacy Firebase email/key values, preventing accidental mixed config.
The release preflight also rejects a credentials-file override for Cloud Run.

`FIREBASE_RUNTIME_SERVICE_ACCOUNT` is a non-secret declaration used by preflight,
not an SDK credential or a Cloud Run identity selector. It does not attach or
create anything. Proposed name:
`wibez-api@wibezhackathon.iam.gserviceaccount.com`.
The read-only IAM follow-up confirmed this proposed account does **not** exist
yet; no Cloud Run service exists to attach it to.

## Files prepared locally

The ignored directory `.local/release-wibezhackathon/` contains a private
`production.env` snapshot and separate raw `secrets/AUTH_SECRET` and
`secrets/JOBS_TOKEN` files. These two independent 48-byte random secrets were
generated locally, with files mode 0600 and directories mode 0700. Values were
not printed, committed or uploaded. Existing files are preserved on rerun.
The root development `.env` and its old project credentials were untouched.

The private snapshot selects the agreed project and ADC, explicitly clears
legacy certificate/file overrides, disables development/fixture access and
optional providers, and sets the Tavily budget to zero. It leaves DATABASE_URL
and CORS_ORIGINS blank. It is preparation, **not a working production env**.
Do not paste or send the private files in chat, email, screenshots or a PR.

The public [non-secret template](../deploy/cloud-run-api.env.yaml.example)
contains no generated secrets. Auth, Scheduler and DB values belong in Secret
Manager references when release configuration is actually authorized. Grant
the runtime principal access only to its named secrets. No secrets have been
created in Secret Manager, and no existing secret has been rotated.

The prepared snapshot's offline preflight passes project/mode checks, secret
length/separation, no-legacy-key/no-file checks and safe flags/budget. Its only
blocking failures are the intentionally blank database URL and CORS list.
Warnings explicitly retain unverified IAM/attachment, disabled suggestions and
live acceptance. This does not prove a principal exists or can use Firebase.

## Remaining owner decisions and access

1. Firebase console initially showed a terms prompt; the page later became
   accessible without the assistant accepting it. The target project service
   account `firebase-adminsdk-fbsvc@wibezhackathon.iam.gserviceaccount.com` was
   visibly confirmed. No key was generated/downloaded. The project displayed
   the no-cost Spark plan; billing readiness for Cloud Run remains unverified.
   The owner subsequently accepted the separate Google Cloud Terms of Service,
   allowing the read-only IAM follow-up below. The assistant accepted no terms.
2. The official Firebase CLI version check completed, but `login:list` found
   zero cached accounts. No login was attempted. Google Cloud CLI is absent.
   IAM roles/service-account inventory and the empty Cloud Run service list
   were then inspected through the signed-in browser. Secret Manager and
   billing readiness remain unverified. No billing change was made or authorized.
3. The proposed runtime account is absent. Shan's owner account can review
   creation and the required IAM grants. For this API's revocation/
   disabled-user lookup, `firebaseauth.users.get` is the relevant Firebase
   permission. `roles/firebaseauth.viewer` is a predefined read-only option;
   confirm the actual minimum permissions with a staged token check. Do not
   grant Owner, Editor or Firebase Admin just to make verification work.
4. Any service-account creation or IAM/secret-access grant must be reviewed as
   a concrete change with the owner before execution. No private key is needed
   for the Cloud Run path. Keep deployer identity separate; deployment needs
   permission to attach the runtime account, not a downloaded runtime key.
5. Public URLs and the managed PostgreSQL target are deferred by the owner.
   Firebase Hosting's project domain is a possible frontend destination, not
   proof a site is deployed. Confirm the actual origin before setting CORS.
   Prefer the team's existing approved managed PostgreSQL target if available;
   no new database or paid resource was provisioned.
6. Keep suggestions disabled and cap zero until the dedicated Tavily key,
   actual allowance and intended Gemini project controls are accepted. Then
   enable the agreed feature flags/cap explicitly. No live AI/retrieval calls
   were made to validate this preparation.

## Read-only service-account and IAM follow-up

Observed on 28 November in the `wibezhackathon` Google Cloud console:

| Check | Observed result | Consequence |
| --- | --- | --- |
| Service-account inventory | One listed account: `firebase-adminsdk-fbsvc@wibezhackathon.iam.gserviceaccount.com`, enabled, **No keys**. The proposed `wibez-api` account is absent. | No key generation/download is necessary. A dedicated runtime account still needs creation. |
| Chetan's project role | **Editor (Legacy)**. IAM Grant access and Edit principal controls disabled for the current login. | Do not assume this login can grant runtime/deployer permissions. Ask the project owner to make the reviewed IAM changes. |
| Shan's project role | **Owner (Legacy)**. | Shan is the visible project owner who can arrange setup; Chetan need not be made Owner. |
| Existing Firebase account roles | Firebase Admin SDK Administrator Service Agent, Firebase App Check Admin, Firebase Authentication Admin, Service Account Token Creator. | This is broader than the API's token-verification needs. Leave it unchanged and use a dedicated runtime identity. |
| Cloud Run service list | Empty; the UI says Create service would enable the Cloud Run Admin API. No create/deploy control was used. | No runtime attachment exists to check. API enablement, billing and deployment remain separate owner-authorized steps. |

This was a visible-console inventory, not an exhaustive effective-access or
organization-policy analysis. Google-provided role grants were hidden by the
default IAM filter; no claim is made about every service agent. No keys,
tokens, secret payloads or environment values were opened or copied.

Concrete proposed owner setup, **not executed**:

1. Create user-managed account `wibez-api` in `wibezhackathon` if still absent.
2. Grant it `roles/firebaseauth.viewer` on this project for the current
   revocation/disabled-user read path (`firebaseauth.users.get`). This role is
   not permission to create/update Firebase users or revoke their sessions.
   Validate it with a staged real token before enabling Bearer sign-in.
3. Give Chetan's deployment identity `roles/iam.serviceAccountUser` **on this
   account only** so it can be attached at a later authorized deployment.
   This supplies `iam.serviceAccounts.actAs`; it does not replace Cloud Run
   deployment/build permissions or constitute deployment approval.
4. Once named secrets are created through the approved process, grant the
   runtime identity Secret Manager Secret Accessor only on its required
   DB/auth/Scheduler secrets (and Tavily if enabled), not across the project.
   Secret creation, payload upload and grants have not occurred.
5. Keep Firebase Admin SDK's existing account and roles unchanged. Do not
   generate a private key, grant the runtime Owner/Editor/Auth Admin/Token
   Creator, or grant Chetan Owner merely to complete this setup.

Runtime attachment must happen as part of a separately authorized Cloud Run
deployment. The local declaration and ADC code do not configure IAM.

## Checks

- Credential selection and preflight unit tests cover explicit ADC, complete
  certificates, mixed/incomplete/invalid modes and value-redacted failures.
- API regressions mock Firebase's credential/token boundary and use isolated
  local Postgres; they do not validate a real metadata identity or IAM grant.
- Final API suite: **852 passed, 5 existing TODOs across 64 files**, including
  24 credential-mode/preflight unit cases. Firebase initialization/token calls
  were mocked; the DB was an isolated local PostgreSQL cluster.
- All workspace typechecks, API build and whitespace checks passed. Private
  file mode/Git exclusion and local documentation links were verified without
  printing secret values. The audit database cluster was stopped afterward.
- A new local Docker build could not run because its daemon was no longer
  available. The earlier PR28 container results do not prove this new ADC
  branch's image or a real Cloud Run metadata identity has been validated.
- Firebase CLI **15.37.0** was available; its read-only cached-account check
  returned zero. No token, credential file or account output was printed.

## Official references

- [Firebase Admin setup](https://firebase.google.com/docs/admin/setup/): ADC is
  recommended in Google environments, including Cloud Run.
- [Cloud Run service identity](https://docs.cloud.google.com/run/docs/securing/service-identity):
  a user-managed runtime service account is recommended; its IAM permissions
  determine which APIs it can access.
- [Firebase Auth roles](https://docs.cloud.google.com/iam/docs/roles-permissions/firebaseauth):
  the viewer role includes `firebaseauth.users.get`.
- [Attaching a runtime identity](https://docs.cloud.google.com/run/docs/configuring/services/service-identity):
  the deployer needs Service Account User on the selected runtime account.
- [Secret access controls](https://docs.cloud.google.com/secret-manager/docs/access-control):
  scope secret access to the runtime principal and intended secrets.

## 30 November release handoff

The ADC implementation is now prepared separately for review against current main. The original dirty checkout and private configuration files remain untouched. No secret files are included in this PR.

### Chetan — remaining configuration and verification

1. Select the managed PostgreSQL target and actual frontend/API public destinations. The prepared snapshot intentionally has no database URL or CORS origin; placeholders must not be treated as deployable values.
2. Arrange named DB/auth/Scheduler secret references through the approved owner process. Do not paste payloads into GitHub or chat. Keep separate staging and production values.
3. After review/merge, run `pnpm release:check --no-local-env` in the intended injected environment. Use explicit ADC mode and the actual attached runtime identity, clear legacy certificate/file overrides, and keep dev auth/fixtures off.
4. Agree a Tavily key/allowance/cap before enabling suggestions. Zero cap/disabled suggestions is a safe bootstrap, not a working live search demonstration. Browser Gemini needs its own project controls.
5. Request deployment separately. Before traffic, establish backup/restore and rollback references, apply/verify migrations once, configure protected Scheduler ticks, then verify health/readiness, schema, hosted auth, exact-origin CORS, email/invite links and a synthetic two-member planning flow. Live providers require explicit authorization under the current constraints.

### Shan / project owner — infrastructure and frontend

1. Review Cloud Run API/billing readiness in `wibezhackathon`. The 30 November console still showed no Cloud Run service and setup requiring API enablement. No API or billing settings were changed.
2. Create the proposed user-managed `wibez-api` identity if still absent. Review `roles/firebaseauth.viewer` for the revocation/disabled-user lookup, deployer `roles/iam.serviceAccountUser` scoped to that identity, and Secret Accessor scoped to required named secrets. No grants are made by this code; do not grant broad Owner/Editor just to unblock deployment.
3. Attach that identity at the separately authorized deployment. `FIREBASE_RUNTIME_SERVICE_ACCOUNT` is a preflight declaration, not attachment. Validate actual metadata credentials and a real staged token afterward.
4. Supply the actual frontend origin; build with the matching API/continuation URLs and App Check public configuration. Verify the complete hosted sign-in/refresh/sign-out path. Current supported WIBEZ session login must not be described as a completed Firebase Bearer lifecycle.
5. Keep the film aligned with the chosen release revision. PR33 is a separate lifecycle/migration scope decision, not included here. Add genuine Nano/cloud footage and human narration to the prepared scenes, then verify exported duration and public playback.

No deploy, IAM change, provider call or secret upload is authorized or performed by preparing this PR. These remaining external inputs cannot safely be invented in code.
