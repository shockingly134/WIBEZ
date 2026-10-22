# ADR05 — Chat history access and membership revocation

**Status:** proposed. Records current behaviour as the policy; awaiting Naresh's review.
**Owner:** Goks. **Consulted:** Naresh (chat routes), Satwik (host context).
**Supersedes:** the Firestore-mirror framing in TEAM-DECISION-TREES §4. Chat is now the authenticated PostgreSQL API, so there is no mirror, outbox or propagation delay to bound.

## Question

Who can read a group's chat history? How fast does removal take effect? What must the AI host's context follow?

## Decision

- **Postgres is the only authority.** Every chat route checks active membership (`left_at IS NULL`) on every request. Platform admins are not implicitly members (B47).
- **Revocation is immediate on the next request.** Once membership ends, the very next poll, send, edit, reaction or history page is refused. There is no mirror to lag.
- **New members see full history.** Joining gives access to the group's whole chat, which matches how friend groups use group chats today. Deleted messages are tombstoned for everyone, and blocked authors are filtered per viewer.
- **The host follows the same rule as a reader.** A host run reads only messages up to its `context_cutoff`, only in its own group, and only while its requester is an active member. Publication rechecks membership: a run whose requester left is `cancelled` (migration 0017). Context must also exclude deleted messages and messages from authors blocked by the requester (Satwik / Naresh, when the host is built).
- **Archived groups stay readable to members and accept no new chat** (database guard P0014).

## Limits stated plainly

- Messages already downloaded to a device cannot be retracted. Removal stops *new* access only.
- Polling runs about every three seconds; it is not a push subscription and makes no realtime claim.
- A removed member's own past messages stay in the chat (see the export's `retained_after_deletion` for the deletion equivalent).

## Acceptance tests

`groups-chat-regressions.test.ts` covers removed-member access, nonmember admin writes, archived writes and blocked content. `host-runs.test.ts` › "cancels when the person who asked has left the group" covers the host rule.

## Revisit when

A post-join-only history mode is requested, or chat moves to a push transport, which would reintroduce a propagation window.
