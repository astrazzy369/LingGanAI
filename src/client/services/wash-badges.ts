// Coalesce cards mounted in one render. No persisted or cross-account result cache.
type Check={id:string;canvas:boolean;active:boolean;since:number;done:(skipped?:string)=>void}
const pending=new Set<Check>()
let scheduled=false
function enqueue(check:Check){
 if(!check.active)return
 pending.add(check)
 if(!scheduled){
  scheduled=true
  queueMicrotask(()=>{
   scheduled=false
   const checks=[...pending].filter(x=>x.active)
   pending.clear()
   for(const canvas of [false,true]){
    const group=checks.filter(x=>x.canvas===canvas)
    const ids=[...new Set(group.map(x=>x.id))]
    for(let i=0;i<ids.length;i+=32){
     const slice=ids.slice(i,i+32)
     void load(canvas,slice,group.filter(x=>slice.includes(x.id)))
    }
   }
  })
 }
}
async function load(canvas:boolean,ids:string[],checks:Check[]){
 try{
  const query=new URLSearchParams({kind:canvas?'canvas':'image'})
  for(const id of ids)query.append('id',id)
  const res=await fetch('/api/v1/assets/wash-status?'+query,{cache:'no-store'})
  if(!res.ok)return
  const {data}=await res.json() as {data:{washed:string[];pending:string[];skipped?:{id:string;reason:string}[]}}
  for(const check of checks){
   if(!check.active)continue
   const skip=data.skipped?.find(item=>item.id===check.id)
   if(data.washed.includes(check.id))check.done()
   else if(skip)check.done(skip.reason)
   else if(data.pending.includes(check.id)){
    const age=Date.now()-check.since
    if(age<120000)setTimeout(()=>enqueue(check),age<6000?1600:5000)
   }
  }
 }catch{/* No badge without a confirmed delivery. */}
}
export function observeWashed(id:string,canvas:boolean,done:(skipped?:string)=>void){
 const check={id,canvas,active:true,done,since:Date.now()}
 enqueue(check)
 return ()=>{check.active=false;pending.delete(check)}
}
