import pixelmatch from 'pixelmatch'
import sharp from 'sharp'

const COMPARE_SIZE = { width: 320, height: 180 }

async function loadFrameAsRaw(framePath: string): Promise<{ data: Buffer; width: number; height: number }> {
  // Resize to small standard size and convert to raw RGBA for pixelmatch
  const { data, info } = await sharp(framePath)
    .resize(COMPARE_SIZE.width, COMPARE_SIZE.height, { fit: 'fill' })
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })
  return { data, width: info.width, height: info.height }
}

/**
 * Computes pixel-level difference ratio between two frame files.
 * Returns a value 0–1 (0 = identical, 1 = completely different).
 */
export async function computeFrameDiff(framePath1: string, framePath2: string): Promise<number> {
  const [f1, f2] = await Promise.all([loadFrameAsRaw(framePath1), loadFrameAsRaw(framePath2)])
  const { width, height } = COMPARE_SIZE
  const totalPixels = width * height
  const diffPixels = pixelmatch(f1.data, f2.data, null, width, height, {
    threshold: 0.1,
    includeAA: false
  })
  return diffPixels / totalPixels
}
