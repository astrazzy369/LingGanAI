import {recommend,videoIssue} from '../commerce-lab/video-profiles.mjs'
export interface GalleryNode {
 k:'image'|'video'|'audio'|'text'; t:string;x:number;y:number;w:number;h:number
 h3Script?:string; adaptation?:string; reviewedText?:boolean; placeholder?:boolean
 orderConflict?:boolean;txt:string;content:string;mi:number;original:number
 settings:{modelId?:string;params?:Record<string,unknown>;model?:string}
}
export interface GalleryDoc {
 media:string[];nodes:GalleryNode[];edges:[number,number][];notes:{x:number;y:number;text:string}[]
}
export interface GalleryItem {
 lockedReason?:string
 id:string;title:string;category:string;cover:string;description:string;rank:number;featured:number
 status:'draft'|'live'|'hidden'|'archived';price:number;revision:number
 count:number;videos:number;likes:number;uses:number;opens:number;revenue:number
 unlocked:number;liked:number
}
export type GalleryDetail=GalleryItem & {snapshot?:boolean;hints?:string[];jobs?:number;adaptedJobs?:number;doc:GalleryDoc;issues:string[]}
export const isImage=(s:string)=>/\.(jpg|png|webp)$/.test(s)
export function closestRatio(raw:unknown){
 const ratio=String(raw)
 if(!/^\d+:\d+$/.test(ratio))return ''
 const [a,b]=ratio.split(':').map(Number)
 if(!a||!b)return ''
 const distance=(r:string)=>{const [x,y]=r.split(':').map(Number);return Math.abs(Math.log(a*y/(b*x)))}
 return ['1:1','3:4','4:3','9:16','16:9'].sort((x,y)=>distance(x)-distance(y))[0]
}
export function fixedImage(doc:GalleryDoc,i:number){
 const n=doc.nodes[i]
 if(n.k!=='image'||!doc.media[n.mi])return false
 const sources=doc.edges.filter(e=>e[1]===i)
 return !sources.length?/@图片\s*\d+/.test(n.txt):!n.txt.trim()&&sources.every(([j])=>doc.nodes[j].k==='image')
}
export function adaptable(doc:GalleryDoc,i:number){
 const n=doc.nodes[i]
 if(!n || n.orderConflict || n.txt.length>8000)return false
 const sources=doc.edges.filter(e=>e[1]===i).map(e=>doc.nodes[e[0]].k)
 if(sources.some(k=>k==='audio'||k==='video'))return false
 if(n.k==='image')return !!closestRatio(n.settings.params?.ratio)&&problems(doc,i)==='当前画布不支持该比例'&&!!(n.txt||sources.length)
 return false
}
export function mediaSource(doc:GalleryDoc,i:number){
 const n=doc.nodes[i]
 return n.k==='audio'||n.k==='video'&&!n.txt.trim()&&!n.settings?.params?.duration&&!doc.edges.some(e=>e[1]===i)
}
export function videoSettings(doc:GalleryDoc,i:number){
 const n=doc.nodes[i],p=n.settings?.params||{},from=doc.edges.filter(e=>e[1]===i).map(e=>doc.nodes[e[0]].k)
 const seconds=Number(p.duration),resolution=String(p.resolution||'').toLowerCase(),ratio=String(p.ratio||'')
 const images=from.filter(k=>k==='image').length
 const model=n.settings?.model||recommend(seconds,resolution,images,!!n.txt&&!/[\u3400-\u9fff]/.test(n.txt)&&!from.includes('text'))
 return {model,seconds,resolution,ratio}
}
export function problems(doc:GalleryDoc,i:number){
 const node=doc.nodes[i],params=node.settings?.params||{}
 const from=doc.edges.filter(e=>e[1]===i).map(e=>doc.nodes[e[0]].k)
 const images=from.filter(k=>k==='image').length
 if(node.placeholder)return doc.edges.some(e=>e.includes(i))||node.txt||node.mi>=0?'占位节点不能接线或含素材':''
 if(node.orderConflict)return '原始图片顺序冲突，请管理员核对连线顺序'
 if(node.txt.length>8000)return '长提示词需拆分'
 if(mediaSource(doc,i))return doc.media[node.mi]?'':'缺少参考音视频文件'
 if(node.k==='video'){
  if([...node.txt.matchAll(/@文本\s*(\d+)/g)].some(m=>Number(m[1])<1||Number(m[1])>from.filter(k=>k==='text').length))return '视频引用的文本编号缺少对应连线'
  if(!node.txt.trim()&&!from.includes('text'))return '缺少原始动作提示词，不能按示例推断'
  if(!params.duration||!params.resolution||!params.ratio)return '视频时长、清晰度或画幅缺失'
  const refs=from.filter(k=>k==='video'||k==='audio').map(k=>k==='video'?'input.mp4':'input.mp3')
  const {model}=videoSettings(doc,i)
  if(['wenxi','wuxi'].includes(model)&&(from.includes('text')||/[\u3400-\u9fff]/.test(node.txt)))return 'H3 需要核对英文执行稿，请使用英文或调整模型'
  return videoIssue({...videoSettings(doc,i),files:Array(images).fill(''),refs,prompt:node.txt})
 }
 if(node.reviewedText&&(node.k!=='text'||from.length!==1||from[0]!=='video'))return '沿用分析需要连接一段原视频'
 if(node.reviewedText&&node.k==='text'&&from.length===1&&from[0]==='video')return node.content.trim()&&node.content.length<=8000?'':'请补充已核对的关键帧分析，最多 8000 字'
 if(from.some(k=>k==='audio'||k==='video'))return '该节点不能使用音视频输入'
 if(images>9)return '参考图片超过九张'
 if(node.k==='image'&&!fixedImage(doc,i)&&[...node.txt.matchAll(/@图片\s*(\d+)/g)].some(m=>+m[1]<1||+m[1]>images))return '图片编号缺少对应连线'
 if(node.k==='image'&&params.resolution&&!['1K','2K','4K'].includes(String(params.resolution).toUpperCase()))return '请选择 1K、2K 或 4K 原稿规格'
 if(node.k==='image'&&params.ratio&&!['auto','1:1','3:4','4:3','9:16','16:9'].includes(String(params.ratio)))return '当前画布不支持该比例'
 return ''
}

export function diagnostics(doc:GalleryDoc,adapt=false){
 const direct=doc.nodes.map((_,i)=>problems(doc,i))
 const blocked=direct.map((msg,i)=>msg&&adapt&&adaptable(doc,i)?'':msg)
 for(let changed=true;changed;){
  changed=false
  for(const [a,b] of doc.edges)if(blocked[a]&&!blocked[b]){
   blocked[b]='依赖不可用的节点 '+(a+1)
   changed=true
  }
 }
 return {direct,blocked}
}
