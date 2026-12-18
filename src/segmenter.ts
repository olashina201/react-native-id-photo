import { loadTensorflowModel } from 'react-native-fast-tflite'
import type { ModelSource, TensorflowModel } from 'react-native-fast-tflite'
import type { Pixels, Segmentation } from './analysis'
import { segmentationFromOutput, segmenterInput } from './segmentation'

/** Same model as the web version. ~16 MB, downloaded when first needed. */
export const DEFAULT_SEGMENTER_MODEL: ModelSource = {
  url: 'https://storage.googleapis.com/mediapipe-models/image_segmenter/selfie_multiclass_256x256/float32/latest/selfie_multiclass_256x256.tflite',
}

// fast-tflite downloads a { url } model on every load, so keep one per source
// for the life of the app.
const loaded = new Map<string, Promise<TensorflowModel>>()

export function loadSegmenter(source: ModelSource): Promise<TensorflowModel> {
  const key = typeof source === 'number' ? `asset:${source}` : source.url
  let model = loaded.get(key)
  if (model == null) {
    model = loadTensorflowModel(source, [])
    // Let a failed download be retried by the next FaceCapture.
    model.catch(() => loaded.delete(key))
    loaded.set(key, model)
  }
  return model
}

/** Person, hair, skin and clothes mask at the size of `pixels`. */
export async function segment(
  model: TensorflowModel,
  pixels: Pixels,
): Promise<Segmentation> {
  const input = segmenterInput(pixels)
  const [output] = await model.run([input.buffer as ArrayBuffer])
  if (output == null) throw new Error('Segmenter returned no output')
  return segmentationFromOutput(new Float32Array(output), pixels.width, pixels.height)
}
