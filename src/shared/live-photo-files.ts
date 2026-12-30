export function isLivePhotoFileName(filename:string,extension:'jpg'|'zip'){
 return filename.slice(-4).toLowerCase()==='.'+extension &&
  /^(?:IMG_\d{4,}|Live-[a-z0-9-]+)$/i.test(filename.slice(0,-4))
}
