# SDK 53 compatibility repair (B42)

The mobile app remains on Expo SDK 53. Its dependencies now match the installed Expo 53.0.27 native-module manifest. The original app combined Expo 53 with React 18, React Native 0.76 and Router 4; successful JavaScript bundles did not prove those native versions compatible.

## Changes

- React and React DOM 19.0.0; React Native 0.79.6; React Native Web 0.20.0.
- Expo Router 5.1.11; direct React Navigation dependency moved to version 7. The app and Router resolve the same installed Navigation 7.3.17 package, avoiding separate navigation contexts.
- Updated Expo modules, Metro runtime, AsyncStorage, safe-area context, screens, SVG and native Lottie to SDK 53's versions.
- React 19 types and TypeScript 5.8.3 for mobile. Browser Lottie 2.4.1 declares React 19 support.
- Preserved `expo-crypto` added for secure chat identifiers.
- Regenerated the workspace lockfile using pnpm 9.14.4. The web package remains on its existing React 18 and Next 15 versions.

The corrected dependency graph exposed an existing web login bug: `useActionState` requires React 19 but the web app declares React 18. The form now tracks state and pending requests explicitly, prevents duplicate submissions and preserves the clicked submit button's action. Successful authentication still sets the HTTP-only session cookie; the client navigates to the server-selected, validated local destination.

## Verification

- Mobile TypeScript: passed.
- Expo local compatibility check: passed (`EXPO_OFFLINE=1 node node_modules/expo/bin/cli install --check`, from `apps/mobile`). Expo prints its standard offline warning; all 21 installed dependencies listed in `expo/bundledNativeModules.json` were also checked directly with semver and had zero mismatches.
- Web TypeScript: passed.
- Web production build: passed (`NEXT_TELEMETRY_DISABLED=1 node node_modules/next/dist/bin/next build`, from `apps/web`).
- All-platform Expo export: passed for iOS, Android and web, including 31 static routes (`CI=1 EXPO_OFFLINE=1 node node_modules/expo/bin/cli export --platform all --output-dir .expo/sdk53-verified-export --max-workers 2`, from `apps/mobile`). The first attempt missed an invite-link helper created during its file crawl; rerunning after sources settled passed.

### Online Babel metadata discrepancy

Online `expo install --check` reports `babel-preset-expo@13.2.5` should be `~13.0.0`. The installed **Expo 53.0.27 package itself requires `~13.2.5`**, and the package registry's SDK 53 dist-tag is 13.2.5. Keep the preset shipped with this Expo patch; do not downgrade to satisfy older online metadata. No validation exclusion was added. The online warning remains visible and documented.

## Device validation still required

Exports are JavaScript/static artifacts, not signed iOS/Android binaries or device tests. Native simulator tooling is unavailable on this machine. Before release, make fresh native development builds for this dependency set and verify authentication, secure identifiers, navigation/deep links, keyboard handling, dialogs, chat polling, fonts, SVG/QR and Lottie on both platforms. SDK 53 requires Xcode 16+ for local iOS builds.

## Sources

- [Expo SDK 53 release notes](https://expo.dev/changelog/sdk-53): React 19, React Native 0.79, Router changes, TypeScript guidance and native build requirements.
- [Expo upgrade walkthrough](https://docs.expo.dev/workflow/upgrading-expo-sdk-walkthrough/): align dependencies and verify after upgrades.
- Exact patch ranges: installed `apps/mobile/node_modules/expo/bundledNativeModules.json` and `expo/package.json`.
