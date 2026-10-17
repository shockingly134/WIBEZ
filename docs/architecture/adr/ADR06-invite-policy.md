# ADR06 — Invite expiry, capacity, rejoin and preview

**Status:** proposed, and implemented as the decision tree's conservative default. Awaiting Shan's review, and team review of the access semantics.
**Owner:** Goks. **Consulted:** Naresh (routes), Shan (join page states).
**Stories:** TEAM-DECISION-TREES §5; US04, US08–US11.

## Question

When does an invite link admit someone? How are the last slot and repeat taps handled? And can a member who was removed come back through a link?

## Current behaviour (verified, kept)

- **Tokens.** 9 random bytes, base64url (72 bits). Defaults: 14-day expiry, 20 uses. Owners and admins can mint, list and revoke links.
- **Public preview.** `GET /invites/:token` shows only the group's name, avatar, neighbourhood and member count, plus whether the link works and why not (`invite_revoked`, `invite_expired`, `invite_exhausted`, `group_archived`). The preview is advisory.
- **Acceptance is authoritative.** It locks the group and then the invite, and rechecks expiry, capacity, revocation and archive inside that transaction. The last slot admits exactly one person.
- **Repeat accepts are idempotent.** An active member re-accepting gets their existing role back and does not consume a use.
- **Blocks.** A user with a block relationship to any active member cannot join.
- **Removal side effects.** Removing someone also revokes the invites *they* created.

## Gap found

Removal and leaving both only set `left_at`. Acceptance reactivated any former member through any live link, including one minted before they were removed. The decision tree says a removed member "must not silently regain membership under a reusable invite without the accepted rejoin policy".

## Decision

- **Record removals.** `group_members.removed_at` and `removed_by` are set when an owner or admin removes someone. They are distinct from a voluntary `left_at`, and a removal always records who did it (migration 0017 checks).
- **Re-invitation must be deliberate.** A removed member is admitted only by an invite **created after** their removal; the comparison is done in SQL at microsecond precision. A pre-removal link returns 403 `removed_member_needs_new_invite` and does not consume a use. Rejoining clears the removal record.
- **Voluntary leavers are unaffected.** Someone who left can rejoin through any valid link.

This is the simplest reversible policy that keeps the group's consent explicit: an owner or admin has to act after the removal to let the person back in.

## Not decided here

- **Role on rejoin.** Today it is always `member`. Restoring a previous admin role is not supported, intentionally.
- **Targeted invites.** Links bearing an expiry and use cap are the only mechanism. Per-person invites, and "this link admits anyone except X", are out of scope.
- **Invite-domain and native handoff.** These are Satwik (domain/app links) and Shan (screens), tracked in B16.

## Acceptance tests

`apps/api/src/__tests__/invites.test.ts`: existing expiry, revoked, exhausted, archived and idempotent cases, plus "rejoining after removal" (removal recorded; pre-removal link refused without burning a use; post-removal link admits and clears the record; voluntary leaver unaffected). The last-slot race is covered in `groups-chat-regressions.test.ts`.

## Revisit when

Users ask for removed-member appeals, or targeted invites are built.
