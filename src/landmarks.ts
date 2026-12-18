import { expressionFromBlendshapes, mouthOpenness, MESH } from './expression'
import type { FaceSample, Rect } from './types'

/** Normalized (0 to 1) point, as MediaPipe's FaceLandmarker returns it. */
export interface Landmark {
  x: number
  y: number
}

export interface Size {
  width: number
  height: number
}

/** Bounding box of the landmarks, in pixels of the source frame. */
export function landmarkBounds(landmarks: Landmark[], frame: Size): Rect {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const { x, y } of landmarks) {
    minX = Math.min(minX, x)
    minY = Math.min(minY, y)
    maxX = Math.max(maxX, x)
    maxY = Math.max(maxY, y)
  }
  return {
    x: minX * frame.width,
    y: minY * frame.height,
    width: (maxX - minX) * frame.width,
    height: (maxY - minY) * frame.height,
  }
}

/**
 * Maps a rect from the camera frame to a view that shows the frame with
 * `object-fit: cover`, optionally mirrored like a selfie preview.
 */
export function frameToView(
  rect: Rect,
  frame: Size,
  view: Size,
  mirrored: boolean,
): Rect {
  const scale = Math.max(view.width / frame.width, view.height / frame.height)
  const offsetX = (view.width - frame.width * scale) / 2
  const offsetY = (view.height - frame.height * scale) / 2
  const x = offsetX + rect.x * scale
  const width = rect.width * scale
  return {
    x: mirrored ? view.width - x - width : x,
    y: offsetY + rect.y * scale,
    width,
    height: rect.height * scale,
  }
}

/**
 * Yaw, pitch and roll in degrees from MediaPipe's facial transformation
 * matrix (4x4, column-major). The rules only compare absolute values, so the
 * sign convention does not matter. Columns are normalized because the matrix
 * can carry scale.
 */
export function headAngles(matrix: ArrayLike<number>): {
  yaw: number
  pitch: number
  roll: number
} {
  const at = (row: number, col: number) => matrix[col * 4 + row]!
  const norms = [0, 1, 2].map((col) =>
    Math.hypot(at(0, col), at(1, col), at(2, col)) || 1,
  )
  const r = (row: number, col: number) => at(row, col) / norms[col]!
  const degrees = (radians: number) => (radians * 180) / Math.PI
  return {
    yaw: degrees(Math.asin(Math.max(-1, Math.min(1, -r(2, 0))))),
    pitch: degrees(Math.atan2(r(2, 1), r(2, 2))),
    roll: degrees(Math.atan2(r(1, 0), r(0, 0))),
  }
}

/** One MediaPipe face, ready for evaluateFaces(). */
export function toFaceSample(
  landmarks: Landmark[],
  matrix: ArrayLike<number> | undefined,
  blendshapes: { categoryName: string; score: number }[] | undefined,
  frame: Size,
  view: Size,
  mirrored: boolean,
): FaceSample {
  const angles = matrix != null ? headAngles(matrix) : { yaw: 0, pitch: 0, roll: 0 }
  // MediaPipe reports how closed each eye is. Missing means unknown.
  const openness = (name: string) => {
    const blink = blendshapes?.find((shape) => shape.categoryName === name)
    return blink == null ? undefined : 1 - blink.score
  }
  // Landmarks are 0-1 on each axis; scale to pixels so distances compare.
  const at = (index: number) => {
    const point = landmarks[index]
    return point == null
      ? undefined
      : { x: point.x * frame.width, y: point.y * frame.height }
  }
  const lips = [MESH.upperInnerLip, MESH.lowerInnerLip, MESH.leftCorner, MESH.rightCorner].map(at)
  const [upper, lower, left, right] = lips
  const mouthOpen =
    upper && lower && left && right ? mouthOpenness(upper, lower, left, right) : undefined
  return {
    bounds: frameToView(landmarkBounds(landmarks, frame), frame, view, mirrored),
    ...angles,
    leftEyeOpen: openness('eyeBlinkLeft'),
    rightEyeOpen: openness('eyeBlinkRight'),
    mouthOpen,
    ...expressionFromBlendshapes(blendshapes),
  }
}
