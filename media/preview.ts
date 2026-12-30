import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAX_INPUT_BYTES, run, stillInputs } from './engine'

export async function renderPreview(input: Buffer, type: string, clip: boolean, coverMs: number, referenceWidth?: number, timeoutMs=15000, edge=480) {
  const video = type === 'video/mp4'
  if (
    !input.length ||
    input.length > MAX_INPUT_BYTES ||
    (!video && (clip || !Object.hasOwn(stillInputs, type))) ||
    !Number.isInteger(coverMs) ||
    coverMs < 0 ||
    coverMs >= 12000
  )
    throw Error('INVALID_PREVIEW')
  const reference = referenceWidth !== undefined
  if (![480,1024,1536,2048].includes(edge) || edge!==480 && (video||reference||clip)) throw Error('INVALID_ANALYSIS_SIZE')
  if (reference && (video || clip || !Number.isInteger(referenceWidth) || referenceWidth < 18 || referenceWidth > 2160 || referenceWidth % 18 !== 0))
    throw Error('INVALID_REFERENCE')
  const dir = await mkdtemp(join(tmpdir(), 'studio-preview-'))
  try {
    const path = join(dir, 'source'),
      out = join(dir, clip ? 'preview.mp4' : 'preview.jpg')
    await writeFile(path, input)
    const format = video ? 'mov' : stillInputs[type]
    // A 3:4 composition occupies the middle 75% of a 9:16 reference.
    // Extend the edge pixels outside that area without duplicating logos or text.
    const margin = reference ? referenceWidth * 2 / 9 : 0
    const scale = reference
      ? `crop=w='min(iw,ih*3/4)':h='min(ih,iw*4/3)',scale=${referenceWidth}:${referenceWidth*4/3},setsar=1,pad=iw:ih+${margin*2}:0:${margin},fillborders=top=${margin}:bottom=${margin}:mode=smear`
      : `scale='min(${edge},iw)':'min(${edge},ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1`
    await run(
      'ffmpeg',
      [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-threads',
        '1',
        '-filter_threads',
        '1',
        ...(format === 'mov' ? ['-enable_drefs', '0', '-use_absolute_path', '0'] : []),
        // Live covers are delivered at 24 fps. Seek to the frame start, not
        // a rounded-up millisecond that may make FFmpeg skip the final frame.
        ...(video && !clip && coverMs ? ['-ss', String(Math.floor(coverMs*24/1000)/24)] : []),
        '-f',
        format,
        '-i',
        path,
        '-map',
        '0:v:0',
        '-map_metadata',
        '-1',
        '-map_chapters',
        '-1',
        '-an',
        '-sn',
        '-dn',
        '-vf',
        clip ? 'fps=15,' + scale : scale,
        '-threads',
        '1',
        ...(clip
          ? [
              '-t',
              '6',
              '-c:v',
              'libx264',
              '-preset',
              'veryfast',
              '-pix_fmt',
              'yuv420p',
              '-crf',
              '30',
              '-maxrate',
              '600k',
              '-bufsize',
              '900k',
              '-movflags',
              '+faststart',
            ]
          : ['-frames:v', '1', '-c:v', 'mjpeg', '-q:v', reference || edge>480 ? '2' : '5']),
        out,
      ],
      Date.now() + timeoutMs,
    )
    const { size } = await stat(out)
    if (!size || size > (reference || edge>480 ? 8 : 1) * 1024 * 1024) throw Error('INVALID_PREVIEW_SIZE')
    return await readFile(out)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}
