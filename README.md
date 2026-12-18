# react-native-id-photo

Guided, automatic capture of ID-style photos for Expo and React Native apps, on
iOS, Android and the web. The user puts their face in a circle and follows the
hints. When everything is right, the photo is taken by itself, checked, and
cropped. Everything runs on the device.

> **Experimental (0.x).** Tested in desktop Chrome and on one Android phone
> (Redmi Note 11, Android 11). iOS has not been built yet.
> Expect breaking changes before 1.0.

Out of scope: liveness, anti-spoofing and face matching.

## What it checks

1. **Live, on every camera frame:** exactly one face, distance, centring, head
   angle, eyes open, neutral expression.
2. When those pass for 0.8 s, it takes a photo silently.
3. **On the photo:** face still present, neutral expression (mouth closed, no
   broad smile), sharpness, lighting, a plain light background with nothing in
   any corner, and clothes on the shoulders.
4. If the photo fails, the user is told why and it goes back to step 1.

The result is an upright, un-mirrored JPEG cropped around the face, plus a
report with every measured value.

## Install

Needs a [development build](https://docs.expo.dev/develop/development-builds/introduction/),
not Expo Go.

```bash
npx expo install react-native-id-photo react-native-vision-camera react-native-vision-camera-face-detector react-native-nitro-modules react-native-nitro-image react-native-fast-tflite
```

`react-native-fast-tflite` runs the segmentation model that separates the
person from the background, for the background and clothing checks. The model
(~16 MB) is downloaded from Google when the camera first opens in each app
launch; a spinner shows until it is ready. To ship it inside the app instead,
see `segmenterModel` below.

For the web, also:

```bash
npx expo install react-dom react-native-web @expo/metro-runtime
```

Add the config plugin to `app.json`. It adds the camera permission, sets
Android's minimum to 8 (API 26), which the face detector needs, and adds R8
keep rules for ML Kit. Without those rules, minified release builds crash on
launch:

```json
{
  "expo": {
    "plugins": [
      ["react-native-id-photo", { "cameraPermission": "We use the camera to take your photo." }]
    ]
  }
}
```

Then rebuild: `npx expo run:android` or `npx expo run:ios`.

Bare React Native: add `NSCameraUsageDescription` to `Info.plist`, the
`android.permission.CAMERA` permission, `minSdkVersion = 26`, and these lines
to `android/app/proguard-rules.pro` yourself:

```
-keep class com.google.mlkit.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_face.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_common.** { *; }
-keep class com.google.android.gms.internal.mlkit_common.** { *; }
```

## Use

```tsx
import { FaceCapture } from 'react-native-id-photo'

export function PhotoStep() {
  return (
    <FaceCapture
      aspectRatio={35 / 45}
      onCapture={async (photo, report) => {
        await upload(photo.uri, report)
      }}
      onError={(error) => console.error(error)}
    />
  )
}
```

`FaceCapture` fills its parent. It stops after `onCapture`. To take another
photo, mount a new one (for example, change its `key`).

### Props

| Prop | Default | |
|---|---|---|
| `onCapture(photo, report)` | required | Called once with the accepted photo. |
| `onError(error)` | | Camera, model or processing errors. |
| `rules` | `DEFAULT_RULES` | Any subset of the limits below. |
| `messages` | `DEFAULT_MESSAGES` | Override wording or translate, by hint code. |
| `holdMs` | `800` | How long the live checks must pass before the photo is taken. |
| `aspectRatio` | `3 / 4` | Width / height of the final photo. `35 / 45` for passport style. |
| `allowOverrideAfter` | `4` | After this many rejected photos, offer "Use my last photo". `0` turns it off. |
| `isActive` | `true` | Set to `false` while the screen is hidden. |
| `style` | | Container style. |
| `segmenterModel` | Google's copy | iOS and Android: `require('./selfie_multiclass_256x256.tflite')` to bundle the model (add `tflite` to Metro's `resolver.assetExts`), or `{ url }` to serve it yourself. |
| `webAssets` | public CDNs | Web only: `{ wasmPath, modelPath, segmenterPath }`. See [Web](#web). |

### Result

```ts
photo: { uri: string; width: number; height: number }
report: {
  passed: boolean      // every check passed
  overridden: boolean  // the user chose "Use my last photo"
  attempts: number
  checks: { id, passed, hint?, values: Record<string, number> }[]
}
```

On phones `photo.uri` is a `file://` path. On the web it is a `blob:` URL:
upload it with `await (await fetch(uri)).blob()`, then call
`URL.revokeObjectURL(uri)`.

A photo with `overridden: true` didn't pass. Send it to manual review.

### Rules

| Rule | Default | |
|---|---|---|
| `minFaceSize`, `maxFaceSize` | 0.55, 0.75 | Face height as a share of the circle's diameter. |
| `maxOffset` | 0.1 | Distance from the circle's centre, as a share of its diameter. |
| `maxYaw`, `maxPitch`, `maxRoll` | 10, 12, 10 | Head angle in degrees. |
| `minEyeOpen` | 0.6 | 0 to 1. `0` skips the eye check. |
| `checkExpression` | true | Neutral face, checked live and again on the photo. |
| `maxMouthOpen` | 0.12 | Gap between the inner lips as a share of the mouth's width. Teeth show from about 0.1. |
| `maxSmile` | 0.7 | 0 to 1. A broad, toothy smile scores about 0.95; a gentle closed-mouth smile about 0.65. |
| `maxGrimace` | 0.5 | 0 to 1. Tongue out or puffed cheeks. Web only. |
| `checkLighting` | true | |
| `minFaceHighlight` | 70 | Brightness (0-255) the brightest tenth of the face must reach. Uses highlights, not average brightness, so darker skin isn't rejected. |
| `maxOverexposed` | 0.1 | Largest share of the face blown out to white. |
| `maxSideDifference` | 0.35 | Largest brightness difference between the two sides of the face. |
| `checkSharpness`, `minSharpness` | true, 0.004 | |
| `checkBackground` | true | |
| `maxBackgroundClutter` | 0.15 | Largest share of background pixels that differ from the wall colour. |
| `maxBackgroundEdges` | 0.05 | Largest share of background pixels on an edge. |
| `maxPatchClutter`, `maxPatchEdges` | 0.2, 0.06 | The same, for the worst patch of wall (about 1/6 of the picture across), so one object in a corner fails. |
| `maxBackgroundSideDifference` | 60 | Largest colour difference (0-441) between left and right background. |
| `minBackgroundBrightness` | 100 | Darkest wall allowed (0-255). Clutter can't be seen on a dark wall. Raise to ~150 to require white. `0` turns it off. |
| `checkClothing`, `maxBareSkin` | true, 0.6 | Largest share of bare skin on the shoulders and chest. |

The defaults are starting points. Log `report.checks` from real users,
including different skin tones, hijabs, geles, wide hair and low-end phones,
and tune from that.

## Web

The web version uses the browser camera and Google's MediaPipe in place of
vision-camera and ML Kit. Same props, rules and report. Metro picks it
automatically; no Metro configuration is needed.

- The camera only works on a secure page: `localhost` or HTTPS.
- It downloads MediaPipe's wasm, a face model (~4 MB) and a segmentation model
  (~16 MB). They come from public CDNs by default. In production, serve them
  yourself with long cache headers:
  ```tsx
  <FaceCapture
    webAssets={{
      wasmPath: '/mediapipe/wasm',  // copy of @mediapipe/tasks-vision@1.4.0/wasm
      modelPath: '/mediapipe/face_landmarker.task',
      segmenterPath: '/mediapipe/selfie_multiclass_256x256.tflite',
    }}
    onCapture={...}
  />
  ```
- The segmentation model separates the person from the background. The
  background check then uses only real background pixels, and the clothing
  check compares bare skin with clothes on the shoulders.
- MediaPipe measures face size, head angle and eyes differently from ML Kit.
  You may need different `rules` on the web.

## Differences between platforms

| | iOS / Android | Web |
|---|---|---|
| Face detection | ML Kit | MediaPipe FaceLandmarker |
| Segmentation | `selfie_multiclass_256x256` via fast-tflite | Same model via MediaPipe |
| Open mouth | On the photo only | Live and on the photo |
| Tongue out, puffed cheeks | Not checked | Live and on the photo |

ML Kit only outlines the lips when it looks for a single face, and the live
camera must find every face, so phones check an open mouth on the photo.

## Server

Never trust `report` on its own: a modified app can send anything. Check the
uploaded photo again on your server, for example with the same
`selfie_multiclass_256x256` model.

## Develop

```bash
npm install            # also vendors MediaPipe and builds lib/
npm test
npm run typecheck
npm run example web    # or: npm run example android / ios (physical phone)
```

`example/` is a demo app that uses the library from `src/`. Its result screen
shows every measured value, which is what you need for tuning.

### Release

Commit your changes first: `npm version` refuses to run with uncommitted work.

```bash
npm test && npm run typecheck
npm version patch            # bumps package.json, commits, tags v0.1.1
npm publish --otp=<code>     # prepare rebuilds lib/ and src/vendor/
git push --follow-tags
gh release create v0.1.1 --generate-notes   # optional GitHub release
```

Pick the bump by what changed. Before 1.0, a breaking change bumps the minor
number, because apps on `^0.1.0` take 0.1.x updates automatically but not
0.2.0.

| Change | Command |
|---|---|
| Bug fix, or a new option that breaks nothing | `npm version patch` |
| Breaking change: renamed prop, new default, removed export | `npm version minor` |
| Stable and tested on real phones | `npm version major` |

- A version number can never be reused, even after unpublishing. If a release
  is broken, publish a fix and mark the bad one:
  `npm deprecate react-native-id-photo@0.1.1 "Broken on Android, use 0.1.2"`.
- To try a release before everyone gets it:
  `npm version prerelease --preid=beta`, then
  `npm publish --tag beta --otp=<code>`. Install it with
  `npm install react-native-id-photo@beta`.
- `npm pack --dry-run` lists exactly what will be uploaded.
- To upgrade MediaPipe, change the exact `@mediapipe/tasks-vision` version in
  `package.json` and `MEDIAPIPE_VERSION` in `src/FaceCapture.web.tsx`
  together. The build stops if they don't match.

## License

MIT. Includes a patched copy of
[@mediapipe/tasks-vision](https://www.npmjs.com/package/@mediapipe/tasks-vision)
1.4.0 (Apache-2.0) in `src/vendor`, with its LICENSE and NOTICE. The patch
removes one worker-only `import()` that Metro can't bundle.
