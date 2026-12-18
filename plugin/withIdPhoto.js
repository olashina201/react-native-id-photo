// Expo config plugin: camera permission on both platforms, Android 8 (API 26),
// which react-native-vision-camera-face-detector requires, and R8 keep rules
// for ML Kit.
const fs = require('fs')
const path = require('path')
const {
  AndroidConfig,
  withAndroidManifest,
  withDangerousMod,
  withGradleProperties,
  withInfoPlist,
} = require('expo/config-plugins')

// Minified release builds (Expo's default) crash on launch without these:
// FaceDetection.getClient() throws a NullPointerException because R8 strips
// part of ML Kit's internal component wiring.
const PROGUARD_START = '# react-native-id-photo: start'
const PROGUARD_END = '# react-native-id-photo: end'
const PROGUARD_RULES = [
  PROGUARD_START,
  '-keep class com.google.mlkit.** { *; }',
  '-keep class com.google.android.gms.internal.mlkit_vision_face.** { *; }',
  '-keep class com.google.android.gms.internal.mlkit_vision_common.** { *; }',
  '-keep class com.google.android.gms.internal.mlkit_common.** { *; }',
  PROGUARD_END,
].join('\n')

const DEFAULT_CAMERA_TEXT = 'We use the camera to take your photo.'
const MIN_SDK = 26

/** @type {import('expo/config-plugins').ConfigPlugin<{ cameraPermission?: string } | void>} */
const withIdPhoto = (config, options) => {
  const text = (options && options.cameraPermission) || DEFAULT_CAMERA_TEXT

  config = withInfoPlist(config, (mod) => {
    // Keep a description the app already set.
    mod.modResults.NSCameraUsageDescription =
      (options && options.cameraPermission) ||
      mod.modResults.NSCameraUsageDescription ||
      text
    return mod
  })

  config = withAndroidManifest(config, (mod) => {
    AndroidConfig.Permissions.ensurePermissions(mod.modResults, ['android.permission.CAMERA'])
    return mod
  })

  config = withGradleProperties(config, (mod) => {
    const key = 'android.minSdkVersion'
    const existing = mod.modResults.find((item) => item.type === 'property' && item.key === key)
    if (existing == null) {
      mod.modResults.push({ type: 'property', key, value: String(MIN_SDK) })
    } else if (Number(existing.value) < MIN_SDK) {
      existing.value = String(MIN_SDK)
    }
    return mod
  })

  config = withDangerousMod(config, [
    'android',
    async (mod) => {
      const file = path.join(mod.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro')
      const existing = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
      // Replace our block if present, so re-running prebuild stays idempotent.
      const start = existing.indexOf(PROGUARD_START)
      const end = existing.indexOf(PROGUARD_END)
      const without =
        start >= 0 && end > start
          ? existing.slice(0, start) + existing.slice(end + PROGUARD_END.length)
          : existing
      fs.writeFileSync(file, `${without.trimEnd()}\n\n${PROGUARD_RULES}\n`)
      return mod
    },
  ])

  return config
}

module.exports = withIdPhoto
