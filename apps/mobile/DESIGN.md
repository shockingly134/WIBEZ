---
name: WIBEZ onboarding extension
description: Six onboarding questions within the inherited Electric WIBEZ identity.
colors:
  selection-light: "#6730CA"
  selection-dark: "#C2A2FF"
  selection-soft-light: "#E9DDFB"
  selection-soft-dark: "#342248"
  action-light: "#C83A4F"
  action-dark: "#CE3453"
typography:
  question:
    fontSize: "30px"
    fontWeight: 800
    lineHeight: 1.1667
    letterSpacing: "-1.1px"
  body:
    fontSize: "16px"
    fontWeight: 400
    letterSpacing: "-0.1px"
  amount:
    fontSize: "48px"
    fontWeight: 800
    letterSpacing: "-1.5px"
rounded:
  field: "14px"
  choice: "16px"
  budget-summary: "24px"
spacing:
  gutter: "16px"
  question-gap: "16px"
  choice-row-gap: "8px"
---

## Overview

This is a scoped extension of [Electric WIBEZ](../../DESIGN.md), covering `app/onboarding.tsx` and its onboarding components. The root design remains the identity authority; this file records the implemented onboarding controls, not a replacement visual world. Product constraints live in [PRODUCT.md](PRODUCT.md), and the surface direction lives in [.impeccable/surfaces/app-onboarding-tsx.md](.impeccable/surfaces/app-onboarding-tsx.md).

**Creative North Star: “A personal Singapore field guide.”** A geographic overview introduces home, compact choices gather preferences, paired amounts explain spending, and the last question becomes a short exchange with W. Keep the six-question order: home, travel, spend, food, priorities, personal context.

## Colors

Selection uses inherited violet, with a soft violet surface and a visible check for selected choice tiles. The main forward action uses inherited coral. Blue, green, coral and violet icon wells distinguish choice categories without replacing the selection state. Canvas, text, surfaces, borders, error and focus colors continue to come from the active light or dark palette in [theme.ts](src/components/theme.ts).

**The Selection Rule.** A selected tile keeps its violet border, text and check; category icon colors do not indicate selection on their own.

## Typography

Use native system typography with system font scaling. Question headings use the frontmatter question role (35-point line height); body and choice labels use the inherited body scale, with semibold labels. Budget summary amounts use the amount role and tabular numerals; each slider also displays its amount as text. Do not add a separate display family for this flow.

## Layout

A single centered frame fills the available height and caps its width at 600 points. The progress/back/skip row and safe-area footer remain outside the scrolling question content. Content uses the gutter and question-gap tokens. A question change resets the scroll position. iOS uses keyboard avoidance; device keyboard behavior still needs acceptance testing.

Travel, food and priority tiles occupy two wrapping columns (48.6% each). District chips and personal-context suggestion chips wrap. The footer action has a minimum height of 56 points. Fields have a minimum height of 52 points. Slider tracks expose a 48-point interaction area with separate decrement/increment controls.

## Elevation & Depth

Onboarding uses flat opaque surfaces, tonal grouping and thin borders. Choice tiles have no authored shadow or lift. The budget summary is a soft violet panel; the map sits on a soft blue sea. Keep the inherited page canvas visible between groups.

## Shapes

Choice tiles use the choice radius, a thin border (1.5 points), and inset icon wells (38 points square, 12-point radius). Fields and the forward action use the field radius. District and suggestion chips are pill-shaped. W's prompt and the personal response use asymmetric speech-bubble corners. The geographic overview clips to a softly rounded frame (20-point radius).

## Components

- **Question navigation:** Six violet progress segments identify the current position. Back is disabled on the first question; its secondary action is “Do this later” or “Cancel” when editing. Later questions offer Skip. Finish preserves the existing API save, device save and completion-marker sequence; failed saves show an inline error.
- **Singapore overview and district chips:** The SVG shows five URA planning regions and labels. It is an overview; district selection occurs through the separate radio chips. The existing district values do not map directly to the pictured planning-region boundaries. District is required; MRT and address are optional. Geometry is simplified from URA Master Plan 2019 Region Boundary (No Sea), downloaded from data.gov.sg on 23 November 2026 under the Singapore Open Data Licence. See [map provenance](src/data/SOURCES.md). No generated raster is used.
- **Location lookup:** Web supports Google Places search, a Google map and reverse geocoding when `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` and the required Google APIs are enabled. Lookup populates the address, while district remains an explicit choice. Missing configuration or provider failure leaves district and manual fields available. The user's Google APIs are not enabled; provider acceptance is pending by choice. Native currently opens external Google Maps and asks the person to copy an address into the field; it does not return a selected location automatically.
- **Choice tiles:** Checkbox semantics support six separate travel choices: MRT, bus, drive, Grab/taxi, walking and cycling. Food choices omit repeated subtitles; “Eat anything” clears other food selections, and allergy notes appear only when requested. Priorities combine the existing four planner factors with four additional device-local choices. The late-weeknight switch stays separate.
- **Budget pair:** “Comfortable spend” and “Maximum spend” are two independent sliders in SGD per person, adjusted in $5 steps. Increasing comfort can raise the maximum; decreasing the maximum can lower comfort. Both allow zero. The range ceiling is at least $200 and expands to accommodate a higher saved maximum. The maximum is a ceiling, never a target or minimum spend.
- **Personal context and privacy:** W's prompt leads to a multiline response and suggestion chips that append text. Precise address, non-halal food choices, allergy notes, other travel text, personal words, detailed travel choices and extra priorities remain in device storage. The existing sealed profile payload contains region, optional MRT, legacy travel modes, comfort/limit amounts, halal requirement, existing priorities and late-weeknight preference. MRT/bus collapse to transit and walk/cycle to walk-cycle for that existing API schema. Google searches and map taps are sent to Google; device-only address storage does not imply the lookup is offline.
- **Motion:** Questions fade and move horizontally by 32 points, following forward/back direction: 150ms exit and 420ms entry. Selected choice icons spring to a small scale/rotation change. Reduce Motion removes these question and selection movements, preserving readable content and state. Existing shared touchable feedback remains inherited.

## Do's and Don'ts

- **Do** keep the inherited identity, six-step flow, existing sign-in/save behavior, explicit privacy copy, semantic control states and reduced-motion handling.
- **Do** retain manual district, MRT and address entry when Google is unavailable.
- **Don't** describe the planning-region overview as an interactive district boundary map.
- **Don't** describe the budget pair as a minimum-to-maximum spending requirement or send new device-only fields to the API.
- **Don't** treat browser captures as native acceptance. Captures in [artifacts/onboarding](../../artifacts/onboarding/) cover the six questions at 390×844 and a desktop view at 1280×900. The independent browser review scored its four listed material fixes resolved (selection count, home recovery copy, Save accessibility name and contract provenance). This verdict is scoped to those fixes, not native or live-provider acceptance. Native Maps handoff, keyboard, large text and screen-reader behavior remain untested on device, and successful Google lookup remains unverified until provider enablement.
