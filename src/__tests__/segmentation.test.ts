import { describe, expect, it } from 'vitest'
import { SEGMENT } from '../analysis'
import {
  SEGMENTER_CLASSES,
  SEGMENTER_SIZE,
  segmentationFromOutput,
  segmenterInput,
} from '../segmentation'

const N = SEGMENTER_SIZE

describe('segmenter input', () => {
  it('is 256x256 RGB scaled to -1..1, whatever the channel order', () => {
    const rgba = new Uint8Array([255, 0, 128, 255])
    const bgra = new Uint8Array([128, 0, 255, 255])
    const a = segmenterInput({ data: rgba, width: 1, height: 1, format: 'RGBA' })
    const b = segmenterInput({ data: bgra, width: 1, height: 1, format: 'BGRA' })
    expect(a.length).toBe(N * N * 3)
    expect(a[0]).toBeCloseTo(1)
    expect(a[1]).toBeCloseTo(-1)
    expect(a[2]).toBeCloseTo(128 / 127.5 - 1)
    expect(b).toEqual(a)
  })

  it('stretches the image to fill, without padding', () => {
    // 2x1 image: left half white, right half black.
    const data = new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255])
    const input = segmenterInput({ data, width: 2, height: 1, format: 'RGBA' })
    const at = (x: number, y: number) => input[(y * N + x) * 3]!
    expect(at(0, 0)).toBeCloseTo(1)
    expect(at(0, N - 1)).toBeCloseTo(1)
    expect(at(N - 1, 0)).toBeCloseTo(-1)
  })
})

describe('segmenter output', () => {
  it('takes the top class per cell and maps cells onto the image', () => {
    const scores = new Float32Array(N * N * SEGMENTER_CLASSES)
    for (let y = 0; y < N; y++) {
      for (let x = 0; x < N; x++) {
        // Left half clothes, right half background.
        const top = x < N / 2 ? SEGMENT.clothes : SEGMENT.background
        scores[(y * N + x) * SEGMENTER_CLASSES + top] = 5
      }
    }
    const mask = segmentationFromOutput(scores, 40, 30)
    expect(mask.width).toBe(40)
    expect(mask.data[0]).toBe(SEGMENT.clothes)
    expect(mask.data[39]).toBe(SEGMENT.background)
    expect(mask.data[29 * 40 + 19]).toBe(SEGMENT.clothes)
    expect(mask.data[29 * 40 + 20]).toBe(SEGMENT.background)
  })

  it('rejects output of the wrong size', () => {
    expect(() => segmentationFromOutput(new Float32Array(10), 4, 4)).toThrow()
  })
})
