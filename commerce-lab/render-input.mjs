import {kind,index,active,derived,proposed,inputs,checkPhotos,check,scenes} from './core.mjs'
export function noteVersion(p,id,plan,cloud){
 const {v,n,name,scene,c,edit}=renderInput(p,id,plan,cloud)
 const text=(s,n=160)=>{check(typeof s==='string'&&s.length<=n,'文字超长或格式不正确');return s}
   const note=edit||cloud?.text||{title:n?scene+'｜'+name+'的日常搭配':name+' · '+scene,body:[name,c.facts,c.price?'活动价 '+c.price+' 元':''].filter(Boolean).join('\n'),tags:'#'+scene+' #'+name.replace(/\s/g,'')}
   v.note={title:text(note.title),body:text(note.body,3000),tags:text(note.tags,500)}
 return v
}
export function renderInput(p,id,plan,cloud){
 const k=kind(id),i=index(p.branches?.[id]?.origin??p.branches?.[id]?.from??id)-1,c=p.config,old=active(p,id),n=p.slots[id]?.versions.length||0
 const edit=['film','edit','flow'].includes(plan.scope)?plan.edit:null
 const link=['sync','relink'].includes(plan.scope)
 const movie=k==='movie'
 const photos=plan.scope==='flow'?plan.photos:movie&&edit?.clips?edit.clips.map(s=>s.photo):link?proposed(p,id):inputs(p,id,edit?.photo).map(index)
 if(derived(id))checkPhotos(p,photos,photos.length)
 const refs={}, files=photos.map(num=>{
   const key=(c.counts[0]?'image-':'source-')+num
   if(key.startsWith('source-'))return c.sources[index(key)-1]
   const f=(plan.scope==='edit'&&old?.refs?.[key])||active(p,key)?.file
   check(!p.slots[key]?.versions.some(v=>v.file===f&&v.decision==='rejected'),'请先更换已排除的主图')
   check(f,'请先完成关联主图')
   refs[key]=f
   return f
 })
 const v={refs,at:Date.now(),source:cloud?.source,...(derived(id)?{photos}:{})}
 const name=c.name, scene=scenes[c.scene]
 return {k,i,c,old,n,edit,photos,files,v,name,scene,movie,link}
}
