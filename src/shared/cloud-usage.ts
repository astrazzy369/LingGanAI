export type Daily={
 date:string
 requests?:number;errors?:number;reads?:number;writes?:number;storage?:number;operations?:number
 cpu?:number;memory?:number;disk?:number;out?:number
}
export type QueueReading={title:string;count:number|null;bytes:number|null;oldest?:number}
export type CloudUsage={
 at:number;start:string;end:string;days:Daily[];missing:string[]
 placements:number|null;limited:boolean;lastActive:number|null;queues:QueueReading[]
}
const day=86400000
export function cycle(now:number){
 const date=new Date(now),month=date.getUTCMonth()-(date.getUTCDate()<15?1:0)
 const start=Date.UTC(date.getUTCFullYear(),month,15)
 const end=Date.UTC(date.getUTCFullYear(),month+1,15)
 const iso=(n:number)=>new Date(n).toISOString().slice(0,10)
 const days:Daily[]=Array.from({length:Math.floor((now-start)/day)+1},(_,i)=>({date:iso(start+i*day)}))
 return {start:iso(start),end:iso(end),days}
}
// USD, Workers Paid Standard. Quotas apply once across the account.
// This view models an isolated environment, never a provider invoice.
export function costs(u:CloudUsage){
 const elapsed=(u.at-Date.parse(u.start))/day
 const scale=elapsed>=1?(Date.parse(u.end)-Date.parse(u.start))/day/elapsed:null
 const total=(key:Exclude<keyof Daily,'date'>)=>u.days.reduce((n,d)=>n+(d[key]??0),0)
 const items=[
  ['Worker 请求','次',total('requests'),10000000,0.30/1e6,'Worker'],
  ['D1 读取','行',total('reads'),25e9,0.001/1e6,'D1'],
  ['D1 写入','行',total('writes'),50e6,1/1e6,'D1'],
  ['队列操作','次',total('operations'),1e6,0.4/1e6,'队列'],
  ['容器 CPU','秒',total('cpu'),22500,0.000020,'容器'],
  ['容器内存','GiB·秒',total('memory'),90000,0.0000025,'容器'],
  ['容器磁盘','GB·秒',total('disk'),720000,0.00000007,'容器'],
  ['R2 日峰均值','GB',total('storage')/u.days.length/1e9,10,u.start>='2027-03-15'?0.0185:0.015,'R2'],
 ] as const
 const rows=items.map(([label,unit,used,limit,rate,source])=>{
  const amount=source==='R2'?Math.ceil(used):used
  const forecast=scale===null?null:source==='R2'?amount:amount*scale
  return {label,unit,used,limit,unknown:u.missing.includes(source),
   cost:Math.max(0,amount-limit)*rate,projected:forecast===null?null:Math.max(0,forecast-limit)*rate}
 })
 const known=rows.filter(x=>!x.unknown)
 return {rows,base:5,extra:known.length?known.reduce((n,x)=>n+x.cost,0):null,
  projected:scale&&known.length?known.reduce((n,x)=>n+(x.projected??0),0):null}
}

