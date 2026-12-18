import type { Image } from 'react-native-nitro-image'
import type { Photo } from 'react-native-vision-camera'
import type { ImageFaceDetector } from 'react-native-vision-camera-face-detector'
import {
  analyzeBackground,
  analyzeClothing,
  analyzeLighting,
  analyzeSharpness,
} from './analysis'
import type { Pixels, Segmentation } from './analysis'
import { clipRect, idCrop } from './crop'
import { analyzeExpression, mouthOpennessFromContours } from './expression'
import { check, summarize } from './rules'
import type { CapturedPhoto, Check, Evaluation, FaceCaptureRules } from './types'

const WORKING_HEIGHT = 1600
const ANALYSIS_HEIGHT = 320
const FACE_SIZE = 256

export interface ProcessedPhoto {
  evaluation: Evaluation
  /** Missing only when no single face was found in the photo. */
  photo?: CapturedPhoto
}

/** Takes ownership of `photo` and disposes it. */
export async function processPhoto(
  photo: Photo,
  detector: ImageFaceDetector,
  expressionDetector: ImageFaceDetector,
  segmentPerson: (pixels: Pixels) => Promise<Segmentation>,
  rules: FaceCaptureRules,
  aspectRatio: number,
): Promise<ProcessedPhoto> {
  const images: Image[] = []
  const track = (image: Image): Image => {
    images.push(image)
    return image
  }

  /** Halves until close to the target, so fine detail is averaged, not skipped. */
  const shrink = async (image: Image, width: number, height: number) => {
    let current = image
    while (current.height / 2 > height && current.width / 2 > width) {
      current = track(
        await current.resizeAsync(
          Math.round(current.width / 2),
          Math.round(current.height / 2),
        ),
      )
    }
    return track(await current.resizeAsync(Math.round(width), Math.round(height)))
  }

  const pixelsOf = async (image: Image): Promise<Pixels> => {
    const raw = await image.toRawPixelDataAsync()
    return {
      data: new Uint8Array(raw.buffer),
      width: raw.width,
      height: raw.height,
      format: raw.pixelFormat,
    }
  }

  try {
    let source = track(await photo.toImageAsync())
    // ID photos must not be mirrored, even though the selfie preview is.
    if (photo.isMirrored) source = track(await source.mirrorHorizontallyAsync())

    // Redrawing also bakes the rotation in, so every step below shares one
    // upright coordinate space.
    const scale = Math.min(1, WORKING_HEIGHT / source.height)
    const upright = track(
      await source.resizeAsync(
        Math.round(source.width * scale),
        Math.round(source.height * scale),
      ),
    )
    const path = await upright.saveToTemporaryFileAsync('jpg', 90)
    const faces = detector.detectFaces(`file://${path}`)
    const face = faces[0]
    const faceCheck: Check = check(
      'photo-face',
      { count: faces.length },
      face == null
        ? 'photo-face-lost'
        : faces.length > 1
          ? 'many-faces'
          : undefined,
    )
    if (face == null || faces.length > 1) {
      return { evaluation: summarize([faceCheck]) }
    }

    const bounds = face.bounds
    const crop = idCrop(bounds, upright, aspectRatio)
    const cropped = track(
      await upright.cropAsync(
        crop.x,
        crop.y,
        crop.x + crop.width,
        crop.y + crop.height,
      ),
    )

    const checks: Check[] = [faceCheck]
    if (rules.checkExpression) {
      const [outlined] = expressionDetector.detectFaces(`file://${path}`)
      checks.push(
        analyzeExpression(
          'photo-expression',
          {
            smile: outlined?.smilingProbability ?? face.smilingProbability,
            mouthOpen: mouthOpennessFromContours(outlined?.contours),
          },
          rules,
        ),
      )
    }
    if (rules.checkSharpness) {
      const box = clipRect(bounds, upright)
      const faceImage = track(
        await upright.cropAsync(
          box.x,
          box.y,
          box.x + box.width,
          box.y + box.height,
        ),
      )
      const small = await shrink(faceImage, FACE_SIZE, FACE_SIZE)
      checks.push(analyzeSharpness(await pixelsOf(small), rules))
    }
    if (rules.checkLighting || rules.checkBackground || rules.checkClothing) {
      const ratio = ANALYSIS_HEIGHT / crop.height
      const small = await shrink(cropped, crop.width * ratio, ANALYSIS_HEIGHT)
      const pixels = await pixelsOf(small)
      const faceInCrop = {
        x: (bounds.x - crop.x) * ratio,
        y: (bounds.y - crop.y) * ratio,
        width: bounds.width * ratio,
        height: bounds.height * ratio,
      }
      const segmentation =
        rules.checkBackground || rules.checkClothing
          ? await segmentPerson(pixels)
          : undefined
      if (rules.checkLighting) {
        checks.push(analyzeLighting(pixels, faceInCrop, rules))
      }
      if (rules.checkBackground) {
        checks.push(analyzeBackground(pixels, faceInCrop, rules, segmentation))
      }
      if (rules.checkClothing && segmentation != null) {
        checks.push(analyzeClothing(segmentation, faceInCrop, rules))
      }
    }

    const output = await cropped.saveToTemporaryFileAsync('jpg', 92)
    return {
      evaluation: summarize(checks),
      photo: {
        uri: `file://${output}`,
        width: cropped.width,
        height: cropped.height,
      },
    }
  } finally {
    for (const image of images) image.dispose()
    photo.dispose()
  }
}
