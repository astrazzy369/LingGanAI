import {filmOptions} from './film.mjs'
import {check,defaults,validate,stale} from './core.mjs'
import {hash} from './ai/contract.mjs'
import {readFile} from 'node:fs/promises'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

const clean=(s,n,required=false)=>{
 check(typeof s==='string'&&s.length<=n&&(!required||s.trim()),'请填写每款商品的款号、名称和保留特征')
 return s.trim()
}
export function batches({db,dir,asset,row,sql,project,jobs,store,pending,drain}){
 db.exec('CREATE TABLE IF NOT EXISTS batches (owner TEXT, token TEXT, digest TEXT, doc TEXT, PRIMARY KEY(owner,token))')
 return async function batch(o,b,start){
  const {rows,scene,style,engine,pack,token,autoCheck=false}=b
  check(typeof token==='string'&&/^[a-f0-9-]{36}$/.test(token)&&Array.isArray(rows)&&rows.length>=2&&rows.length<=12,'每批可创建 2～12 款')
  check(['local','cloud'].includes(engine)&&['images','full','movie'].includes(pack)&&typeof autoCheck==='boolean','制作方案无效')
  const film=pack==='images'?null:filmOptions(b.film)
  const skus=new Set(),pictures=new Map(),items=[]
  for(const input of rows){
   const sku=clean(input.sku,40,true).normalize('NFKC')
   const key=sku.toUpperCase()
   check(!skus.has(key),'同批款号不能重复 · '+sku);skus.add(key)
   const sources=input.sources
   check(Array.isArray(sources)&&sources.length>=1&&sources.length<=9,sku+' 请单独上传 1～9 张实拍图')
   const hashes=[]
   for(const f of sources){
    asset(o,f)
    check(f.endsWith('.jpg'),'请使用静态图片')
    const digest=hash(await readFile(join(dir,f)))
    check(!pictures.has(digest),'实拍重复 · '+(pictures.get(digest)||'')+' 与 '+sku+'，请检查归属')
    pictures.set(digest,sku);hashes.push(digest)
   }
   const n=sources.length
   const config={...defaults(),sku,name:clean(input.name,60,true),facts:clean(input.facts||'',160),price:clean(input.price||'',20),
    identity:{appearance:'',material:'',category:'',highlights:'',protect:clean(input.protect,160,true)},engine,mode:'full',scene,style,autoCheck:engine==='cloud'&&autoCheck,
    strategy:'individual',sources,mapping:sources.map((_,i)=>i),liveSlots:[],
    counts:pack==='full'?[n,6,2,1,0,1]:[n,0,0,0,0,Number(pack==='movie')],confirmed:true}
   validate(config)
   const id=hash(JSON.stringify([o,'batch-v1',{...config,sku:key,sources:hashes}]))
   items.push({id,sku,config,name:sku+' · '+config.name,slots:{},order:[],errors:{},revision:0,state:'draft',batch:token})
  }
  const digest=hash(JSON.stringify([items.map(i=>i.id),film]))
  const prior=row('SELECT * FROM batches WHERE owner=? AND token=?',o,token)
  if(prior){
   check(prior.digest===digest,'这次确认内容已改变，请重新核对',409)
   return JSON.parse(prior.doc)
  }
  const tasks=[],summary=[]
  for(const p of items){
   const existing=row('SELECT id FROM projects WHERE id=? AND owner=?',p.id,o)
   const prior=existing&&project(o,p.id)
   const output=prior&&prior.slots['movie-1']
   const rerender=prior&&film&&(stale(prior,'movie-1')||JSON.stringify(output?.versions[output.current]?.film)!==JSON.stringify(film))
   if(rerender)check(!prior.running&&!prior.wiring?.['movie-1']&&prior.config.counts[0]===Object.keys(prior.slots).filter(id=>id.startsWith('image-')).length,'请先完成主图并确认连接')
   const q=rerender?{scope:'film',list:['movie-1']}:existing?null:jobs.quote(o,p,'full')
   if(q){if(film)q.film=film;tasks.push([prior||p,q])}
   summary.push({id:p.id,sku:p.sku,name:p.config.name,reuse:!!existing,rerender:!!rerender,revision:rerender?prior.revision:0,images:p.config.sources.length,count:q?.cloud?.count||0,
     plans:q?.cloud?.steps.map(s=>({action:s.action,model:s.model,key:s.key,purpose:s.purpose,approval:s.approval,reuse:s.reuse}))||[]})
  }
  const plan={token,digest,film,summary,count:summary.reduce((a,s)=>a+s.count,0)}
  if(!start)return plan
  check(b.confirmed===true&&b.accepted===JSON.stringify(plan)&&b.allowCloud===plan.count,'制作内容或费用有变化，请重新核对',409)
  const queue=[]
  db.exec('BEGIN IMMEDIATE')
  try{
   for(const [p,q] of tasks){
    const run={id:randomUUID(),key:token,project:p.id,plan:q,at:Date.now(),previous:p.state,completed:[],errors:{},state:'running'}
    sql('INSERT INTO runs VALUES(?,?,?,?,?)',run.id,o,p.id,p.revision,JSON.stringify(run))
    p.running=run.id;p.state='running';store(o,p)
    queue.push([o,p.id,run.id])
   }
   const saved={...plan,started:Date.now()}
   sql('INSERT INTO batches VALUES(?,?,?,?)',o,token,digest,JSON.stringify(saved))
   db.exec('COMMIT')
   pending.push(...queue);setImmediate(drain)
   return saved
  }catch(e){db.exec('ROLLBACK');throw e}
 }
}
