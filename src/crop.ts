import type { Rect } from './types'

/**
 * Portrait crop around a face: face height is ~48% of the photo, with a little
 * more room below than above. Shrinks, then shifts, to stay inside the image.
 */
export function idCrop(
  face: Rect,
  image: { width: number; height: number },
  aspectRatio: number,
): Rect {
  const height = Math.min(
    face.height / 0.48,
    image.height,
    image.width / aspectRatio,
  )
  const width = height * aspectRatio
  const clamp = (value: number, max: number) =>
    Math.max(0, Math.min(value, max))
  return {
    x: Math.floor(
      clamp(face.x + face.width / 2 - width / 2, image.width - width),
    ),
    y: Math.floor(
      clamp(face.y + face.height / 2 - height * 0.47, image.height - height),
    ),
    width: Math.floor(width),
    height: Math.floor(height),
  }
}

export function clipRect(
  rect: Rect,
  image: { width: number; height: number },
): Rect {
  const x = Math.max(0, Math.floor(rect.x))
  const y = Math.max(0, Math.floor(rect.y))
  return {
    x,
    y,
    width: Math.min(image.width, Math.floor(rect.x + rect.width)) - x,
    height: Math.min(image.height, Math.floor(rect.y + rect.height)) - y,
  }
}
