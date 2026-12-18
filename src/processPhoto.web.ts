import { analyzeExpression } from './expression'
import {
  analyzeBackground,
  analyzeClothing,
  analyzeLighting,
  analyzeSharpness,
} from './analysis'
import type { Pixels, Segmentation } from './analysis'
import { clipRect, idCrop } from './crop'
import { check, summarize } from './rules'
import type {
  CapturedPhoto,
  Check,
  Evaluation,
  FaceCaptureRules,
  FaceSample,
  Rect,
} from './types'

const WORKING_HEIGHT = 1600
const ANALYSIS_HEIGHT = 320
const FACE_SIZE = 256

export interface ProcessedPhoto {
  evaluation: Evaluation
  /** Missing only when no single face was found in the photo. */
  photo?: CapturedPhoto
}

/** Finds faces in a canvas. Bounds are in that canvas's pixels. */
/** Faces in `canvas`, with bounds in its pixels. */
export type DetectFaces = (canvas: HTMLCanvasElement) => FaceSample[]

/** Labels every pixel of a canvas (person, clothes, background...). */
export type SegmentPerson = (canvas: HTMLCanvasElement) => Segmentation

function makeCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  return canvas
}

function context(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (ctx == null) throw new Error('Canvas 2D is not available')
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  return ctx
}

/** Copies a region of `source` into a new canvas of the given size. */
function draw(
  source: CanvasImageSource,
  region: Rect,
  width: number,
  height: number,
): HTMLCanvasElement {
  const canvas = makeCanvas(width, height)
  context(canvas).drawImage(
    source,
    region.x,
    region.y,
    region.width,
    region.height,
    0,
    0,
    canvas.width,
    canvas.height,
  )
  return canvas
}

/** Halves until close to the target, so fine detail is averaged, not skipped. */
function shrink(
  source: HTMLCanvasElement,
  region: Rect,
  width: number,
  height: number,
): HTMLCanvasElement {
  let current = draw(source, region, region.width, region.height)
  while (current.height / 2 > height && current.width / 2 > width) {
    current = draw(
      current,
      { x: 0, y: 0, width: current.width, height: current.height },
      current.width / 2,
      current.height / 2,
    )
  }
  return draw(
    current,
    { x: 0, y: 0, width: current.width, height: current.height },
    width,
    height,
  )
}

function pixelsOf(canvas: HTMLCanvasElement): Pixels {
  const image = context(canvas).getImageData(0, 0, canvas.width, canvas.height)
  return {
    data: new Uint8Array(image.data.buffer),
    width: image.width,
    height: image.height,
    format: 'RGBA',
  }
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob != null ? resolve(blob) : reject(new Error('JPEG encoding failed'))),
      'image/jpeg',
      quality,
    ),
  )
}

/**
 * Web version of processPhoto. `frame` is an un-mirrored camera frame; browsers
 * already deliver it upright, so there is no rotation to bake in.
 * The returned `photo.uri` is a blob: URL. Revoke it once you have uploaded it.
 */
export async function processPhoto(
  frame: HTMLCanvasElement,
  detectFaces: DetectFaces,
  segmentPerson: SegmentPerson,
  rules: FaceCaptureRules,
  aspectRatio: number,
): Promise<ProcessedPhoto> {
  const scale = Math.min(1, WORKING_HEIGHT / frame.height)
  const upright =
    scale === 1
      ? frame
      : draw(
          frame,
          { x: 0, y: 0, width: frame.width, height: frame.height },
          frame.width * scale,
          frame.height * scale,
        )

  const faces = detectFaces(upright)
  const face = faces[0]
  const bounds = face?.bounds
  const faceCheck: Check = check(
    'photo-face',
    { count: faces.length },
    bounds == null ? 'photo-face-lost' : faces.length > 1 ? 'many-faces' : undefined,
  )
  if (bounds == null || faces.length > 1) {
    return { evaluation: summarize([faceCheck]) }
  }

  const crop = idCrop(bounds, upright, aspectRatio)
  const cropped = draw(upright, crop, crop.width, crop.height)

  const checks: Check[] = [faceCheck]
  if (rules.checkExpression) {
    checks.push(analyzeExpression('photo-expression', face!, rules))
  }
  if (rules.checkSharpness) {
    const box = clipRect(bounds, upright)
    const small = shrink(upright, box, FACE_SIZE, FACE_SIZE)
    checks.push(analyzeSharpness(pixelsOf(small), rules))
  }
  if (rules.checkLighting || rules.checkBackground || rules.checkClothing) {
    const ratio = ANALYSIS_HEIGHT / crop.height
    const small = shrink(
      cropped,
      { x: 0, y: 0, width: crop.width, height: crop.height },
      crop.width * ratio,
      ANALYSIS_HEIGHT,
    )
    const pixels = pixelsOf(small)
    const faceInCrop = {
      x: (bounds.x - crop.x) * ratio,
      y: (bounds.y - crop.y) * ratio,
      width: bounds.width * ratio,
      height: bounds.height * ratio,
    }
    const segmentation =
      rules.checkBackground || rules.checkClothing ? segmentPerson(small) : undefined
    if (rules.checkLighting) checks.push(analyzeLighting(pixels, faceInCrop, rules))
    if (rules.checkBackground) {
      checks.push(analyzeBackground(pixels, faceInCrop, rules, segmentation))
    }
    if (rules.checkClothing && segmentation != null) {
      checks.push(analyzeClothing(segmentation, faceInCrop, rules))
    }
  }

  const blob = await toJpeg(cropped, 0.92)
  return {
    evaluation: summarize(checks),
    photo: {
      uri: URL.createObjectURL(blob),
      width: cropped.width,
      height: cropped.height,
    },
  }
}
