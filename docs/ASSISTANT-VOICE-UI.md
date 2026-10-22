# Assistant interface and voice input

The assistant uses a single dark or light app surface with a blue/violet liquid W, greeting, four small prompt shortcuts and a text composer. The previous agenda, balance and calendar setup cards are removed from its home screen. Balances remain in Wallet; calendar access remains in assistant settings. The Wibez meter remains above the main tabs.

Tap the microphone to dictate. The first use explains that the device speech service may process audio online, then the operating system requests permission. Speech fills the draft without sending it. Stop dictation, review the text and tap Send. Missing AI credentials still prevent sending an AI request; they do not prevent drafting text.

## Animation and audio

Four transparent Lottie scenes cover idle, listening, thinking and speaking. Microphone measurements drive the W's scale and the height and brightness of the cyan wave ribbons beneath it. The former circular halo and inner logo are removed. Wave ribbons appear during listening and read-aloud; idle and thinking states keep that area quiet. Native capture uses speech-recognizer volume events; the browser uses a local Web Audio analyser. Read-aloud pulses follow speech word boundaries where the device provides them. Read-aloud does not expose audio samples, so its animation is not an output-volume measurement.

Reduced motion keeps the W and wave ribbons still. Animations pause when their screen loses focus. Capture ends after sixty seconds, when the app loses focus or becomes inactive, or when the account changes. A recognizer that fails to finish after Stop is cancelled after four seconds. WIBEZ does not save audio recordings. The speech provider may process audio according to the user's platform settings.

## Rounded W and voice ribbon update

The assistant now uses the rounded W silhouette from the approved preview. Its blue/violet liquid moves inside the W, with no logo overlay or circular backdrop. Eighteen cyan vector ribbons appear beneath it during listening and read-aloud. Microphone levels control ribbon height and brightness; read-aloud uses the existing speech-boundary pulses. Reduced motion freezes both animations and screen blur pauses playback.

Verification for this visual update: mobile TypeScript check and changed-component lint passed; seventeen focused animation, dictation and microphone-cleanup tests passed. The official Skottie player was checked at frames 0, 60 and 119 for the new ribbons and speaking W, and at frame 60 for the other W states. The rounded W was also inspected in the running app. Real microphone input and audible read-aloud were not exercised in this update.

## Device setup and verification

`expo-speech-recognition` 2.1.5 targets this project's Expo SDK 53. Native voice input requires a new development or release build; Expo Go cannot load the custom module. Rebuild through the existing EAS profiles. Browser transcription depends on the browser's SpeechRecognition implementation and speech service availability. Unsupported browsers show a message rather than simulating listening.

Checks completed:

- 78 mobile/helper/animation tests passed, including capture cancellation, late permissions/results, exact draft limits, microphone resource cleanup, silence/volume response and Lottie mask/loop compatibility.
- All workspace type checks passed. Lint has no errors and eight existing mobile warnings.
- Expo exported iOS, Android and web bundles. Native configuration introspection confirms microphone and speech purpose strings and an unblocked Android RECORD_AUDIO permission.
- The official Skottie player rendered all four scenes at frames 0, 60 and 119. The browser UI and voice disclosure were reviewed.
- Nine assistant API tests passed after shortening the reply instructions.

Physical-device transcription, read-aloud timing and real microphone permissions still need acceptance testing. No real microphone audio was captured during these checks. Existing Nebius/Google/native-push credential requirements remain unchanged.

## Copy review

The user requested shorter visible copy throughout the app. The pass replaced slogans and repeated setup language with descriptive labels across Explore, Wallet, Profile and settings, and simplified the assistant home. For example, "Good times. Clear tabs." became "Group balances and payments"; "Been there. Made memories." became "Activity history". Error conditions, consent, financial limits and permissions remain explicit. Generated assistant replies now favour direct answers under eighty words unless the person requests more detail.

- **Editing passes:** one of a maximum of two for the extracted UI copy.
- **Checks:** the local writing detector ran on the original and revised thirty-span sample; neither had deterministic findings. The quote normalizer ran, the normalized spans were checked against source, and the preservation validator found no mechanical preservation errors. Meaning and the user's authorised shortening were reviewed separately.
- **Residuals:** technical terms, necessary permission disclosures, financial caveats and user-generated content are retained. The checks do not establish whether text was AI-written or certify every screen's prose.
- **Stop reason:** no further justified edit remained in the reviewed UI spans.

[Speech library setup and supported platforms](https://github.com/jamsch/expo-speech-recognition)
