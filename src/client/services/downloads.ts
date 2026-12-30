import {api} from './auth'
import {shortcutSessionPath,type ShortcutVideo,type PublicShortcutBatch} from '../../shared/live-shortcut'
export interface DownloadLink{copy?:boolean;id:string;assetIds:string[];createdAt?:number;expiresAt:number;maxDownloads:number;remainingDownloads:number;revokedAt?:number|null}
export interface CreatedDownload extends DownloadLink{token:string;downloadUrl:string}
export interface PublicDownload{mixed?:boolean;staticRemaining?:number;copy?:{title:string;body:string;tags:string[]};expiresAt:number;maxDownloads:number;remainingDownloads:number;files:{id:string;filename:string;contentType:string;size:number;expiresAt:number}[];shortcut?:ShortcutVideo;shortcutBatch?:PublicShortcutBatch;shortcutInstallUrl?:string}
export const createDownload=(assetIds:string[],csrf:string,composition?:import('../../shared/note-delivery').Composition)=>api<CreatedDownload>('/download-links',{method:'POST',csrf,body:{assetIds,composition}})
export const createShortcutSession=(videoJobId:string,csrf:string)=>api<CreatedDownload>('/live/shortcut-sessions',{method:'POST',csrf,body:{videoJobId}})
export const createShortcutBatch=(videoJobIds:string[],csrf:string)=>api<CreatedDownload>('/live/shortcut-sessions/batch',{method:'POST',csrf,body:{videoJobIds}})
export const downloadLinks=()=>api<{items:DownloadLink[]}>('/download-links')
export const revokeDownload=(id:string,csrf:string)=>api('/download-links/'+encodeURIComponent(id)+'/revoke',{method:'POST',csrf,body:{}})
export const publicDownload=(token:string,signal:AbortSignal,round='')=>api<PublicDownload>('/public-downloads/'+encodeURIComponent(token)+(round?'?round='+encodeURIComponent(round):''),{signal})
export const publicFileUrl=(token:string,id:string)=>'/api/v1/public-downloads/'+encodeURIComponent(token)+'/files/'+encodeURIComponent(id)
export const publicShortcutUrl=(token:string,resource:'manifest'|'video')=>shortcutSessionPath+'/'+encodeURIComponent(token)+'/'+resource
export const createCopyLink=(copyRunId:string,csrf:string,assetIds:string[]=[],topics?:string[],copyIndex?:number)=>api<CreatedDownload>('/download-links',{method:'POST',csrf,body:{copyRunId,...(assetIds.length?{assetIds}:{}),topics,copyIndex}})
export const publicPreviewUrl=(token:string,id:string,clip=false)=>'/api/v1/public-downloads/'+encodeURIComponent(token)+'?preview='+encodeURIComponent(id)+(clip?'&clip=1':'')
