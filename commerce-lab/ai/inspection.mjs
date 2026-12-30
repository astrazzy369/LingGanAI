import {check,kind,index,ids} from '../core.mjs'
export const visionId=id=>id==='analyze'||id.startsWith('inspect-')
export function inspection(id){
 const [,n,v]=id.split('-')
 return {target:'image-'+n,version:Number(v)}
}
export function visionPlan(p,scope,target,version){
 if(scope==='analyze'){
   check(p.state==='draft'&&(p.config.sources.length||p.config.name==='珍珠项链'),'请先上传商品实拍')
   return {scope,list:['analyze']}
 }
 check(scope==='inspect'&&typeof target==='string'&&ids(p.config).includes(target)&&kind(target)==='image','请先选择主图')
 const slot=p.slots[target]
 check(Number.isInteger(version)&&slot?.versions[version]?.file,'图片版本不可用')
 return {scope,target,edit:version,list:['inspect-'+index(target)+'-'+version]}
}
export function withInspections(p,q){
 if(!p.config.autoCheck||p.config.engine!=='cloud'||['edit','sync','design','relink'].includes(q.scope))return q
 return {...q,list:q.list.flatMap(id=>{
   if(kind(id)!=='image'||(p.config.strategy==='sheet'&&id==='image-5'&&q.scope!=='redo'))return [id]
   return [id,'inspect-'+index(id)+'-'+(p.slots[id]?.versions.length||0)]
 })}
}
export function visionResult(raw,id){
 let obj
 try{obj=JSON.parse(raw.slice(raw.indexOf('{'),raw.lastIndexOf('}')+1))}catch{}
 check(obj&&typeof obj==='object','识图响应格式异常，已留存，无需重发')
 const field=(s,max=160)=>{
   check(typeof s==='string'&&s.trim()&&s.length<=max,'识图字段缺失或过长，已留存，无需重发')
   return s.trim()
 }
 if(id==='analyze'){
   return Object.fromEntries(['name','category','appearance','material','highlights','protect','uncertain'].map(k=>[k,field(obj[k],k==='name'?50:160)]))
 }
 const status=s=>['pass','review','unknown'].includes(s)?s:'unknown'
 check(Array.isArray(obj.checks)&&obj.checks.length>=3&&obj.checks.length<=12,'检查项不完整，需人工核对')
 const checks=obj.checks.map(i=>({part:field(i?.part),note:field(i?.note),status:status(i?.status)}))
 const flags=[status(obj.verdict),...checks.map(i=>i.status)]
 return {verdict:flags.includes('review')?'review':flags.includes('unknown')?'unknown':'pass',reason:field(obj.reason),checks}
}
