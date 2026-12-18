import { check } from './rules'
import type { Check, FaceCaptureRules, FaceSample } from './types'

export interface Point {
  x: number
  y: number
}

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)
const middle = (points: Point[]) => points[Math.floor(points.length / 2)]

/**
 * How far the lips are apart: the gap between the inner lips at the centre,
 * divided by the mouth's width. About 0 when closed; teeth show from ~0.1.
 */
export function mouthOpenness(
  upperInner: Point,
  lowerInner: Point,
  leftCorner: Point,
  rightCorner: Point,
): number | undefined {
  const width = distance(leftCorner, rightCorner)
  if (!(width > 0)) return undefined
  return distance(upperInner, lowerInner) / width
}

/** ML Kit lip contours, in any one coordinate space. */
export interface LipContours {
  UPPER_LIP_TOP?: Point[]
  UPPER_LIP_BOTTOM?: Point[]
  LOWER_LIP_TOP?: Point[]
}

/** Mouth openness from ML Kit contours. Undefined when the lips weren't found. */
export function mouthOpennessFromContours(
  contours: LipContours | undefined,
): number | undefined {
  const upper = contours?.UPPER_LIP_BOTTOM
  const lower = contours?.LOWER_LIP_TOP
  // The outer upper lip runs from one mouth corner to the other.
  const outline = contours?.UPPER_LIP_TOP ?? upper
  if (upper == null || lower == null || outline == null) return undefined
  if (upper.length === 0 || lower.length === 0 || outline.length < 2) return undefined
  // Middle points don't depend on which way each contour runs.
  return mouthOpenness(
    middle(upper)!,
    middle(lower)!,
    outline[0]!,
    outline[outline.length - 1]!,
  )
}

/** MediaPipe face mesh points: inner lips at the centre, and mouth corners. */
export const MESH = { upperInnerLip: 13, lowerInnerLip: 14, leftCorner: 61, rightCorner: 291 }

/**
 * Blendshapes that are never part of a neutral ID photo face. Not mouthPucker
 * or mouthFunnel: a relaxed mouth with full lips scored 0.66 for pucker. An
 * "O" mouth parts the lips, which mouthOpen already catches.
 */
const GRIMACES = ['tongueOut', 'cheekPuff']

/** smile and grimace (0-1) from MediaPipe blendshapes. */
export function expressionFromBlendshapes(
  blendshapes: { categoryName: string; score: number }[] | undefined,
): { smile?: number; grimace?: number } {
  if (blendshapes == null) return {}
  const score = (name: string) =>
    blendshapes.find((shape) => shape.categoryName === name)?.score
  const smiles = ['mouthSmileLeft', 'mouthSmileRight']
    .map(score)
    .filter((value): value is number => value != null)
  const grimaces = GRIMACES.map(score).filter(
    (value): value is number => value != null,
  )
  return {
    smile: smiles.length > 0 ? Math.max(...smiles) : undefined,
    grimace: grimaces.length > 0 ? Math.max(...grimaces) : undefined,
  }
}

/**
 * Neutral expression: mouth closed, no broad smile, no faces pulled.
 * Unknown measurements pass: the detector can't always score them.
 */
export function analyzeExpression(
  id: 'expression' | 'photo-expression',
  face: Pick<FaceSample, 'smile' | 'mouthOpen' | 'grimace'>,
  rules: FaceCaptureRules,
): Check {
  const values: Record<string, number> = {}
  if (face.mouthOpen != null) values.mouthOpen = face.mouthOpen
  if (face.smile != null) values.smile = face.smile
  if (face.grimace != null) values.grimace = face.grimace
  const hint =
    (face.mouthOpen ?? 0) > rules.maxMouthOpen
      ? 'close-mouth'
      : (face.smile ?? 0) > rules.maxSmile || (face.grimace ?? 0) > rules.maxGrimace
        ? 'neutral-face'
        : undefined
  return check(id, values, hint)
}
