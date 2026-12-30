import type {Env} from '../../src/worker/env'
import {createAuth,requireSession} from '../auth/http'
import {json} from '../http/response'
import {scope} from './analytics-queries'
export type Flow={n:number;b:number;saved:number;blocked:number}
type Row=Flow&{owner:string;area:string;media:string}
export type Edge={official?:{checked:number;pages:number;images:number;videos:number;bytes:number;issues:string[];lastProbe?:number;hit?:number;probes?:number};configured?:boolean;events?:Array<{ts:number;id:string;method:string;rule:string;action:string}>;guard?:{crawlers?:{error:boolean;end?:number;aiyes:number;aino:number;searchyes:number;searchno:number};policy?:{bot?:string;botAction?:string;checked:number;error?:boolean;enabled?:string;assessment?:string;level?:string;action?:string;ids?:string[];missing?:string[];exceptions?:number;overrides?:number;issues:string[]};error:boolean;reviewed?:number;end?:number;issues:string[];mitigated?:number;delivered?:number;hour?:number;normal?:number};time:number;used:number;capacity:number;requests:number;limit:number;rate:number;dayRequests:number;warmBytes:number;warmRequests:number;local:number;error:boolean}
export interface Traffic {
 snapshot(hours:number):{rows:Row[];edge:Edge|null;since:number;incomplete:boolean}
 limited(key:string,cap:number):number
}
export function protection(request:Request,env:Env){
 if(request.method!=='GET')return
 const u=new URL(request.url)
 const download=/^\/api\/v1\/(?:public-downloads\/[^/]+\/files\/|live\/shortcut-sessions\/[^/]+\/video(?:\/|$))/.test(u.pathname)
 const asset=/^\/api\/v1\/assets\/[^/]+\/download$/.test(u.pathname)
 if(!download&&!asset&&!(/^\/api\/v1\/public-downloads\/[^/]+$/.test(u.pathname)&&u.searchParams.has('preview')))return
 if(request.headers.get('sec-fetch-site')==='cross-site'&&['image','audio','video','embed','object','iframe'].includes(request.headers.get('sec-fetch-dest')||'')){
  return new Response(null,{status:403,headers:{'Cache-Control':'no-store'}})
 }
 if(download&&env.HK_TRAFFIC){
  const ip=request.headers.get('cf-connecting-ip')
  const wait=ip&&env.HK_TRAFFIC.limited('mobile:'+ip,360)
  if(wait)return limited(wait)
 }
}
export function limited(wait:number){
 return new Response('下载过于频繁，请稍后重试',{status:429,headers:{'Retry-After':String(wait),'Cache-Control':'no-store','Content-Type':'text/plain;charset=utf-8'}})
}
type Group=Flow&{label:string}
type Person=Group&{uid:string;kind:string}
function add<T extends Group>(map:Map<string,T>,key:string,init:T,row:Flow){
 const target=map.get(key)??init
 if(!map.has(key))map.set(key,target)
 for(const field of ['b','n','saved','blocked'] as const)target[field]+=row[field]
}
const blank=(label:string)=>({label,b:0,n:0,saved:0,blocked:0})
export async function trafficData(env:Env,hours:number,filter:string){
 const sample=env.HK_TRAFFIC?.snapshot(hours)
 if(!sample)return null
 const {rows,...rest}=sample
 const ids=[...new Set(rows.map(r=>r.owner).filter(id=>id&&id!=='@search'&&id!=='@ai'))]
 const accounts=new Map<string,{uid:string|null;test:number;role:string}>()
 if(ids.length){
  const data=await env.DB.prepare('SELECT u.id,cast(mp.uid AS text) uid,u.role,'+scope('only')+' AS test FROM json_each(?) a JOIN users u ON u.id=a.value LEFT JOIN member_profiles mp ON mp.user_id=u.id')
   .bind(JSON.stringify(ids)).all<{id:string;uid:string|null;test:number;role:string}>()
  for(const u of data.results)accounts.set(u.id,u)
 }
 const groups=new Map<string,Group>(),modules=new Map<string,Group>(),types=new Map<string,Group>(),people=new Map<string,Person>()
 const siteMedia=new Map<string,Group>()
 for(const row of rows){
  const user=accounts.get(row.owner)
  const kind=row.area==='系统预热'?'系统预热':row.owner==='@search'?'搜索爬虫标识':row.owner==='@ai'?'AI 爬虫标识':!user?'未归属':user.test?'测试账号':user.role==='admin'?'管理员':'真实用户'
  add(groups,kind,blank(kind),row)
  if(filter!=='全部'&&filter!==kind)continue
  add(modules,row.area,blank(row.area),row)
  if(row.area==='官网')add(siteMedia,row.media,blank(row.media),row)
  add(types,row.media,blank(row.media),row)
  if(user?.uid)add(people,user.uid,{...blank(user.uid),uid:user.uid,kind},row)
 }
 function sorted<T extends Group>(map:Map<string,T>){return [...map.values()].sort((a,b)=>b.b-a.b)}
 return {...rest,siteMedia:sorted(siteMedia),groups:sorted(groups),modules:sorted(modules),types:sorted(types),people:sorted(people).slice(0,50)}
}
export async function trafficReport(request:Request,env:Env,id:string){
 await requireSession(request,createAuth(request,env),true)
 const q=new URL(request.url).searchParams,hours=Number(q.get('hours')||24)
 return json(id,200,await trafficData(env,[1,24,168].includes(hours)?hours:24,q.get('group')||'全部'))
}
