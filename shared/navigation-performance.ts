export const modulePaths=['home','images','copywriting','full-note','topics','live','assets','tools/photo-wash','tools/xhs-selection','works','products','activities','rewards','settings','membership','commerce'] as const
export function moduleKey(path:string){
 return modulePaths.find(k=>path==='/app/'+k||path.startsWith('/app/'+k+'/'))
}
export function safeSample(value:string|null){
 if(!value||value.length>40)return null
 const [key,ms,...extra]=value.split(':')
 return !extra.length&&modulePaths.some(k=>k===key)&&/^[1-9]\d{0,4}$/.test(ms)&&Number(ms)<=60000?value:null
}
export function summarizeNavigation(data:string[]){
 const groups=new Map<string,number[]>()
 for(const value of data){
  if(!safeSample(value))continue
  const [k,ms]=value.split(':')
  if(!groups.has(k))groups.set(k,[])
  groups.get(k)!.push(Number(ms))
 }
 return Array.from(groups,([key,times])=>{
  times.sort((a,b)=>a-b)
  return {key,count:times.length,p50:times[Math.ceil(times.length*.5)-1],p95:times[Math.ceil(times.length*.95)-1]}
 }).sort((a,b)=>b.p95-a.p95)
}
