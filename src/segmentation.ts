import { channelsOf } from './analysis'
import type { Pixels, Segmentation } from './analysis'

/**
 * Input and output of MediaPipe's selfie_multiclass_256x256.tflite when run
 * directly (on iOS and Android, through react-native-fast-tflite). On the web,
 * MediaPipe's ImageSegmenter does this itself.
 *
 * Checked against MediaPipe in Chrome: stretched (not letterboxed) to 256x256,
 * RGB scaled to -1..1, gives the same class on 99.3-99.7% of pixels.
 */
export const SEGMENTER_SIZE = 256
export const SEGMENTER_CLASSES = 6

/** float32 [1, 256, 256, 3], RGB in -1..1, stretched to fill (no padding). */
export function segmenterInput(pixels: Pixels): Float32Array {
  const { r, g, b, stride } = channelsOf(pixels)
  const { data, width, height } = pixels
  const size = SEGMENTER_SIZE
  const input = new Float32Array(size * size * 3)
  for (let y = 0; y < size; y++) {
    // Bilinear sampling at pixel centres.
    const sy = Math.min(height - 1, Math.max(0, ((y + 0.5) * height) / size - 0.5))
    const y0 = Math.floor(sy)
    const y1 = Math.min(height - 1, y0 + 1)
    const fy = sy - y0
    for (let x = 0; x < size; x++) {
      const sx = Math.min(width - 1, Math.max(0, ((x + 0.5) * width) / size - 0.5))
      const x0 = Math.floor(sx)
      const x1 = Math.min(width - 1, x0 + 1)
      const fx = sx - x0
      const p00 = (y0 * width + x0) * stride
      const p01 = (y0 * width + x1) * stride
      const p10 = (y1 * width + x0) * stride
      const p11 = (y1 * width + x1) * stride
      const o = (y * size + x) * 3
      for (const [k, c] of [r, g, b].entries()) {
        const value =
          (data[p00 + c]! * (1 - fx) + data[p01 + c]! * fx) * (1 - fy) +
          (data[p10 + c]! * (1 - fx) + data[p11 + c]! * fx) * fy
        input[o + k] = value / 127.5 - 1
      }
    }
  }
  return input
}

/**
 * Class mask at `width` x `height` from the model's [1, 256, 256, 6] scores:
 * each pixel takes the highest-scoring class of its nearest grid cell.
 */
export function segmentationFromOutput(
  scores: Float32Array,
  width: number,
  height: number,
): Segmentation {
  const size = SEGMENTER_SIZE
  const classes = SEGMENTER_CLASSES
  if (scores.length !== size * size * classes) {
    throw new Error(
      `Segmenter output has ${scores.length} values, expected ${size * size * classes}`,
    )
  }
  // Best class per grid cell, computed once.
  const best = new Uint8Array(size * size)
  for (let i = 0; i < size * size; i++) {
    let top = 0
    for (let k = 1; k < classes; k++) {
      if (scores[i * classes + k]! > scores[i * classes + top]!) top = k
    }
    best[i] = top
  }
  const data = new Uint8Array(width * height)
  for (let y = 0; y < height; y++) {
    const gy = Math.min(size - 1, Math.floor(((y + 0.5) * size) / height))
    for (let x = 0; x < width; x++) {
      const gx = Math.min(size - 1, Math.floor(((x + 0.5) * size) / width))
      data[y * width + x] = best[gy * size + gx]!
    }
  }
  return { data, width, height }
}
