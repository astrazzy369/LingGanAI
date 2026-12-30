import {active,check,defaultClips} from './core.mjs'
export function still(p,old,n){
 const id='image-'+n
 const file=p.config.counts[0]?old?.refs?.[id]||active(p,id)?.file:p.config.sources[n-1]
 check(file&&!p.slots[id]?.versions.some(v=>v.file===file&&v.decision==='rejected'),'底图已失效，请更新连接')
 return file
}
export function reviewPlan(p,target){
 const movie=active(p,target),clips=defaultClips(p,target)
 let start=0
 const frames=clips.map(c=>{
  const at=start+c.seconds*.5
  start+=c.seconds
  const file=still(p,movie,c.photo)
  const src=p.config.sources[p.config.mapping[c.photo-1]??(c.photo-1)%p.config.sources.length]||file
  return {at,file,src}
 })
 return {movie:movie.file,frames}
}
export function readReview(data,count){
 check(Array.isArray(data)&&data.length===count)
 return data.map((r,i)=>{
  check(r.shot===i+1&&typeof r.reason==='string'&&r.reason.trim()&&r.reason.length<=300)
  const flags=['shape','color','logo','detail'].map(k=>['pass','review','unknown'].includes(r[k])?r[k]:'unknown')
  return {shot:i+1,flags,reason:r.reason}
 })
}
