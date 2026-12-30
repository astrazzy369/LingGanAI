import {exclusive} from './instance-lock.mjs'
import {DatabaseSync} from 'node:sqlite'
import {randomBytes} from 'node:crypto'
import {readFile,writeFile,mkdir,readdir,lstat,realpath} from 'node:fs/promises'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {resolve,join} from 'node:path'
import {Miniflare,convertV4MiniflareOptions,Log,LogLevel} from 'miniflare'
import {seedSkills} from './community-skills.mjs'
import {upgradeModels} from './upgrade-models.mjs'
import {seedExamples} from './community-examples.mjs'

export const root=fileURLToPath(new URL('../',import.meta.url))
export const local=name=>resolve(root,name)
const key=()=>randomBytes(32).toString('base64')
export const storage=(dir)=>({
 host:'127.0.0.1',port:0,compatibilityDate:'2026-12-01',modules:true,
 d1Databases:{DB:'community-1'},r2Buckets:{MEDIA:'community-1-assets'},
 resourcePersistencePath:resolve(dir,'v3'),log:new Log(LogLevel.ERROR)
})
export function engine(opts){return new Miniflare(convertV4MiniflareOptions(opts))}
export async function initialize(name='.data'){
 if(!/^\.data(?:-verify-[a-f0-9]{8,32})?$/.test(name))throw Error('仅允许社区版独立数据目录')
 const dir=local(name)
 await mkdir(dir,{mode:0o700,recursive:true})
 if((await lstat(dir)).isSymbolicLink()||await realpath(dir)!==dir)throw Error('数据目录不能指向其他项目')
 const file=join(dir,'instance.json')
 const contents=await readdir(dir)
 if(!contents.length){
  await writeFile(file,JSON.stringify({name:'linggan-community',session:key(),mfa:key(),provider:key()}),{mode:0o600,flag:'wx'})
 }
 const instance=JSON.parse(await readFile(file,'utf8'))
 if(instance.name!=='linggan-community'||[instance.session,instance.mfa,instance.provider].some(x=>!x||Buffer.from(x,'base64').length!==32))throw Error('本地安装标识或密钥异常，已停止启动')
 const mf=engine({...storage(dir),script:'export default {fetch(){ return new Response(null,{status:404}) }}'})
 let database
 try{
  await (await mf.getD1Database('DB')).prepare('SELECT 1').first()
  const base=join(dir,'v3','d1')
  const files=(await readdir(base,{recursive:true})).filter(f=>/[a-f0-9]{64}\.sqlite$/.test(f))
  if(files.length!==1)throw Error('找不到唯一的本机数据库')
  database=join(base,files[0])
  const probe=new DatabaseSync(database,{readOnly:true})
  let update=false
  const has=t=>!!probe.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(t)
  try{
   if(has('community_installation')){
    const version=probe.prepare('SELECT max(version) v FROM community_installation').get().v
    if(version===3)return {dir,database,instance,initialized:!!probe.prepare("SELECT 1 FROM users WHERE role='admin'").get()}
    if(version!==1&&version!==2)throw Error('数据库版本不匹配')
    update=true
   }else if(probe.prepare("SELECT count(*) n FROM sqlite_master WHERE type='table' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'sqlite_%'").get().n)throw Error('拒绝覆盖现有数据库')
  }finally{probe.close()}
  if(update){
   await mf.dispose()
   const db=new DatabaseSync(database)
   try{
    upgradeModels(db)
    return {dir,database,instance,initialized:!!db.prepare("SELECT 1 FROM users WHERE role='admin'").get()}
   }finally{db.close()}
  }
  const installExamples=await seedExamples(await mf.getR2Bucket('MEDIA'))
  await mf.dispose()
  const db=new DatabaseSync(database)
  try{
   db.exec('PRAGMA foreign_keys=ON;BEGIN IMMEDIATE')
   for(const sql of ['migrations/0001_schema.sql','migrations/0002_defaults.sql','server/providers/community-limits.sql'])db.exec(await readFile(local(sql),'utf8'))
   seedSkills(db)
   installExamples(db)
   db.prepare('INSERT INTO community_installation VALUES(1,?),(2,?),(3,?)').run(Date.now(),Date.now(),Date.now())
   if(db.prepare('PRAGMA foreign_key_check').get())throw Error('初始内容关联异常')
   db.exec('COMMIT')
  }finally{db.close()}
 }finally{await mf.dispose()}
 return {dir,database,instance,initialized:false}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const release=await exclusive('.data')
 try{
  const state=await initialize()
  console.log(state.initialized?'社区版已初始化':'社区版存储就绪，运行 npm start 创建首个管理员')
 }finally{await release()}
}
