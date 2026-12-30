// Per-tab credits survive reloads. No URL, account or response is stored.
const key='lg.read.next.v1'
let next=0
try{next=Math.min(Number(sessionStorage.getItem(key))||0,Date.now()+3000)}catch{}
let wake:ReturnType<typeof setTimeout>|undefined
type Ticket={valid:()=>boolean;start:()=>void;cancel:()=>void}
const queue:Ticket[]=[]
function save(){try{sessionStorage.setItem(key,String(next))}catch{}}
function run(){
 if(wake)return
 while(queue.length){
  const t=queue[0]!
  if(!t.valid()){queue.shift()!.cancel();continue}
  const now=Date.now()
  if(next>now){wake=setTimeout(()=>{wake=undefined;run()},Math.min(next-now,3000));return}
  next=Math.max(now-300,next)+100
  save()
  queue.shift()!.start()
 }
}
export function pace(valid:()=>boolean){
 if(typeof window==='undefined')return Promise.resolve()
 return new Promise<void>((start,reject)=>{
  queue.push({valid,start,cancel:()=>reject(new DOMException('Read cancelled','AbortError'))})
  run()
 })
}
export function coolDown(){
 next=Math.max(next,Date.now()+1800+Math.floor(Math.random()*600))
 save()
}
export function challenged(r:Response){
 return r.status===567||((r.status===200||r.status===403)&&/text\/html/i.test(r.headers.get('content-type')||''))
}
