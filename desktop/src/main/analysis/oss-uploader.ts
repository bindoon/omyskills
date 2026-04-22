import OSS from 'ali-oss'

const OSS_UPLOAD_PREFIX = 'omyskills'
const OSS_AUDIO_FILENAME = 'audio.webm'

export interface OssUploadOptions {
  sessionId: string
  accessKeyId: string
  accessKeySecret: string
  bucket: string
  region: string
}

export function buildOssAudioObjectKey(sessionId: string): string {
  return `${OSS_UPLOAD_PREFIX}/${sessionId}/${OSS_AUDIO_FILENAME}`
}

export async function uploadToOss(localPath: string, opts: OssUploadOptions): Promise<string> {
  const region = normalizeOssRegion(opts.region)
  const objectKey = buildOssAudioObjectKey(opts.sessionId)
  const client = new OSS({
    region,
    accessKeyId: opts.accessKeyId,
    accessKeySecret: opts.accessKeySecret,
    bucket: opts.bucket,
    secure: true
  })

  try {
    await client.put(objectKey, localPath)
    return buildOssHttpsUrl(opts.bucket, region, objectKey)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`Failed to upload audio to OSS: ${message}`)
  }
}

function normalizeOssRegion(region: string): string {
  const trimmed = region.trim()
  if (!trimmed) {
    throw new Error('OSS region is required')
  }
  return trimmed.startsWith('oss-') ? trimmed : `oss-${trimmed}`
}

function buildOssHttpsUrl(bucket: string, region: string, objectKey: string): string {
  const normalizedKey = objectKey
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
  return `https://${bucket}.${region}.aliyuncs.com/${normalizedKey}`
}