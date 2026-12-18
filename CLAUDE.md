# react-native-id-photo

Public npm package `react-native-id-photo`, 0.1.0 published 2026-12-18
(npm user olashina, repo github.com/olashina201/react-native-id-photo).
Publishing needs 2FA (`npm publish --otp=...`). Guided, automatic capture of clean
ID-style photos, built for a registration portal. iOS, Android and web.
Out of scope: liveness, anti-spoofing and face matching. README.md is the
package's public documentation.

## Status

- Done: live rules, auto-capture, photo checks, cropping, demo screen.
- Verified: `npm run typecheck`, `npm test` (21 tests), Metro bundles for
  iOS, Android and web, `expo prebuild`. Web, in headless Chrome with still
  photos as a fake camera: a shirtless photo against a dark cluttered wall is
  rejected (dark background, bare shoulders), and a suit in front of flags is
  rejected (busy background).
- Package: a fresh Expo app installing the `npm pack` tarball typechecks,
  bundles for web and Android with no Metro config, prebuild applies the
  plugin, and the web build runs in Chrome.
- Web not verified: a photo that passes every check end to end, Safari,
  Firefox or phone browsers.
- **Not verified: native compile, or anything on a real device.** Do this first.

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
- Keep platform files extensionless in imports (`./FaceCapture`,
  `./processPhoto`): bob leaves those alone, so Metro still picks `.web` files.
- Web: MediaPipe runs in VIDEO mode and needs strictly increasing timestamps.
  The photo check reuses the same instance through `nextTimestamp()`.

## Next

1. Build on a real Android phone, then an iPhone. Fix native errors.
2. Check that the face box lines up with the circle, and that the final photo is
   upright and un-mirrored.
3. Tune `DEFAULT_RULES` with values from the demo's result screen. Include
   different skin tones, hijabs, geles, wide hair and low-end phones.
4. Recheck uploads on the server (NestJS); never trust the client's report.
5. Possibly detect glasses, masks and hats, which needs a separate classifier.
6. Phones have no segmentation yet, so no clothing check and the guessed
   background area. Run the same multiclass model on the server for every
   upload; that also covers phones.