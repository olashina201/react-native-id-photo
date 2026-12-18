# react-native-id-photo

Public npm package `react-native-id-photo`, 0.1.0 and 0.1.1 published 2026-12-18
(both crash in Android release builds; 0.2.0 fixes that and adds phone
segmentation and the expression check)
(npm user olashina, repo github.com/olashina201/react-native-id-photo).
Publishing needs 2FA (`npm publish --otp=...`). Guided, automatic capture of clean
ID-style photos, built for a registration portal. iOS, Android and web.
Out of scope: liveness, anti-spoofing and face matching. README.md is the
package's public documentation.

## Status

- Done: live rules, auto-capture, photo checks, cropping, demo screen.
- Verified: `npm run typecheck`, `npm test` (34 tests), Metro bundles for
  iOS, Android and web, `expo prebuild`. Web, in headless Chrome with still
  photos as a fake camera: a shirtless photo against a dark cluttered wall is
  rejected (dark background, bare shoulders), and a suit in front of flags is
  rejected (busy background).
- Package: a fresh Expo app installing the `npm pack` tarball typechecks,
  bundles for web and Android with no Metro config, prebuild applies the
  plugin, and the web build runs in Chrome.
- Web not verified: a photo that passes every check end to end, Safari,
  Firefox or phone browsers.
- Android release APK compiles (arm64-v8a, 2026-12-18):
  `cd example/android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a -x lintVitalRelease -x lintVitalAnalyzeRelease -x lintVitalReportRelease`.
  `lintVitalRelease` ran 20+ minutes without finishing, so it is skipped.
  **Add `:app:createBundleReleaseJsAndAssets --rerun`** before `assembleRelease`:
  Gradle only watches `example/`, so after editing `src/` it reports the JS
  bundle UP-TO-DATE and ships old code. Check with
  `unzip -p <apk> assets/index.android.bundle | grep -ac <new string>`.
  Install over Wi-Fi with `adb push` + `adb shell pm install -r` (plain
  `adb install` hung); `adb logcat -G 16M` or MIUI rotates logs out in seconds. A
  two-ABI build needs several GB free.
- Runs on a real Android phone (Redmi Note 11, Android 11, 2026-12-18): camera,
  overlay, live hints, auto-capture and photo rejection all work. 0.1.0 crashed
  on launch in minified release builds (see Decisions); fixed in the plugin.
  Also on that phone: shirtless is rejected (bare skin 100%, no clothes in the
  mask), a TV or object in one corner is rejected, and the expression check
  works.
- **Not verified: iOS compile or an iPhone.** Do this next.

## Commands

- `npm install`: also runs `prepare` (vendors MediaPipe, builds `lib/` with bob)
- `npm run example android` / `ios`: example app on a physical phone
- `npm run example web`: example at http://localhost:8081 (camera needs localhost/HTTPS)
- `npm test`, `npm run typecheck` (library + example): run both after every change
- `npm pack`: check the tarball before publishing. Publishing is the user's call.

## Layout

Library in `src/`, demo app in `example/` (npm workspace; its Metro config
resolves the library from `src/` via the `source` export condition).
`app.plugin.js` -> `plugin/withIdPhoto.js`: Expo config plugin (camera
permission, Android minSdk 26 for the face detector).
`scripts/vendor-mediapipe.mjs` writes `src/vendor/` (gitignored, published).

In `src/`:

- `rules.ts`: default limits, live rules, hold timer. Pure TypeScript.
- `analysis.ts`: lighting, sharpness, background and clothing from raw pixels
  and an optional segmentation mask. Pure.
- `crop.ts`: ID crop geometry. Pure.
- `processPhoto.ts`: photo -> upright -> face check -> crop -> analysis -> JPEG
- `FaceCapture.tsx`: camera, overlay, and the live/capturing/rejected/done phases
- `props.ts`: `FaceCaptureProps`, shared by both platforms
- `FaceCapture.web.tsx`, `processPhoto.web.ts`: web versions (getUserMedia,
  MediaPipe FaceLandmarker, canvas). Metro picks them for web automatically.
- `landmarks.ts`: MediaPipe landmarks -> `FaceSample` (box, head angles, eyes). Pure.

Keep the pure files free of React Native imports so they stay unit-testable.

## Decisions to keep

- Built against vision-camera 5.2.5 and vision-camera-face-detector 2.1.0
  (peer dependencies; the app installs them).
- Don't use `useFaceDetectorOutput()` or the detector's `<Camera>`: in 2.1.0 they
  create a new output on every render, which restarts the camera. Use the
  memoized `createFaceDetectorOutput()`.
- Background, lighting and sharpness run on the captured photo because
  `takeSnapshot()` throws on iOS.
- Lighting uses highlights, not average brightness, to avoid rejecting people
  with darker skin. Don't replace it with an average.
- Background must be light (`minBackgroundBrightness` 100): on dark walls,
  clutter is as faint as camera noise and lower clutter limits can't fix it.
- Web segments the analysis image with MediaPipe `selfie_multiclass_256x256`.
  Background then uses real background pixels; the guessed wall area flagged a
  plain white wall as busy because of hair. Clothing compares body skin with
  clothes below the chin, skipping the neck. Colour-based skin detection was
  rejected: brown clothes and brown skin have the same colour.
- The final photo must be un-mirrored and have its rotation baked in.
- Dispose every native `Photo` and `Image`. On the web, revoke every `blob:`
  URL that isn't handed to `onCapture`.
- Web: MediaPipe is vendored and patched (`src/vendor/tasks-vision.js`), so
  apps need no Metro config. Metro fails on its worker-only `import(url)`, and
  `dynamicDepsInPackages` doesn't cover `import()`. To upgrade MediaPipe, bump
  the exact devDependency and `MEDIAPIPE_VERSION` together; the script checks.
- The plugin appends ML Kit `-keep` rules to `proguard-rules.pro`. Without
  them, R8 (on by default in Expo release builds) breaks ML Kit's internal
  wiring and `FaceDetection.getClient()` throws a NullPointerException on
  launch. The registrars survive R8, so keeping only them is not enough.
- Keep platform files extensionless in imports (`./FaceCapture`,
  `./processPhoto`): bob leaves those alone, so Metro still picks `.web` files.
- Phones segment with `selfie_multiclass_256x256.tflite` through
  react-native-fast-tflite: stretched to 256x256, RGB in -1..1, argmax of 6
  scores (`segmentation.ts`). Matched MediaPipe's own mask on 99.3-99.7% of
  pixels in Chrome. Capture waits until the model is loaded.
- Background is also judged in patches (`maxPatchClutter`, `maxPatchEdges`),
  so one object in one corner fails even when the wall is mostly plain.
- Expression: mouth openness is the inner-lip gap over mouth width on both
  platforms. ML Kit only gives lip contours when looking for one face, so
  phones check it on the photo with a second detector; live uses the smile
  score. Not mouthPucker/mouthFunnel: a relaxed mouth with full lips scored
  0.66 for pucker.
- Web: MediaPipe runs in VIDEO mode and needs strictly increasing timestamps.
  The photo check reuses the same instance through `nextTimestamp()`.

## Next

1. Build on an iPhone. Fix native errors (fast-tflite is new there too).
2. Check that the face box lines up with the circle, and that the final photo is
   upright and un-mirrored.
3. Tune `DEFAULT_RULES` with values from the demo's result screen. Include
   different skin tones, hijabs, geles, wide hair and low-end phones.
4. Recheck uploads on the server (NestJS); never trust the client's report.
5. Possibly detect glasses, masks and hats, which needs a separate classifier.
6. Tune the phone's expression limits (`maxMouthOpen`, `maxSmile`) on ML Kit
   values; they were set from MediaPipe.