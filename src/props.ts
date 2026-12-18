import type { StyleProp, ViewStyle } from 'react-native'
import type { Messages } from './messages'
import type { CapturedPhoto, CaptureReport, FaceCaptureRules } from './types'

/** Shared by FaceCapture.tsx (native) and FaceCapture.web.tsx. */
export interface FaceCaptureProps {
  onCapture: (photo: CapturedPhoto, report: CaptureReport) => void
  onError?: (error: Error) => void
  /** Anything you leave out uses DEFAULT_RULES. */
  rules?: Partial<FaceCaptureRules>
  /** Override wording or translate. */
  messages?: Partial<Messages>
  /** How long all live rules must pass before the photo is taken. */
  holdMs?: number
  /** Width / height of the final photo. 35/45 for passport style. */
  aspectRatio?: number
  /**
   * After this many rejected photos, let the user submit anyway with
   * `report.overridden = true`. 0 never allows it.
   */
  allowOverrideAfter?: number
  /** Set to false when the screen is hidden. */
  isActive?: boolean
  style?: StyleProp<ViewStyle>
  /**
   * Web only: where MediaPipe's wasm folder, face_landmarker.task and
   * selfie_multiclass_256x256.tflite are served from. Defaults to the public
   * CDNs; self-host them in production.
   */
  webAssets?: { wasmPath?: string; modelPath?: string; segmenterPath?: string }
  /**
   * iOS and Android: MediaPipe's selfie_multiclass_256x256.tflite, used by the
   * background and clothing checks. `require('./selfie_multiclass_256x256.tflite')`
   * to ship it in the app (add `tflite` to Metro's assetExts), or `{ url }`.
   * Defaults to Google's copy, downloaded once per app launch (~16 MB).
   */
  segmenterModel?: number | { url: string }
}
