import { analyzeExpression } from './expression'
import type {
  Check,
  Circle,
  Evaluation,
  FaceCaptureRules,
  FaceSample,
  HintCode,
} from './types'

export const DEFAULT_RULES: FaceCaptureRules = {
  minFaceSize: 0.55,
  maxFaceSize: 0.75,
  maxOffset: 0.1,
  maxYaw: 10,
  maxPitch: 12,
  maxRoll: 10,
  minEyeOpen: 0.6,

  checkExpression: true,
  maxMouthOpen: 0.12,
  maxSmile: 0.7,
  maxGrimace: 0.5,

  checkLighting: true,
  minFaceHighlight: 70,
  maxOverexposed: 0.1,
  maxSideDifference: 0.35,

  checkSharpness: true,
  minSharpness: 0.004,

  checkBackground: true,
  maxBackgroundClutter: 0.15,
  maxBackgroundEdges: 0.05,
  maxPatchClutter: 0.2,
  maxPatchEdges: 0.06,
  maxBackgroundSideDifference: 60,
  minBackgroundBrightness: 100,

  checkClothing: true,
  maxBareSkin: 0.6,
}

export function summarize(checks: Check[]): Evaluation {
  const failed = checks.find((check) => !check.passed)
  return { passed: failed == null, checks, hint: failed?.hint }
}

export function check(
  id: Check['id'],
  values: Record<string, number>,
  hint: HintCode | undefined,
): Check {
  return { id, passed: hint == null, hint, values }
}

/**
 * Live rules. Checks run in the order a person should fix them, so the first
 * failure is the hint to show.
 */
export function evaluateFaces(
  faces: FaceSample[],
  circle: Circle,
  rules: FaceCaptureRules,
): Evaluation {
  const face = faces[0]
  if (face == null || faces.length > 1) {
    return summarize([
      check(
        'one-face',
        { count: faces.length },
        face == null ? 'no-face' : 'many-faces',
      ),
    ])
  }

  const { bounds } = face
  const diameter = circle.radius * 2
  const size = bounds.height / diameter
  const offset =
    Math.hypot(
      bounds.x + bounds.width / 2 - circle.cx,
      bounds.y + bounds.height / 2 - circle.cy,
    ) / diameter
  // Treat the face as an ellipse: the corners of its box are empty space.
  const reach = offset + Math.max(bounds.width, bounds.height) / 2 / diameter

  const isTurned =
    Math.abs(face.yaw) > rules.maxYaw ||
    Math.abs(face.pitch) > rules.maxPitch ||
    Math.abs(face.roll) > rules.maxRoll

  // The detector can fail to score an eye. Unknown is not the same as closed.
  const eyes = [face.leftEyeOpen, face.rightEyeOpen].filter(
    (value): value is number => value != null && value >= 0,
  )
  const eyeOpen = eyes.length > 0 ? Math.min(...eyes) : 1

  return summarize([
    check('one-face', { count: 1 }, undefined),
    check(
      'distance',
      { size },
      size > rules.maxFaceSize
        ? 'move-back'
        : size < rules.minFaceSize
          ? 'move-closer'
          : undefined,
    ),
    check(
      'centered',
      { offset, reach },
      offset > rules.maxOffset || reach > 0.5 ? 'center-face' : undefined,
    ),
    check(
      'straight',
      { yaw: face.yaw, pitch: face.pitch, roll: face.roll },
      isTurned ? 'look-straight' : undefined,
    ),
    check(
      'eyes-open',
      { eyeOpen },
      eyeOpen < rules.minEyeOpen ? 'open-eyes' : undefined,
    ),
    ...(rules.checkExpression ? [analyzeExpression('expression', face, rules)] : []),
  ])
}

/**
 * Becomes ready once the rules have passed for `holdMs`. Failures shorter than
 * `graceMs` (one bad frame, a blink) pause the hold instead of resetting it.
 */
export class HoldTimer {
  private startedAt: number | undefined
  private lastPassAt: number | undefined

  constructor(
    private readonly holdMs: number,
    private readonly graceMs = 200,
  ) {}

  update(passed: boolean, now: number): { progress: number; ready: boolean } {
    if (passed) {
      if (this.lastPassAt == null || now - this.lastPassAt > this.graceMs) {
        this.startedAt = now
      }
      this.lastPassAt = now
    } else if (
      this.lastPassAt != null &&
      now - this.lastPassAt > this.graceMs
    ) {
      this.reset()
    }

    if (this.startedAt == null) return { progress: 0, ready: false }
    const progress =
      this.holdMs <= 0
        ? 1
        : Math.min(1, ((this.lastPassAt ?? now) - this.startedAt) / this.holdMs)
    return { progress, ready: passed && progress >= 1 }
  }

  reset(): void {
    this.startedAt = undefined
    this.lastPassAt = undefined
  }
}
