# Native runtime and build policy

The supported beta baseline is Expo SDK 53, Expo Router 4, React Native 0.76.5,
React 18.3.1, and bundle/package identifier `com.wibez.app` for both platforms.
Changes must use Expo-compatible package versions and be checked with the Expo
doctor/build tooling before changing the baseline.

The browser judge path is the fallback until a machine with full Xcode,
`simctl`, Android SDK/adb, and the team's signing accounts proves both native
development builds. The currently available command-line tools are not enough
to claim installable iOS/Android builds. Native release signing, domain
association files, and external account configuration remain environment gates.

Required evidence before marking native tasks Accepted:

- a clean-install iOS and Android test build using the real assets and bundle
  identifiers;
- invite/auth return path through cold and warm app starts;
- keyboard, safe-area, large-text, screen-reader, offline/retry checks;
- documented signing/distribution owner and rollback path;
- no provider credentials or development account switcher in the client bundle.
