// Expo config plugin: camera permission on both platforms, and Android 8
// (API 26), which react-native-vision-camera-face-detector requires.
const {
  AndroidConfig,
  withAndroidManifest,
  withGradleProperties,
  withInfoPlist,
} = require('expo/config-plugins')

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

  return config
}

module.exports = withIdPhoto
