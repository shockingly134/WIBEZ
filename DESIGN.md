# Electric WIBEZ

The approved direction strengthens WIBEZ's existing violet, coral and cyan identity across its Expo app and browser preview. These are task-oriented surfaces: conversation and event content lead, controls remain familiar, and motion acknowledges an action or assistant state.

## Color and type

- Violet means navigation and selection. Solid selected filters use `onViolet`; softer navigation containers use violet text.
- Coral means a primary action, including creating a group or event, posting and sending a group message.
- Cyan belongs to assistant input and voice feedback. Semantic success, warning and error colors retain their meanings.
- Light uses a pale lavender canvas and white surfaces. Dark uses an ink canvas and distinct violet-neutral surface levels. Both follow the existing appearance setting.
- System type remains appropriate to native iOS and Android. Display titles are 36 points, section titles 24, body text 16; system font scaling remains enabled. Transaction amounts use tabular numerals.
- The rounded W and voice ribbons remain the assistant's signature. Its empty screen stays concise.
- The assistant page uses the approved cyan–blue–violet backdrop: broad static color fields behind the W, fading into a darker composer and navigation. Light appearance uses a pale counterpart. Message surfaces stay opaque for readable conversation; the W artwork and existing voice animation are unchanged by the background treatment.
- Chats, Explore, Wallet, You and screens built with the shared `Screen` container use the same full-width canvas. Content retains its existing reading width; cards, financial summaries, filters and navigation retain their surface colors. Each SVG canvas has unique gradient IDs so mounted tab screens cannot reference one another's definitions.

## Adaptation

Layouts follow window width and font scale, including resizing and split-screen windows.

- Compact windows retain five bottom destinations, single-column content and horizontal filter/calendar rails.
- From 740 points of available content width, Explore uses two event columns and Wallet places balances/actions beside transaction activity.
- From 1000 points of window width, navigation becomes a 224-point rail. The assistant destination is named in that rail; its larger standalone mark remains in the phone dock.
- Short landscape windows on Android and web use an 88-point icon rail to preserve content height. iPhone keeps its bottom navigation, compacted to icons in short windows. All destinations retain their accessible names.
- From 900 points of remaining content width, Chats gains a live plans panel and Profile separates identity from activity content.
- Large font scales collapse multi-column content and preserve labeled navigation. Main app content is capped at 1180 points; assistant conversation and settings retain narrower reading widths.
- Orientation is unlocked and iPad support enabled. Native changes require a new build.

## Interaction and verification

### Motion thesis

The rounded W is the focal moment: a 240ms settle acknowledges changes between ready, thinking, listening and speaking without hiding the assistant or moving its controls. Existing microphone amplitude and speech-boundary ribbons remain the voice feedback. Tab changes crossfade over 180ms; newly selected controls settle over 180ms, while presses keep their interruptible spring response. Content and hit areas retain their layout. No additional perpetual decoration or dependencies are introduced. Lottie and skeleton loops pause when the app or browser tab is backgrounded. Reduce Motion removes the new spatial effects and tab transitions, retaining selected colors and readable status labels.

The approved Fluid Chats + expressive-motion pass extends this with 220ms directional tab shifts, 150ms surface feedback on chat/event/transaction rows and shared buttons (110ms release), and inline latest-plan previews. Preview chevrons rotate over 180ms; expanded details use the existing brief reveal. Plan details load only on demand from the authenticated API; unread and vote state are untouched. Cards lift by two points without moving their hit targets. Reduce Motion keeps the surface tint and disclosure state while removing lift, rotation and directional navigation. No new perpetual animation or rendering dependency is added.

Keep existing spring press feedback and respect reduced motion. Preserve accessible action names, safe areas, back gestures and all existing financial and privacy disclosures. Keyboard focus, text selection, caret and scrollbars follow the palette in the browser preview.

Browser size checks provide evidence for the web preview. Native appearance, keyboard, large text, gestures and hardware performance still require device or simulator acceptance testing; do not describe browser checks as native testing.

### Wallet

Wallet, expense details and the Details → Split → Review composer retain the established Electric WIBEZ world: native system type, font scaling, tabular money figures, violet selection, coral primary actions, existing surface steps and shared controls. Balances and recent activity lead the wallet; spending and saved work remain secondary. One expense detail page holds shares, inline correction history and the uploader's private receipt. Progressive disclosure keeps advanced splits and saved options available without adding them to the initial form. No design tokens changed in this pass.

Browser review on 16 November 2026 covered Wallet, expense Details, Split and Review at 390×844. The observed S$90 expense split among three people showed S$30 each and S$60 owed to its payer. Wallet also passed browser review at 1280×900 in light and dark themes. Native camera, files, keyboard, large-text and hosted-payment return acceptance remain pending.

## Verification record — 21 October 2026

The browser preview was reviewed at 375×812, 820×1180, 1440×1000 and 844×390. Checks covered the five main destinations, light and dark appearance, the event grid, wider wallet and profile layouts, group plans, an empty chat search and the settle-up chooser. The checked pages had no document-level horizontal overflow. A compact-wallet overlap and an oversized floating-action hit area found during review were corrected. The assistant's empty canvas space was reduced so its four shortcuts fit above the composer on a small phone.

Twenty-eight primary text-color pairs in the two palettes pass 4.5:1 contrast; the lowest checked ratio is 4.65:1. This is a token-pair check, not a certification of every image overlay or legacy screen. Shared touchable controls have a 48-point minimum target and browser keyboard focus follows the palette.

The mobile helper and animation suite passed 79 tests. TypeScript and lint passed with eight pre-existing lint warnings. Expo exported web, iOS and Android bundles. Native simulator tooling was unavailable; tablet enablement and orientation changes require a new native build and device acceptance testing.

The animation pass passed the same 79 tests, TypeScript, changed-file lint and web/iOS/Android exports. Browser checks covered repeated Explore filter selection, tab handoffs, keyboard focus and assistant layouts at 375×812 and 1440×1000, with no document-level horizontal overflow. Background and route-focus guards pause decorative loops; reduced-motion handling was reviewed in code, without changing the user's OS preference. Live assistant reply and spoken-state acceptance remain pending provider configuration, and native performance remains unmeasured. Browser logs also contain an existing unexpected-text-node warning that was not resolved by this motion pass.

## Fluid Chats verification — 22 October 2026

TypeScript, changed-file lint, the existing 79 tests and web/iOS/Android exports passed. Browser checks verified repeated inline-preview toggles, Return-key activation, authenticated detail loading, navigation to the matching plan, and direct chat access to messages. Layouts were checked at 375×812 and 1440×1000 with no document-level horizontal overflow. All five main destinations remained navigable. Proposed time options are labeled as proposals. Native device performance and OS Reduce Motion acceptance still require device testing; this pass adds no provider calls, payments or vote mutations.

### Plan preview typography

The typeset pass retains the native system family and font scaling. Preview headings use 21/28 at weight 700; descriptions 15/23; fact values 16/24; labels 13/24; supporting notes 13/20. Budget amounts use tabular numerals, 18/25 at weight 600. Place, proposed time and budget align in separate fact rows, stacking when font scale reaches 1.4. Description and fact measure is capped at 560 points; titles wrap naturally without manual breaks. The existing three-line description preview remains, with full details available through the plan action.

TypeScript and changed-file lint passed. The rendered desktop preview confirmed the 21px/28px heading and a 560px reading measure, with no document overflow at 1280px. The separate preview tab did not respond to the browser's viewport override, so this pass does not claim a fresh narrow-screen or native large-text check. Impeccable's mechanical type detector was unavailable because its local engine was not installed; typography was reviewed through source and rendered evidence.

### People layout

People follows a single task path: introduction, search, section tabs, then person rows. The centered column is capped at 880 points with 20-point phone gutters and 32-point wider gutters. Identity and context sit together beside a 48-point avatar; the follow action aligns at the opposite edge. Rows use 16-point vertical spacing and hairline separators, replacing fixed 160-point cards on this page. Existing card presentation elsewhere is retained. Tabs scroll horizontally on narrow screens, keep the selected section visible after resizing, and include focus-outline clearance. At font scale 1.4, follow and connection actions move below identity details. Search-empty and request-empty states remain in the reading flow.

TypeScript and changed-file lint passed. Browser review covered 375×812 and 1280×720, suggested people, search-empty and request-empty states. At 375 points, the selected Requests & friends tab was fully visible (x187–347); the document had no horizontal overflow. Follow and connection mutations were not triggered during visual verification. Native large-text acceptance remains pending. The mechanical layout detector was unavailable because its engine was not installed.
