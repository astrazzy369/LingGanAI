// Only a display URL. Never change stored URLs, file IDs, download or model inputs.
export function previewUrl(url:string|null|undefined){
 if(!url)return undefined
 if(!/^\/api\/v1\/(?:assets\/[^/?#]+\/download\?inline=1|(?:admin\/)?inspiration-templates\/[^/?#]+\/images\/\d+\?version=\d+)$/.test(url))return url
 return url+'&preview=640'
}
