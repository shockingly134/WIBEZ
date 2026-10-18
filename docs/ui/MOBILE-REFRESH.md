# WIBEZ mobile interface refresh

Implemented in `/Users/shananth/Documents/WIBEZ`, on `feat/v2-queue-and-console`.

## Direction

The supplied references guide the hierarchy: expressive activity discovery, a message-led chat list, and a purple/yellow wallet card. The app preserves its own WIBEZ mark and pink accent, adds violet selection states, and supports both light and dark appearances. Motion uses React Native spring feedback, haptics, short entrance transitions, and existing Lottie scenes. System reduced-motion settings suppress functional motion and looping illustrations.

## Flows

- Opening a group enters its message thread. The compact horizontal strip exposes every active plan, with a separate new-plan action. It does not choose a plan to overwrite.
- Tapping the group header opens the group profile. Members, invites, group money, plan history, and settings live there. Group owners and admins can edit name, neighbourhood, and photo URL; the API remains responsible for authorization.
- Explore uses actual open events, Singapore dates, activity filters, existing groups, and universal search. Empty and failed states are explicit. Prices, distances, attendance, and availability are never fabricated.
- Wallet aggregates balances from the member's currently accessible groups, including archived memberships. Amounts owed and owing stay separate across groups. Failed group loads hide aggregate amounts and identify partial history.
- Wallet history distinguishes expense shares, claimed transfers, confirmed transfers, disputed transfers, and cancelled transfers. It is an expense ledger, not a bank statement or stored-value balance.
- A personal PayNow QR requires saved payout details and an explicit positive SGD amount. The QR contains the payout proxy, which the interface discloses before display. QR generation does not initiate a payment or confirm receipt. Bank registration of the proxy still needs confirmation by the user.

## Verification scope

Mobile TypeScript and ESLint checks, pure amount/aggregation/QR tests, and Expo web interaction checks cover this refresh. Physical iOS/Android devices, large system text settings, and bank-app QR scanning remain device acceptance checks. Existing backend AI planning and banking integrations are not completed by this visual refresh.

## Explore event reference refresh

- Compact Singapore header, search, date/category filters, and separate upcoming/past listings replace the promotional hero.
- Event cards use uploaded photos with a legibility scrim; missing/failed images use a gradient activity illustration. No venue photos, prices, distances, or locations are invented.
- The centre Explore tab uses the supplied purple W/infinity/sparkle artwork on transparency inside a 58px circle. Other icons remain 23px. Selection springs once and respects reduced motion.
- Event detail exposes Singapore date/time, location map search when provided, host, attendees (including the host), description and comments. Join/withdraw/host conversion use the existing API, with pending/error/closed states.
- Attendance regression coverage checks host deduplication, interested-only exclusion, full-event withdrawal, host conversion, closed past/converted events, unlimited capacity and missing identity.
- Verified in the Expo web preview at phone width. Physical iOS/Android animation, keyboard and haptic checks remain outstanding. Existing seeded events have no uploaded photos and are in the past.

## Unified Explore and reference card layout

Explore now keeps one feed with a Singapore date strip, previous/next week navigation, search, activity filters and a filter panel for joined/hosted, upcoming, completed, interest matches and saved neighbourhood. The API supplies viewer attendance and hosting flags and includes joined history; timestamp/ID pagination handles events created at the same instant. Suggestions currently match profile interests and neighbourhood; they do not invoke an AI model.

When no primary events match and the view filter is All, real past public community events appear as a clearly labelled archive with the same large artwork/photo card layout. Archive entries do not become joined events and retain closed attendance in event detail. Uploaded images are used when available; missing images retain the reference's gradient activity illustration. The Explore navigation artwork has no surrounding circle or visible label.

Verified: 28 feed API tests, 9 attendance/Explore unit tests, mobile/API typechecks and changed mobile file lint. Phone-width web checks cover calendar, filtering, archive cards and the enlarged logo. No seeded event dates or attendance were changed.

## Photo feed, stories, and people

- Feed now leads with large photo cards. Existing text-only posts receive an activity illustration; the app does not invent photos. Author, likes, comments, sharing, and post detail remain usable. The Add menu opens photo post, story, or open event creation.
- The composer opens the phone's photo library, previews/crops an image, checks its format and 1 MB size, and uploads it when the user publishes. Events now accept an explicit future Singapore date and time. Community posts, including posts tagged with a group, are public.
- Stories show as a horizontal rail and remain visible for 24 hours after publication. Members can manually advance and remove their own story. Stories and photos use database storage for this beta; production needs object storage, image resizing and orphan cleanup.
- People can follow public profiles. A separate connection request requires the recipient to accept; either side can remove the connection. Search, suggestions, followers, following, and request management use stored data. Blocking removes and hides these relationships.
- The You page has a photo grid, actual follower/post counts, suggested people, activity history and a Wibez meter fixed above its scroll area. Other member profiles also keep the meter visible. No follower, post or attendance counts are fabricated.
- Migration `0015_social.sql` adds follows, requests, stories and uploads and was applied to the existing development database without a reset. Registration/authentication settings were not changed. Native builds need the `expo-image-picker` plugin rebuilt.

Verification: 66 API integration tests passed across feed, social, safety and profile; 58 mobile tests passed; mobile/API TypeScript, changed mobile ESLint and `git diff --check` passed. The current browser security policy blocks opening the local Expo preview, so this last layout revision and the photo chooser still need a phone/device visual check. No real account photo was published during verification.
