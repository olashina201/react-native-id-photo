import { describe, expect, it } from 'vitest'
import {
  analyzeBackground,
  analyzeClothing,
  analyzeLighting,
  analyzeSharpness,
  SEGMENT,
} from '../analysis'
import type { Pixels, Segmentation } from '../analysis'
import { idCrop } from '../crop'
import { DEFAULT_RULES, evaluateFaces, HoldTimer } from '../rules'
import type { FaceSample } from '../types'

const circle = { cx: 200, cy: 300, radius: 160 }

function face(overrides: Partial<FaceSample> = {}, size = 208): FaceSample {
  return {
    bounds: { x: 200 - size / 2, y: 300 - size / 2, width: size, height: size },
    yaw: 0,
    pitch: 0,
    roll: 0,
    leftEyeOpen: 0.95,
    rightEyeOpen: 0.95,
    ...overrides,
  }
}
const hintFor = (...faces: FaceSample[]) =>
  evaluateFaces(faces, circle, DEFAULT_RULES).hint

describe('live rules', () => {
  it('accepts a centred, straight face', () => {
    expect(evaluateFaces([face()], circle, DEFAULT_RULES).passed).toBe(true)
  })
  it('gives the right hint for each problem', () => {
    expect(hintFor()).toBe('no-face')
    expect(hintFor(face(), face())).toBe('many-faces')
    expect(hintFor(face({}, 120))).toBe('move-closer')
    expect(hintFor(face({}, 280))).toBe('move-back')
    expect(
      hintFor(face({ bounds: { x: 150, y: 196, width: 208, height: 208 } })),
    ).toBe('center-face')
    expect(hintFor(face({ yaw: -20 }))).toBe('look-straight')
    expect(hintFor(face({ roll: 15 }))).toBe('look-straight')
    expect(hintFor(face({ leftEyeOpen: 0.1 }))).toBe('open-eyes')
  })
  it('does not treat an unscored eye as closed', () => {
    expect(
      hintFor(face({ leftEyeOpen: undefined, rightEyeOpen: undefined })),
    ).toBeUndefined()
  })
})

describe('HoldTimer', () => {
  it('is ready after holding', () => {
    const timer = new HoldTimer(800)
    for (let t = 0; t < 800; t += 100) {
      expect(timer.update(true, t).ready).toBe(false)
    }
    expect(timer.update(true, 800).ready).toBe(true)
  })
  it('survives one bad frame but not a real break', () => {
    const timer = new HoldTimer(300)
    timer.update(true, 0)
    timer.update(false, 100)
    expect(timer.update(true, 200).progress).toBeGreaterThan(0.5)
    timer.update(false, 500)
    expect(timer.update(true, 600)).toEqual({ progress: 0, ready: false })
  })
})

describe('idCrop', () => {
  it('stays inside the image and keeps the aspect ratio', () => {
    const image = { width: 1200, height: 1600 }
    for (const bounds of [
      { x: 350, y: 500, width: 500, height: 500 },
      { x: 0, y: 0, width: 400, height: 400 },
      { x: 700, y: 1100, width: 500, height: 500 },
      { x: 100, y: 100, width: 1000, height: 1000 },
    ]) {
      const crop = idCrop(bounds, image, 3 / 4)
      expect(crop.x).toBeGreaterThanOrEqual(0)
      expect(crop.y).toBeGreaterThanOrEqual(0)
      expect(crop.x + crop.width).toBeLessThanOrEqual(image.width)
      expect(crop.y + crop.height).toBeLessThanOrEqual(image.height)
      expect(crop.width / crop.height).toBeCloseTo(0.75, 2)
    }
  })
})

type Color = [number, number, number]
const W = 240
const H = 320
const box = { x: 43, y: 73, width: 154, height: 154 }

function portrait(
  wall: (x: number, y: number) => Color,
  skin: (x: number, y: number) => Color,
  format: 'RGBA' | 'BGRA' = 'RGBA',
): Pixels {
  const data = new Uint8Array(W * H * 4)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const isFace = ((x - 120) / 70) ** 2 + ((y - 150) / 85) ** 2 < 1
      const isBody = y > 235 && Math.abs(x - 120) < 40 + (y - 235) * 2
      const [r, g, b] = isFace ? skin(x, y) : isBody ? [40, 40, 90] : wall(x, y)
      const i = (y * W + x) * 4
      data.set(format === 'RGBA' ? [r, g, b, 255] : [b, g, r, 255], i)
    }
  }
  return { data, width: W, height: H, format }
}
const white = (): Color => [225, 225, 220]
const lightSkin = (): Color => [220, 180, 160]
// Well-lit dark skin: low average brightness with normal highlights.
const darkSkin = (x: number, y: number): Color =>
  (x + y) % 5 === 0 ? [130, 95, 80] : [75, 50, 40]

describe('background', () => {
  const hint = (wall: (x: number, y: number) => Color) =>
    analyzeBackground(portrait(wall, lightSkin), box, DEFAULT_RULES).hint

  it('accepts plain walls, including coloured and softly shaded ones', () => {
    expect(hint(white)).toBeUndefined()
    expect(hint(() => [60, 110, 170])).toBeUndefined()
    expect(hint((x) => [225 - x / 8, 225 - x / 8, 220 - x / 8])).toBeUndefined()
  })
  it('rejects clutter, patterns and split backgrounds', () => {
    expect(
      hint((x, y) => (x > 205 && y < 130 ? [60, 30, 20] : white())),
    ).toBe('busy-background')
    expect(hint((x) => (x % 16 < 8 ? [230, 230, 230] : [120, 120, 120]))).toBe(
      'busy-background',
    )
    expect(hint((x) => (x < 120 ? white() : [70, 90, 60]))).toBe(
      'busy-background',
    )
  })
  it('rejects a dark wall by default, where clutter cannot be seen', () => {
    expect(hint(() => [35, 35, 38])).toBe('dark-background')
  })
  it('can require a light wall', () => {
    const pixels = portrait(() => [50, 60, 80], lightSkin)
    expect(
      analyzeBackground(pixels, box, {
        ...DEFAULT_RULES,
        minBackgroundBrightness: 150,
      }).hint,
    ).toBe('dark-background')
  })
  it('reads BGRA (iOS) and RGBA (Android) the same way', () => {
    const blue = (): Color => [60, 110, 170]
    expect(
      analyzeBackground(portrait(blue, lightSkin, 'BGRA'), box, DEFAULT_RULES),
    ).toEqual(
      analyzeBackground(portrait(blue, lightSkin, 'RGBA'), box, DEFAULT_RULES),
    )
  })
})

// Same shapes as portrait(): face ellipse, body below it, wall elsewhere.
const isFace = (x: number, y: number) =>
  ((x - 120) / 70) ** 2 + ((y - 150) / 85) ** 2 < 1
const isBody = (x: number, y: number) =>
  y > 235 && Math.abs(x - 120) < 40 + (y - 235) * 2
// Wide hair or a gele: reaches the area beside the head.
const isWideHair = (x: number, y: number) =>
  !isFace(x, y) && ((x - 120) / 118) ** 2 + ((y - 140) / 120) ** 2 < 1

function segmentation(
  body: number,
  options: { hair?: boolean; showBody?: boolean } = {},
): Segmentation {
  const data = new Uint8Array(W * H)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      data[y * W + x] = isFace(x, y)
        ? SEGMENT.faceSkin
        : options.hair && isWideHair(x, y)
          ? SEGMENT.hair
          : isBody(x, y) && options.showBody !== false
            ? body
            : SEGMENT.background
    }
  }
  return { data, width: W, height: H }
}

describe('background with a segmentation mask', () => {
  const withHair = (wall: (x: number, y: number) => Color) =>
    portrait(
      (x, y) => (isWideHair(x, y) ? [30, 25, 20] : wall(x, y)),
      lightSkin,
    )
  const mask = segmentation(SEGMENT.clothes, { hair: true })

  it('ignores wide hair that the guessed wall area would count as clutter', () => {
    expect(analyzeBackground(withHair(white), box, DEFAULT_RULES).hint).toBe(
      'busy-background',
    )
    expect(
      analyzeBackground(withHair(white), box, DEFAULT_RULES, mask).hint,
    ).toBeUndefined()
  })
  it('still rejects clutter and dark walls', () => {
    const cluttered = withHair((x, y) =>
      x < 80 && y < 80 ? [60, 30, 20] : white(),
    )
    expect(analyzeBackground(cluttered, box, DEFAULT_RULES, mask).hint).toBe(
      'busy-background',
    )
    expect(
      analyzeBackground(withHair(() => [35, 35, 38]), box, DEFAULT_RULES, mask)
        .hint,
    ).toBe('dark-background')
  })
})

describe('background patches', () => {
  const mask = segmentation(SEGMENT.clothes, { hair: true })
  const withHair = (wall: (x: number, y: number) => Color) =>
    portrait(
      (x, y) => (isWideHair(x, y) ? [30, 25, 20] : wall(x, y)),
      lightSkin,
    )
  // Deterministic camera-like noise, +-6 per channel.
  const noisy = (x: number, y: number): Color => {
    const n = ((x * 73856093) ^ (y * 19349663)) % 13
    const d = (n < 0 ? n + 13 : n) - 6
    return [225 + d, 225 + d, 220 + d]
  }

  it('flags one small object in a corner of an otherwise plain wall', () => {
    // A dark 30x30 object (a TV, a frame) in the top-right corner only.
    const corner = withHair((x, y) =>
      x >= 205 && x < 235 && y >= 5 && y < 35 ? [25, 25, 30] : noisy(x, y),
    )
    const result = analyzeBackground(corner, box, DEFAULT_RULES, mask)
    // On its own share of the whole wall it would pass.
    expect(result.values.clutter).toBeLessThan(DEFAULT_RULES.maxBackgroundClutter)
    expect(result.hint).toBe('busy-background')
  })

  it('passes a plain wall with camera noise and soft shading', () => {
    // Gets 30 darker towards the bottom, like light falling off.
    const shaded = withHair((x, y) => {
      const [r, g, b] = noisy(x, y)
      const fade = Math.round((y / H) * 30)
      return [r - fade, g - fade, b - fade]
    })
    const result = analyzeBackground(shaded, box, DEFAULT_RULES, mask)
    expect(result.hint).toBeUndefined()
  })
})

describe('clothing', () => {
  const hint = (mask: Segmentation) =>
    analyzeClothing(mask, box, DEFAULT_RULES).hint

  it('rejects bare shoulders and accepts clothes', () => {
    expect(hint(segmentation(SEGMENT.bodySkin))).toBe('bare-shoulders')
    expect(hint(segmentation(SEGMENT.clothes))).toBeUndefined()
  })
  it('does not judge when the shoulders are out of the picture', () => {
    expect(
      hint(segmentation(SEGMENT.bodySkin, { showBody: false })),
    ).toBeUndefined()
  })
})

describe('lighting', () => {
  const hint = (skin: (x: number, y: number) => Color) =>
    analyzeLighting(portrait(white, skin), box, DEFAULT_RULES).hint

  it('accepts well-lit light and dark skin', () => {
    expect(hint(lightSkin)).toBeUndefined()
    expect(hint(darkSkin)).toBeUndefined()
  })
  it('rejects dark, blown-out and one-sided light', () => {
    expect(hint(() => [35, 28, 25])).toBe('too-dark')
    expect(hint(() => [255, 255, 255])).toBe('too-bright')
    expect(hint((x) => (x < 120 ? [60, 50, 45] : [200, 170, 150]))).toBe(
      'uneven-light',
    )
  })
})

describe('sharpness', () => {
  it('rejects a smooth image and accepts a detailed one', () => {
    const smooth = portrait((x) => [x, x, x], (x) => [x, x, x])
    smooth.data.forEach((_, i) => {
      smooth.data[i] = Math.floor((i / 4) % W)
    })
    expect(analyzeSharpness(smooth, DEFAULT_RULES).hint).toBe('blurry')
    expect(
      analyzeSharpness(portrait(white, darkSkin), DEFAULT_RULES).hint,
    ).toBeUndefined()
  })
})
