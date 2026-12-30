// The editor can store nine references. A route may impose a smaller limit.
export const maxPictures=9
export function pictureLimit(model='',role='image_edit'){
 if(typeof model!=='string')return 4
 if(role==='vision')return /^gpt-[56](?:[.-]|$)/.test(model)?9:4
 return /^gpt-image-2(?:[.-]|$)/.test(model)?9:4
}
export function inputIssue(n,models){
 if(!['mix','vision','agent'].includes(n.type)||!n.inputs.length)return ''
 const role=n.type==='mix'?'image_edit':'vision'
 const model=models?.[role]?.model||models?.[role]
 const limit=pictureLimit(model,role)
 return n.inputs.length>limit?'当前'+(role==='vision'?'识图':'图片编辑')+'模型最多支持 '+limit+' 张参考图，已接入 '+n.inputs.length+' 张，请更换模型或调整输入':''
}
// Source identifiers survive canvas reordering. Older snapshots used numbered reference labels.
export function branchIssues(nodes,gallery,direct=()=> ''){
 const fixed=gallery?.nodeIssues||{}
 const legacy=new Map()
 if(gallery&&!gallery.nodeIssues){
  for(const line of gallery.issues||[]){
   const num=parseInt(line)
   if(!num||line.includes('适配为'))continue
   const node=nodes.find(n=>n.label==='仅参考 · '+num)
   if(node)legacy.set(node.id,line)
  }
 }
 const map=new Map(nodes.map(n=>[n.id,n])),out=Object.create(null)
 function visit(id){
  if(Object.hasOwn(out,id))return out[id]
  const n=map.get(id)
  if(!n)return '请补齐上游节点'
  out[id]='节点循环依赖'
  const issue=fixed[id]||legacy.get(id)||direct(n)
  if(issue)return out[id]=issue
  for(const k of [...n.inputs||[],...n.links||[],...n.refs||[]]){
   if(!k)continue
   const why=visit(k)
   if(why)return out[id]=why.startsWith('上游不可用')?why:'上游不可用 · '+why
  }
  return out[id]=''
 }
 nodes.forEach(n=>visit(n.id))
 return out
}
