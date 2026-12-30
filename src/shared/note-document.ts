export interface NoteDocument{
 readonly workId:string;readonly workVersion:number;readonly title:string;readonly body:string
 readonly topics:readonly string[];readonly assetIds:readonly string[];readonly capturedAt:number
}
export interface EmbeddedNoteImage{assetId:string;dataUrl:string}
interface NoteRecord{id:string;version:number;kind?:string;data:{assetIds?:unknown;title?:string;body?:string;topics?:string[]}}
export interface NoteBuffers{title:string;body:string;topics:string}
const invalid=(message:string):never=>{throw new Error(message)}
const count=(value:string)=>Array.from(value).length
const id=(value:unknown):value is string=>typeof value==='string'&&/^[A-Za-z0-9_-]{1,100}$/.test(value)
export function captureNoteDocument(record:NoteRecord,buffers:NoteBuffers,capturedAt=Date.now()):NoteDocument{
 if(!id(record.id)||!Number.isSafeInteger(record.version)||record.version<1)invalid('作品信息不完整，请重新读取')
 const imageOnly=record.kind==='image'
 const title=imageOnly?(record.data.title??''):buffers.title
 const body=imageOnly?(record.data.body??''):buffers.body
 if(typeof title!=='string'||count(title)>200)invalid('标题最多200个字符')
 if(!imageOnly&&[...new Intl.Segmenter('zh',{granularity:'grapheme'}).segment(title)].length>20)invalid('标题最多20个可见字符')
 if(typeof body!=='string'||count(body)>10000)invalid('正文最多10000个字符')
 if(!imageOnly&&typeof buffers.topics!=='string')invalid('话题格式不正确')
 const raw=imageOnly?(record.data.topics??[]):buffers.topics.split(/[,，#\n]/).map(v=>v.trim()).filter(Boolean)
 if(raw.length>20||raw.some(v=>count(v)>64))invalid('话题最多20项，每项最多64个字符')
 if(!Array.isArray(record.data.assetIds)||record.data.assetIds.length>10||record.data.assetIds.some(v=>!id(v)))invalid('当前图片列表不正确')
 return Object.freeze({workId:record.id,workVersion:record.version,title,body,topics:Object.freeze([...new Set(raw)]),assetIds:Object.freeze([...(record.data.assetIds as string[])]),capturedAt})
}
export const documentFingerprint=(note:NoteDocument)=>JSON.stringify([note.workId,note.title,note.body,note.topics,note.assetIds])
const escapeHtml=(value:string)=>value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]!))
export function renderNoteHtml(note:NoteDocument,images:readonly EmbeddedNoteImage[]){
 if(images.length!==note.assetIds.length||images.some((image,i)=>image.assetId!==note.assetIds[i]||!/^data:image\/(?:png|jpeg|webp|gif|avif);base64,[A-Za-z0-9+/]+={0,2}$/.test(image.dataUrl)))invalid('图片与当前文档不一致，未生成导出文件')
 return `<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'none'; base-uri 'none'; form-action 'none'"><title>${escapeHtml(note.title)}</title><style>body{margin:0;background:#f5f2fa;color:#262130;font-family:system-ui,sans-serif}main{max-width:760px;margin:36px auto;padding:28px;background:white;border-radius:20px}.images{display:grid;gap:16px}.images img{display:block;width:100%;height:auto;border-radius:12px}h1{font-size:26px;white-space:pre-wrap;overflow-wrap:anywhere}.body{white-space:pre-wrap;line-height:1.8;overflow-wrap:anywhere}.topics{display:flex;flex-wrap:wrap;gap:10px;color:#78519e}.topics span{overflow-wrap:anywhere}@media(max-width:800px){main{margin:0;padding:20px;border-radius:0}}</style></head><body><main aria-label="整篇笔记"><div class="images">${images.map((image,i)=>`<img data-note-image-index="${i}" src="${image.dataUrl}" alt="第${i+1}张图片">`).join('')}</div><h1>${escapeHtml(note.title)}</h1><div class="body">${escapeHtml(note.body)}</div><div class="topics">${note.topics.map(t=>`<span>#${escapeHtml(t)}</span>`).join('')}</div></main></body></html>`
}
export const renderNoteText=(note:NoteDocument)=>[note.title,note.body,note.topics.map(t=>'#'+t).join(' ')].join('\n\n')
export function noteFilename(note:NoteDocument,extension:'html'|'txt'){
 const source=note.title.normalize('NFKC').replace(/[\u0000-\u001f\u007f<>:"/\\|?*\p{Cf}]/gu,'_').replace(/[.\s]+$/g,'').trim(),encoder=new TextEncoder();let title=''
 for(const character of source){if(encoder.encode(title+character).length>120)break;title+=character}
 return `灵感笔记-${title||'未命名'}-${note.capturedAt}.${extension}`
}
