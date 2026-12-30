export const shortcutSessionPath='/api/v1/live/shortcut-sessions'
export const liveShortcutName='灵感Live图保存'
export const liveBatchShortcutName='灵感Live批量保存'

export interface ShortcutVideo {
 durationSeconds:number
 coverTimestampSeconds:number
 fileName:string
 contentType:'video/mp4'
 checksumSha256:string
}

export interface ShortcutBatchItem extends ShortcutVideo {
 position?:number
 assetId:string
 videoJobId:string
}
export interface ShortcutBatch {
 layout?:{staticLimit:number;copy?:import('./note-delivery').NoteText}
 version:2
 items:ShortcutBatchItem[]
}
export interface PublicShortcutBatch extends ShortcutBatch {
 items:(ShortcutBatchItem&{remainingDownloads:number;savedAt:number|null})[]
 savedCount:number
}
export function isShortcutBatch(value:ShortcutVideo|ShortcutBatch):value is ShortcutBatch {
 return 'items' in value
}

export function shortcutRunUrl(manifestUrl:string,batch=false){
 const url=new URL('shortcuts://run-shortcut')
 url.searchParams.set('name',batch?liveBatchShortcutName:liveShortcutName)
 url.searchParams.set('input','text')
 url.searchParams.set('text',manifestUrl)
 return url.toString()
}
