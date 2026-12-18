# react-native-id-photo

Guided, automatic capture of ID-style photos for Expo and React Native apps, on
iOS, Android and the web. The user puts their face in a circle and follows the
hints. When everything is right, the photo is taken by itself, checked, and
cropped. Everything runs on the device.

> **Experimental (0.x).** The web version has been tested in desktop Chrome.
> The iOS and Android versions have not yet been built on a real device.
> Expect breaking changes before 1.0.

Out of scope: liveness, anti-spoofing and face matching.

## What it checks

1. **Live, on every camera frame:** exactly one face, distance, centring, head
   angle, eyes open.
2. When those pass for 0.8 s, it takes a photo silently.
3. **On the photo:** face still present, sharpness, lighting, a plain light
   background, and (web only for now) clothes on the shoulders.
4. If the photo fails, the user is told why and it goes back to step 1.

The result is an upright, un-mirrored JPEG cropped around the face, plus a
report with every measured value.

## Install

Needs a [development build](https://docs.expo.dev/develop/development-builds/introduction/),
not Expo Go.

```bash
npx expo install react-native-id-photo react-native-vision-camera react-native-vision-camera-face-detector react-native-nitro-modules react-native-nitro-image
```

For the web, also:

```bash
npx expo install react-dom react-native-web @expo/metro-runtime
```

Add the config plugin to `app.json`. It adds the camera permission and sets
Android's minimum to 8 (API 26), which the face detector needs:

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
`android.permission.CAMERA` permission, and `minSdkVersion = 26` yourself.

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
| `checkLighting` | true | |
| `minFaceHighlight` | 70 | Brightness (0-255) the brightest tenth of the face must reach. Uses highlights, not average brightness, so darker skin isn't rejected. |
| `maxOverexposed` | 0.1 | Largest share of the face blown out to white. |
| `maxSideDifference` | 0.35 | Largest brightness difference between the two sides of the face. |
| `checkSharpness`, `minSharpness` | true, 0.004 | |
| `checkBackground` | true | |
| `maxBackgroundClutter` | 0.15 | Largest share of background pixels that differ from the wall colour. |
| `maxBackgroundEdges` | 0.05 | Largest share of background pixels on an edge. |
| `maxBackgroundSideDifference` | 60 | Largest colour difference (0-441) between left and right background. |
| `minBackgroundBrightness` | 100 | Darkest wall allowed (0-255). Clutter can't be seen on a dark wall. Raise to ~150 to require white. `0` turns it off. |
| `checkClothing`, `maxBareSkin` | true, 0.6 | Web only for now. Largest share of bare skin on the shoulders and chest. |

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
| Background | Area beside the head (guessed) | Segmented background pixels |
| Clothing check | Not yet | Yes |

On phones, wide hair, hijabs and geles can reach the guessed background area
and be reported as a busy background.

## Server

Never trust `report` on its own: a modified app can send anything. Check the
uploaded photo again on your server. Running MediaPipe's
`selfie_multiclass_256x256` model there also covers the clothing check for
phones.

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
