export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface Circle {
  cx: number
  cy: number
  radius: number
}

/** A detected face. `bounds` is in the same coordinate space as the circle. */
export interface FaceSample {
  bounds: Rect
  yaw: number
  pitch: number
  roll: number
  leftEyeOpen?: number
  rightEyeOpen?: number
}

export type CheckId =
  // live, on every camera frame
  | 'one-face'
  | 'centered'
  | 'distance'
  | 'straight'
  | 'eyes-open'
  // on the captured photo
  | 'photo-face'
  | 'lighting'
  | 'sharpness'
  | 'background'
  | 'clothing'

export type HintCode =
  | 'no-face'
  | 'many-faces'
  | 'move-closer'
  | 'move-back'
  | 'center-face'
  | 'look-straight'
  | 'open-eyes'
  | 'hold-still'
  | 'checking'
  | 'too-dark'
  | 'too-bright'
  | 'uneven-light'
  | 'blurry'
  | 'busy-background'
  | 'dark-background'
  | 'bare-shoulders'
  | 'photo-face-lost'

export interface Check {
  id: CheckId
  passed: boolean
  /** Set when the check failed. */
  hint?: HintCode
  /** The measured numbers, for tuning and for your server logs. */
  values: Record<string, number>
}

export interface Evaluation {
  passed: boolean
  checks: Check[]
  /** The single most important thing to tell the user. */
  hint?: HintCode
}

export interface FaceCaptureRules {
  /** Face height as a fraction of the circle's diameter. */
  minFaceSize: number
  maxFaceSize: number
  /** Distance from the circle's centre, as a fraction of its diameter. */
  maxOffset: number
  /** Degrees. */
  maxYaw: number
  maxPitch: number
  maxRoll: number
  /** 0 to 1. Set to 0 to skip the eye check. */
  minEyeOpen: number

  checkLighting: boolean
  /** Brightness (0-255) that the brightest tenth of the face must reach. */
  minFaceHighlight: number
  /** Largest share of the face that may be blown out to white. */
  maxOverexposed: number
  /** Largest brightness difference between the two sides of the face. */
  maxSideDifference: number

  checkSharpness: boolean
  minSharpness: number

  checkBackground: boolean
  /** Largest share of background pixels that differ from the wall colour. */
  maxBackgroundClutter: number
  /** Largest share of background pixels that sit on an edge. */
  maxBackgroundEdges: number
  /** Largest colour difference (0-441) between left and right background. */
  maxBackgroundSideDifference: number
  /** Darkest wall brightness (0-255) allowed. Clutter can't be seen on a dark wall. 0 turns this off. */
  minBackgroundBrightness: number

  /** Needs a person segmentation mask: web only for now. */
  checkClothing: boolean
  /** Largest share of bare skin (vs clothes) on the shoulders and chest. */
  maxBareSkin: number
}

export interface CaptureReport {
  passed: boolean
  /** True when the user chose "Use this photo" after repeated rejections. */
  overridden: boolean
  attempts: number
  checks: Check[]
}

export interface CapturedPhoto {
  /** The cropped, upright, un-mirrored JPEG: a file:// URI on phones, a blob: URL on the web. */
  uri: string
  width: number
  height: number
}
