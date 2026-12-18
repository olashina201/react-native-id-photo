import { check } from './rules'
import type { Check, FaceCaptureRules, Rect } from './types'

/** Tightly packed pixels, as returned by react-native-nitro-image. */
export interface Pixels {
  data: Uint8Array
  width: number
  height: number
  format: string
}

/**
 * Per-pixel classes from MediaPipe's selfie_multiclass_256x256 model, at the
 * same size as the pixels it describes.
 */
export interface Segmentation {
  data: Uint8Array
  width: number
  height: number
}

export const SEGMENT = {
  background: 0,
  hair: 1,
  bodySkin: 2,
  faceSkin: 3,
  clothes: 4,
  other: 5,
} as const

/**
 * Background pixels that are at least `margin` pixels away from anything
 * else, so the soft edge around the person isn't counted as clutter.
 */
function backgroundAwayFromPerson(
  segmentation: Segmentation,
  margin: number,
): Uint8Array {
  const { data, width, height } = segmentation
  const result = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let isClear = true
      for (let dy = -margin; dy <= margin && isClear; dy++) {
        const yy = y + dy
        if (yy < 0 || yy >= height) continue
        for (let dx = -margin; dx <= margin; dx++) {
          const xx = x + dx
          if (xx < 0 || xx >= width) continue
          if (data[yy * width + xx] !== SEGMENT.background) {
            isClear = false
            break
          }
        }
      }
      if (isClear) result[y * width + x] = 1
    }
  }
  return result
}

type Channels = { r: number; g: number; b: number; stride: number }

const CHANNELS: Record<string, Channels> = {
  RGBA: { r: 0, g: 1, b: 2, stride: 4 },
  RGBX: { r: 0, g: 1, b: 2, stride: 4 },
  BGRA: { r: 2, g: 1, b: 0, stride: 4 },
  BGRX: { r: 2, g: 1, b: 0, stride: 4 },
  ARGB: { r: 1, g: 2, b: 3, stride: 4 },
  XRGB: { r: 1, g: 2, b: 3, stride: 4 },
  ABGR: { r: 3, g: 2, b: 1, stride: 4 },
  XBGR: { r: 3, g: 2, b: 1, stride: 4 },
  RGB: { r: 0, g: 1, b: 2, stride: 3 },
  BGR: { r: 2, g: 1, b: 0, stride: 3 },
}

export function channelsOf(pixels: Pixels): Channels {
  const channels = CHANNELS[pixels.format]
  if (channels == null) {
    throw new Error(`Unsupported pixel format: ${pixels.format}`)
  }
  return channels
}

function toLuma(pixels: Pixels): Float32Array {
  const { r, g, b, stride } = channelsOf(pixels)
  const { data, width, height } = pixels
  const luma = new Float32Array(width * height)
  for (let i = 0, p = 0; i < luma.length; i++, p += stride) {
    luma[i] = 0.299 * data[p + r]! + 0.587 * data[p + g]! + 0.114 * data[p + b]!
  }
  return luma
}

/** Value at the given percentile of a 256-bin histogram. */
function percentile(
  histogram: Uint32Array,
  total: number,
  fraction: number,
): number {
  const target = total * fraction
  let seen = 0
  for (let value = 0; value < 256; value++) {
    seen += histogram[value]!
    if (seen >= target) return value
  }
  return 255
}

/**
 * Judges light by the face's highlights, clipping and left/right balance
 * instead of its average brightness. An average would reject well-lit people
 * with darker skin.
 */
export function analyzeLighting(
  pixels: Pixels,
  face: Rect,
  rules: FaceCaptureRules,
): Check {
  const luma = toLuma(pixels)
  const { width, height } = pixels
  const cx = face.x + face.width / 2
  const cy = face.y + face.height / 2
  // Stay inside the face, away from hair and background.
  const rx = face.width * 0.35
  const ry = face.height * 0.4

  const histogram = new Uint32Array(256)
  let total = 0
  let over = 0
  let leftSum = 0
  let leftCount = 0
  let rightSum = 0
  let rightCount = 0

  const top = Math.max(0, Math.ceil(cy - ry))
  const bottom = Math.min(height - 1, Math.floor(cy + ry))
  for (let y = top; y <= bottom; y++) {
    for (let x = 0; x < width; x++) {
      const dx = (x - cx) / rx
      const dy = (y - cy) / ry
      if (dx * dx + dy * dy > 1) continue
      const value = luma[y * width + x]!
      histogram[Math.min(255, Math.round(value))]!++
      total++
      if (value > 250) over++
      if (x < cx) {
        leftSum += value
        leftCount++
      } else {
        rightSum += value
        rightCount++
      }
    }
  }

  const highlight = percentile(histogram, total, 0.9)
  const overexposed = total > 0 ? over / total : 0
  const left = leftCount > 0 ? leftSum / leftCount : 0
  const right = rightCount > 0 ? rightSum / rightCount : 0
  const sideDifference = Math.abs(left - right) / Math.max(left, right, 1)

  return check(
    'lighting',
    { highlight, overexposed, sideDifference },
    highlight < rules.minFaceHighlight
      ? 'too-dark'
      : overexposed > rules.maxOverexposed
        ? 'too-bright'
        : sideDifference > rules.maxSideDifference
          ? 'uneven-light'
          : undefined,
  )
}

/**
 * Variance of the Laplacian divided by the variance of brightness. Dividing
 * stops low-contrast faces from being reported as blurry.
 * Expects an image of the face only, always resized to the same size.
 */
export function analyzeSharpness(
  facePixels: Pixels,
  rules: FaceCaptureRules,
): Check {
  const luma = toLuma(facePixels)
  const { width, height } = facePixels
  let n = 0
  let lapSum = 0
  let lapSquares = 0
  let sum = 0
  let squares = 0

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x
      const value = luma[i]!
      const laplacian =
        luma[i - 1]! +
        luma[i + 1]! +
        luma[i - width]! +
        luma[i + width]! -
        4 * value
      n++
      lapSum += laplacian
      lapSquares += laplacian * laplacian
      sum += value
      squares += value * value
    }
  }

  const lapVariance = lapSquares / n - (lapSum / n) ** 2
  const variance = squares / n - (sum / n) ** 2
  const sharpness = lapVariance / Math.max(variance, 1)
  return check(
    'sharpness',
    { sharpness },
    sharpness < rules.minSharpness ? 'blurry' : undefined,
  )
}

/**
 * Looks at the wall on each side of the head. Each side is compared with its
 * own median colour, so a soft shadow on one side is fine but furniture,
 * frames and people are not.
 *
 * With a segmentation mask, every background pixel is used. Without one, it
 * guesses: the area beside the head and above the shoulders. The guess can
 * include wide hair, hijabs and geles.
 */
/** The background is judged in patches about 1/6 of the picture across. */
const TILES_ACROSS = 6

export function analyzeBackground(
  pixels: Pixels,
  face: Rect,
  rules: FaceCaptureRules,
  segmentation?: Segmentation,
): Check {
  const { r, g, b, stride } = channelsOf(pixels)
  const { data, width, height } = pixels
  const luma = toLuma(pixels)
  const cx = face.x + face.width / 2
  const cy = face.y + face.height / 2
  // Room for ears and hair beside the face, and more hair above it.
  const rx = face.width * 0.68
  const ry = face.height * 0.95
  if (
    segmentation != null &&
    (segmentation.width !== width || segmentation.height !== height)
  ) {
    throw new Error('Segmentation size must match the pixels')
  }
  const wall =
    segmentation != null ? backgroundAwayFromPerson(segmentation, 2) : null
  const bottom =
    wall != null
      ? height - 1
      : Math.min(height - 1, Math.floor(cy + face.height * 0.1))

  const isWall = (x: number, y: number): boolean => {
    if (wall != null) return wall[y * width + x] === 1
    const dx = (x - cx) / rx
    if (y >= cy) return Math.abs(dx) > 1
    const dy = (y - cy) / ry
    return dx * dx + dy * dy > 1
  }

  const histograms = [0, 1].map(() => [
    new Uint32Array(256),
    new Uint32Array(256),
    new Uint32Array(256),
  ])
  const counts = [0, 0]
  for (let y = 1; y < bottom; y++) {
    for (let x = 1; x < width - 1; x++) {
      if (!isWall(x, y)) continue
      const side = x < cx ? 0 : 1
      const p = (y * width + x) * stride
      histograms[side]![0]![data[p + r]!]!++
      histograms[side]![1]![data[p + g]!]!++
      histograms[side]![2]![data[p + b]!]!++
      counts[side]!++
    }
  }

  const total = counts[0]! + counts[1]!
  const coverage = total / (width * height)
  if (Math.min(counts[0]!, counts[1]!) < width * height * 0.005) {
    // The head fills the picture, so there is no wall to judge.
    return check('background', { coverage }, 'move-back')
  }

  const medians = histograms.map((side, index) =>
    side.map((histogram) => percentile(histogram, counts[index]!, 0.5)),
  )

  // Judge each patch of wall on its own too, so one object in a corner is
  // caught even when the rest of the wall is plain.
  const tileSize = Math.max(8, Math.round(Math.min(width, height) / TILES_ACROSS))
  const tilesX = Math.ceil(width / tileSize)
  const tileWall = new Uint32Array(tilesX * Math.ceil(height / tileSize))
  const tileClutter = new Uint32Array(tileWall.length)
  const tileEdges = new Uint32Array(tileWall.length)

  let clutter = 0
  let edges = 0
  for (let y = 1; y < bottom; y++) {
    for (let x = 1; x < width - 1; x++) {
      if (!isWall(x, y)) continue
      const median = medians[x < cx ? 0 : 1]!
      const i = y * width + x
      const p = i * stride
      const tile = Math.floor(y / tileSize) * tilesX + Math.floor(x / tileSize)
      tileWall[tile]!++
      const distance = Math.hypot(
        data[p + r]! - median[0]!,
        data[p + g]! - median[1]!,
        data[p + b]! - median[2]!,
      )
      if (distance > 45) {
        clutter++
        tileClutter[tile]!++
      }
      const gradient = Math.hypot(
        luma[i + 1]! - luma[i - 1]!,
        luma[i + width]! - luma[i - width]!,
      )
      if (gradient > 30) {
        edges++
        tileEdges[tile]!++
      }
    }
  }

  // Patches that are mostly person are skipped: their few wall pixels sit on
  // the outline, where hair and mask edges look like clutter.
  let patchClutter = 0
  let patchEdges = 0
  const minWall = tileSize * tileSize * 0.4
  for (let t = 0; t < tileWall.length; t++) {
    const n = tileWall[t]!
    if (n < minWall) continue
    patchClutter = Math.max(patchClutter, tileClutter[t]! / n)
    patchEdges = Math.max(patchEdges, tileEdges[t]! / n)
  }

  const [a, z] = medians as [number[], number[]]
  const sideDifference = Math.hypot(a[0]! - z[0]!, a[1]! - z[1]!, a[2]! - z[2]!)
  const lumaOf = (c: number[]) => 0.299 * c[0]! + 0.587 * c[1]! + 0.114 * c[2]!
  const brightness = Math.min(lumaOf(a), lumaOf(z))
  const clutterShare = clutter / total
  const edgeShare = edges / total

  const isBusy =
    clutterShare > rules.maxBackgroundClutter ||
    edgeShare > rules.maxBackgroundEdges ||
    patchClutter > rules.maxPatchClutter ||
    patchEdges > rules.maxPatchEdges ||
    sideDifference > rules.maxBackgroundSideDifference

  return check(
    'background',
    {
      clutter: clutterShare,
      edges: edgeShare,
      patchClutter,
      patchEdges,
      sideDifference,
      brightness,
      coverage,
    },
    isBusy
      ? 'busy-background'
      : brightness < rules.minBackgroundBrightness
        ? 'dark-background'
        : undefined,
  )
}

/**
 * Share of bare skin, against clothes, on the shoulders and chest. The neck is
 * skipped because it shows above any neckline. Needs a segmentation mask.
 */
export function analyzeClothing(
  segmentation: Segmentation,
  face: Rect,
  rules: FaceCaptureRules,
): Check {
  const { data, width, height } = segmentation
  const cx = face.x + face.width / 2
  const neck = face.width * 0.35
  const top = Math.max(0, Math.ceil(face.y + face.height * 1.15))
  let skin = 0
  let clothes = 0
  for (let y = top; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (Math.abs(x - cx) < neck) continue
      const value = data[y * width + x]
      if (value === SEGMENT.bodySkin) skin++
      else if (value === SEGMENT.clothes) clothes++
    }
  }
  const visible = (skin + clothes) / (width * height)
  const bareSkin = skin + clothes > 0 ? skin / (skin + clothes) : 0
  // When the shoulders are out of the picture there is nothing to judge.
  return check(
    'clothing',
    { bareSkin, visible },
    visible >= 0.02 && bareSkin > rules.maxBareSkin ? 'bare-shoulders' : undefined,
  )
}
