import { describe, expect, it } from 'vitest'
import { frameToView, headAngles, landmarkBounds, toFaceSample } from '../landmarks'

/** Column-major 4x4 for rotations about Y (yaw), then X (pitch), then Z (roll). */
function matrixFor(yawDeg: number, pitchDeg = 0, rollDeg = 0, scale = 1) {
  const [y, p, r] = [yawDeg, pitchDeg, rollDeg].map((d) => (d * Math.PI) / 180) as [
    number,
    number,
    number,
  ]
  const Rz = [
    [Math.cos(r), -Math.sin(r), 0],
    [Math.sin(r), Math.cos(r), 0],
    [0, 0, 1],
  ]
  const Ry = [
    [Math.cos(y), 0, Math.sin(y)],
    [0, 1, 0],
    [-Math.sin(y), 0, Math.cos(y)],
  ]
  const Rx = [
    [1, 0, 0],
    [0, Math.cos(p), -Math.sin(p)],
    [0, Math.sin(p), Math.cos(p)],
  ]
  const mul = (a: number[][], b: number[][]) =>
    a.map((row) => b[0]!.map((_, j) => row.reduce((s, v, k) => s + v * b[k]![j]!, 0)))
  const R = mul(mul(Rz, Ry), Rx)
  const m = new Array(16).fill(0)
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) m[col * 4 + row] = R[row]![col]! * scale
  }
  m[15] = 1
  return m
}

describe('web landmarks', () => {
  it('reads head angles from the transformation matrix, ignoring scale', () => {
    const angles = headAngles(matrixFor(15, -8, 5, 40))
    expect(angles.yaw).toBeCloseTo(15, 5)
    expect(angles.pitch).toBeCloseTo(-8, 5)
    expect(angles.roll).toBeCloseTo(5, 5)
  })

  it('maps a frame rect to a mirrored, cover-fitted view', () => {
    // 1280x720 frame shown in a 400x800 portrait view: scale 800/720, the
    // frame overflows left and right.
    const frame = { width: 1280, height: 720 }
    const view = { width: 400, height: 800 }
    const scale = 800 / 720
    const offsetX = (400 - 1280 * scale) / 2
    const rect = { x: 600, y: 300, width: 80, height: 90 }
    const plain = frameToView(rect, frame, view, false)
    expect(plain.x).toBeCloseTo(offsetX + 600 * scale)
    expect(plain.height).toBeCloseTo(90 * scale)
    const mirrored = frameToView(rect, frame, view, true)
    expect(mirrored.x + mirrored.width / 2).toBeCloseTo(
      400 - (plain.x + plain.width / 2),
    )
  })

  it('builds a face sample with eye openness from blink scores', () => {
    const landmarks = [
      { x: 0.4, y: 0.3 },
      { x: 0.6, y: 0.7 },
    ]
    const frame = { width: 100, height: 100 }
    const bounds = landmarkBounds(landmarks, frame)
    expect(bounds.x).toBeCloseTo(40)
    expect(bounds.width).toBeCloseTo(20)
    expect(bounds.height).toBeCloseTo(40)
    const sample = toFaceSample(
      landmarks,
      matrixFor(0),
      [
        { categoryName: 'eyeBlinkLeft', score: 0.9 },
        { categoryName: 'eyeBlinkRight', score: 0.1 },
      ],
      frame,
      frame,
      true,
    )
    expect(sample.leftEyeOpen).toBeCloseTo(0.1)
    expect(sample.rightEyeOpen).toBeCloseTo(0.9)
    expect(sample.bounds.x).toBeCloseTo(40)
    expect(Math.abs(sample.yaw)).toBeLessThan(1e-6)
  })
})
