import {draftContext} from '../../commerce-lab/h3-draft.mjs'
import {boardInput} from '../../commerce-lab/board-input.mjs'
import {sizes} from '../../commerce-lab/core.mjs'
import {closestRatio,fixedImage,isImage,diagnostics,videoSettings,mediaSource} from '../../shared/gallery'
const uid=()=>crypto.randomUUID()
// Source cards are often smaller than the editor controls. Preserve original
// coordinates in gallery_versions, space only the new board on first import.
function spaceCards(nodes){
 const columns=[]
 for(const n of [...nodes].sort((a,b)=>a.x-b.x)){
  const last=columns.at(-1)
  if(!last||n.x-last.start>210)columns.push({start:n.x,cards:[n]})
  else last.cards.push(n)
 }
 const top=Math.min(...nodes.map(n=>n.y))
 for(const [i,col] of columns.entries()){
  let bottom=0
  for(const n of col.cards.sort((a,b)=>a.y-b.y)){
   n.x=i*505
   n.y=Math.max(bottom,Math.round((n.y-top)*1.16))
   const ports=n.inputs?.length||0,links=n.links?.length||0
   const height=n.type==='mix'?700+ports*50:n.type==='video'?1160+ports*50:n.type==='photo'?520:n.type==='vision'||n.type==='ai'?555+ports*50:485
   bottom=n.y+height+Math.ceil(links/2)*40
  }
 }
 return nodes
}
export function convertBoard({title,doc},adapt=false){
 const ids=doc.nodes.map(uid),assets=[],examples={},issues=[],nodeIssues={},hints={}
 const {direct,blocked}=diagnostics(doc,adapt)
 const reasons=direct.flatMap((msg,i)=>msg&&blocked[i]===msg?[(i+1)+' · '+msg]:[])
 const words=[]
 const nodes=doc.nodes.map((n,i)=>{
  const id=ids[i],file=doc.media[n.mi],p=n.settings?.params||{}
  const source=doc.edges.filter(e=>e[1]===i).map(e=>e[0])
  const inputs=source.filter(j=>doc.nodes[j].k==='image').map(j=>ids[j])
  const links=source.filter(j=>doc.nodes[j].k==='text').map(j=>ids[j])
  const label=(n.t||'节点').slice(0,60)
  const base={id,x:n.x,y:n.y,label}
  if(file)examples[id]=file
  if(n.adaptation)hints[id]=n.adaptation
  if(!blocked[i]&&n.placeholder)return {...base,type:'text',label:'未使用 · '+label.slice(0,45),text:'',links:[]}
  if(!blocked[i]&&n.reviewedText&&n.k==='text'&&source.length===1&&doc.nodes[source[0]].k==='video'){
   hints[id]='沿用原视频的已核对分析。换片后请提取关键帧重新分析，并替换这段文字。'
   return {...base,type:'text',label:'动作分析 · '+label.slice(0,44),text:n.content,links:[]}
  }
  if(!blocked[i]&&mediaSource(doc,i)){
   const ref='gallery-'+uid()+'.'+file.split('.').pop()
   assets.push({ref,file})
   return {...base,type:'text',text:'',media:ref,links:[]}
  }
  if(direct[i]&&!blocked[i]){
   base.label='已适配 · '+label.slice(0,40)
   issues.push((i+1)+' · 适配为 '+closestRatio(p.ratio))
  }else if(blocked[i]){
   nodeIssues[id]=(i+1)+' · '+blocked[i]
   issues.push(nodeIssues[id])
   // Unsupported jobs must never become a partial paid request.
   if(n.k!=='image')return {...base,type:'text',label:'仅参考 · '+(i+1),text:(n.k==='text'?n.content||n.txt:n.txt).slice(0,8000),links:[]}
  }
  if(n.k==='image'&&(blocked[i]||(!source.length&&!n.txt)||fixedImage(doc,i))){
   if(fixedImage(doc,i))hints[id]='原始参考连线或生成要求不全，沿用已有示例作为可替换素材，不自动重跑。原连接及描述见原流程。'
   let ref=''
   if(file&&isImage(file)){
    ref='gallery-'+uid()+(file.endsWith('.jpg')?'.jpg':'.png')
    assets.push({ref,file:file.endsWith('.webp')?file+'.png':file})
   }
   return {...base,type:'photo',file:ref,label:blocked[i]?'仅参考 · '+(i+1):label}
  }
  if(n.k==='text'&&!inputs.length&&(!n.settings?.modelId||n.txt===n.content)&&!links.length)return {...base,type:'text',text:n.txt,links}
  const job={...base,links,inputs,prompt:n.txt}
  if(n.txt.length>1500){
   const textId=uid()
   words.push({id:textId,type:'prompt',label:'完整提示词 · '+(i+1),text:n.txt,links:[],x:Math.min(...doc.nodes.map(n=>n.x))-420,y:words.length*420})
   job.links.push(textId)
   job.prompt=''
  }
  if(n.k==='text')return {...job,type:inputs.length?'vision':'ai'}
  if(n.k==='video')return {...job,type:'video',referenceMode:true,...videoSettings(doc,i),
   refs:source.filter(j=>['video','audio'].includes(doc.nodes[j].k)).map(j=>ids[j])}
  const resolution=String(p.resolution||'').toUpperCase()
  if(['2K','4K'].includes(resolution))hints[id]=[hints[id],'原稿 '+resolution+' 对应画布高清档，输出尺寸取决于所选模型。'].filter(Boolean).join(' ')
  return {...job,type:'mix',mode:'free',quality:resolution==='1K'?'standard':'hd',ratio:Object.hasOwn(sizes,p.ratio)?p.ratio:adapt&&closestRatio(p.ratio)||'3:4'}
 })
 const map=new Map([...nodes,...words].map(n=>[n.id,n]))
 nodes.forEach((n,i)=>{
  const script=doc.nodes[i].h3Script?.trim()
  if(n.type==='video'&&script)Object.assign(n,{h3Script:script,h3Duration:n.seconds,h3Basis:draftContext(n,map)})
 })
 const board=boardInput({name:title,nodes:spaceCards([...nodes,...words])},()=>{},uid)
 return {board,assets,examples,issues,nodeIssues,hints,blocked:reasons}
}
