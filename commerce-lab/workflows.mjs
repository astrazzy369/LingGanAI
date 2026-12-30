
export function order(nodes,targets){
 const index=new Map(nodes.map(n=>[n.id,n])),out=[],done=new Set()
 function walk(id){
  if(done.has(id))return
  const n=index.get(id)
  if(!n)throw Error('请先补全图片端口')
  done.add(id)
  for(const k of [...n.inputs||[],...n.links||[],...n.refs||[]])walk(k)
  out.push(n)
 }
 targets.forEach(walk)
 return out
}
// Only the transitive dependencies of the selected videos belong to their
// production path. A disconnected output is optional for those videos.
export function videoBranches(nodes,summary){
 const targets=summary.filter(s=>s.kind==='video').map(s=>s.id)
 if(!targets.length)return null
 const needed=new Set(order(nodes,targets).map(n=>n.id))
 const main=summary.filter(s=>needed.has(s.id)),extra=summary.filter(s=>!needed.has(s.id))
 return {targets,main,extra}
}
export function parsePlan(s){
 const p=JSON.parse(s.trim().replace(/^\x60{3}(json)?/i,'').replace(/\x60{3}$/,''))
 if(!Array.isArray(p?.shots)||!p.shots.length||p.shots.length>6||p.shots.some(x=>typeof x!=='string'||!x.trim()||x.length>1500))throw Error('请检查分镜格式')
 return {shots:p.shots,copy:typeof p.copy==='string'?p.copy.slice(0,1500):'',motion:typeof p.motion==='string'?p.motion.slice(0,1500):'',tryon:p.tryon===true,inspect:p.inspect===true}
}
export function localPlan(brief){
 const tryon=/试穿|换装|换衣/.test(brief)
 const count=Number(brief.match(/([1-6])\s*(?:张|个角度|个机位|组)/)?.[1]||(/三张|三个角度/.test(brief)?3:1))
 const shots=['正面主视觉','侧面视角','细节近景','场景远景','俯拍','背面展示'].slice(0,count).map(a=>(a+'，'+brief).slice(0,1500))
 return {shots,tryon,copy:/文案|小红书|脚本|种草/.test(brief)?'按需求创作标题、正文与标签，避免杜撰规格。':'',motion:/视频|运镜|动态/.test(brief)?'镜头缓慢移动，主体稳定，无文字。':'',inspect:true}
}
export function expand(plan,brief,refs=[],skill=''){
 const nodes=[],ids=refs.map((r,i)=>{const id='ref'+i;nodes.push({type:'photo',id,x:0,y:i*310,file:r.file,label:r.label});return id})
 const text=(id,label,type,prompt,x,y,inputs=[],links=[])=>nodes.push({id,label,type,prompt,x,y,inputs,links})
 const source=ids.length?['look']:[]
 if(ids.length)text('look','商品分析','vision','逐图提取可见特征，区分主体和参照，不推测未展示的信息。',390,0,ids)
 nodes.push({id:'brief',type:skill?'skill':'prompt',label:skill?'制作方法':'创意简报',x:390,y:650,text:skill||brief,links:[]})
 text('art','创意规划','ai','结合需求写一段供摄影使用的构图与布光提示词。只输出提示词，保留所有商品细节。',860,0,[],[...source,'brief'])
 if(plan.copy)text('copy','发布文案','ai',plan.copy,860,620,[],[...source,'brief'])
 plan.shots.forEach((prompt,i)=>{
  const id='shot'+i,y=i*760
  nodes.push({type:'mix',id,x:1330,y,mode:plan.tryon&&ids.length===2?'tryon':'free',prompt,ratio:'3:4',quality:'hd',inputs:ids,links:['art']})
  if(plan.inspect)text('qc'+i,'画面检查 '+(i+1),'vision',ids.length?'对比首张成品与后续原图，逐项检查商品轮廓、配色、图案与数量。列出不一致和不确定处。':'检查画面瑕疵和异常文字。',1800,y,[id,...ids].slice(0,4))
  if(plan.motion)nodes.push({id:'film'+i,type:'video',label:'镜头 '+(i+1),prompt:plan.motion,x:plan.inspect?2270:1800,y,inputs:[id],links:[],model:'offline',resolution:'480p'})
 })
 return nodes
}

export function variant(template,target,replacements){
 const chain=order(template,Array.isArray(target)?target:[target])
 if(!chain.some(n=>n.id===replacements.source&&n.type==='photo'))throw Error('请选择该流程内的图片')
 return replacements.items.map((r,i)=>chain.map(n=>({...n,...(n.id===replacements.source?{file:r.file,label:r.label}:{}),group:'款式 '+(i+1)})))
}
