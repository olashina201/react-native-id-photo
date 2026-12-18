import { describe, expect, it } from 'vitest'
import {
  analyzeExpression,
  expressionFromBlendshapes,
  mouthOpenness,
  mouthOpennessFromContours,
} from '../expression'
import { DEFAULT_RULES, evaluateFaces } from '../rules'

const hint = (face: Parameters<typeof analyzeExpression>[1]) =>
  analyzeExpression('expression', face, DEFAULT_RULES).hint

describe('mouth openness', () => {
  it('is the lip gap over the mouth width', () => {
    const value = mouthOpenness({ x: 50, y: 100 }, { x: 50, y: 110 }, { x: 25, y: 105 }, { x: 75, y: 105 })
    expect(value).toBeCloseTo(0.2)
  })

  it('reads ML Kit contours whichever way they run', () => {
    // Lips 4 px apart at the centre, mouth 40 px wide.
    const across = (y: number, n: number) =>
      Array.from({ length: n }, (_, i) => ({ x: 30 + (40 * i) / (n - 1), y }))
    const contours = {
      UPPER_LIP_TOP: across(95, 11),
      UPPER_LIP_BOTTOM: across(100, 9),
      LOWER_LIP_TOP: across(104, 9).reverse(),
    }
    expect(mouthOpennessFromContours(contours)).toBeCloseTo(0.1)
    expect(mouthOpennessFromContours(undefined)).toBeUndefined()
    expect(mouthOpennessFromContours({ UPPER_LIP_BOTTOM: [] })).toBeUndefined()
  })
})

describe('expression', () => {
  it('passes a neutral face, and a face nothing could be measured on', () => {
    expect(hint({ mouthOpen: 0.02, smile: 0.1, grimace: 0.05 })).toBeUndefined()
    expect(hint({})).toBeUndefined()
  })

  it('asks to close a mouth open wide or showing teeth', () => {
    expect(hint({ mouthOpen: 0.35 })).toBe('close-mouth')
    // Mouth first: it is the more specific fix.
    expect(hint({ mouthOpen: 0.3, smile: 0.95 })).toBe('close-mouth')
  })

  it('rejects a broad smile and a pulled face', () => {
    expect(hint({ mouthOpen: 0.03, smile: 0.95 })).toBe('neutral-face')
    expect(hint({ grimace: 0.8 })).toBe('neutral-face')
  })

  it('takes the stronger side from MediaPipe blendshapes', () => {
    const shapes = [
      { categoryName: 'mouthSmileLeft', score: 0.2 },
      { categoryName: 'mouthSmileRight', score: 0.7 },
      { categoryName: 'tongueOut', score: 0.9 },
      { categoryName: 'cheekPuff', score: 0.1 },
    ]
    expect(expressionFromBlendshapes(shapes)).toEqual({ smile: 0.7, grimace: 0.9 })
    expect(expressionFromBlendshapes(undefined)).toEqual({})
  })

  it('is a live rule that can be turned off', () => {
    const face = {
      bounds: { x: 96, y: 96, width: 208, height: 208 },
      yaw: 0,
      pitch: 0,
      roll: 0,
      mouthOpen: 0.4,
    }
    const circle = { cx: 200, cy: 200, radius: 160 }
    expect(evaluateFaces([face], circle, DEFAULT_RULES).hint).toBe('close-mouth')
    expect(
      evaluateFaces([face], circle, { ...DEFAULT_RULES, checkExpression: false }).passed,
    ).toBe(true)
  })
})
