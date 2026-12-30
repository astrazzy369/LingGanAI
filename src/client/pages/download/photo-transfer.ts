import { type PublicDownload } from '../../services/downloads'

export type MediaFile = PublicDownload['files'][number]
export const isMotion = (file: MediaFile) => /[._]MP\.jpe?g$/i.test(file.filename)
export function isAlbum(files: MediaFile[]) {
  return (
    files.length > 0 &&
    files.every((file) => /^image\/(jpeg|png|webp|gif|avif|heic|heif)$/i.test(file.contentType) && !isMotion(file))
  )
}
export function fileSize(n: number) {
  return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB'
}
export function distinctNames(files: File[]) {
  const names = new Set(files.map((f) => f.name.toLowerCase()))
  if (names.size === files.length) return files
  return files.map(
    (file, i) =>
      new File([file], String(i + 1).padStart(2, '0') + '-' + file.name, {
        type: file.type,
        lastModified: file.lastModified,
      }),
  )
}
export function shareImages(originals: File[]) {
  const files = distinctNames(originals)
  // File-only payload keeps the Photos action available on iOS. Do not yield before share().
  try {
    if (!navigator.share || !navigator.canShare?.({ files })) return 'preview'
    if (navigator.userActivation?.isActive === false) return 'tap'
    return navigator.share({ files })
  } catch {
    return 'preview'
  }
}
export function saveFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = filename
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
