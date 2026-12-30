import {statfs,open,mkdir,readdir,stat,lstat,readFile,copyFile,realpath} from 'node:fs/promises'
import {createHash,randomUUID} from 'node:crypto'
import {createReadStream} from 'node:fs'
import {resolve,join,dirname} from 'node:path'
import {DatabaseSync} from 'node:sqlite'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {spawnSync} from 'node:child_process'
import {createRequire} from 'node:module'
const localDir=fileURLToPath(new URL('../',import.meta.url))
export async function disk(dir,probe=false){
 const {blocks,bavail,bsize}=await statfs(dir)
 const free=bavail*bsize,percent=100*(1-bavail/blocks)
 if(probe){
  const name=join(dir,'.probe-'+randomUUID())
  const file=await open(name,'wx',0o600)
  try{await file.writeFile('community');await file.sync()}finally{await file.close();await (await import('node:fs/promises')).unlink(name)}
 }
 return {used:Math.round(percent*100)/100,free,protected:!Number.isFinite(percent)||percent>=85}
}
export function toolsReady(){
 return ['ffmpeg','ffprobe','exiftool'].map(name=>{
  let bin=name
  if(name==='exiftool'&&process.platform==='win32'){
   try{bin=createRequire(import.meta.url)('exiftool-vendored.exe')}catch{return [name,false]}
  }
  const result=spawnSync(bin,[name==='exiftool'?'-ver':'-version'],{timeout:12000,windowsHide:true})
  return [name,result.status===0]
 })
}
async function manifest(dir){
 if((await lstat(dir)).isSymbolicLink()||await realpath(dir)!==resolve(dir))throw Error('拒绝读取外部链接')
 const result={}
 async function visit(path=''){
  for(const item of await readdir(join(dir,path),{withFileTypes:true})){
   const key=path?path+'/'+item.name:item.name
   if(item.isSymbolicLink())throw Error('备份目录不允许链接')
   if(item.isDirectory()){await visit(key);continue}
   if(!item.isFile()||key.endsWith('-shm')||key==='snapshot.json')continue
   const h=createHash('sha256')
   for await(const chunk of createReadStream(join(dir,key)))h.update(chunk)
   result[key]=h.digest('hex')
  }
 }
 await visit()
 if(!result['instance.json']||!Object.keys(result).some(k=>/d1\/.+\/[a-f0-9]{64}\.sqlite$/.test(k)))throw Error('仅支持完整社区版目录')
 return result
}
async function verifyDb(dir,hashes){
 const f=Object.keys(hashes).find(k=>/d1\/.+\/[a-f0-9]{64}\.sqlite$/.test(k))
 const db=new DatabaseSync(join(dir,f),{readOnly:true})
 try{
  if(!db.prepare('SELECT 1 FROM community_installation WHERE version=1').get()||db.prepare('PRAGMA quick_check').get().quick_check!=='ok')throw Error('本地数据库校验异常')
 }finally{db.close()}
}
export async function snapshot(from,to,restore=false){
 const {writeFile}=await import('node:fs/promises')
 const hashes=await manifest(from)
 const check=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.entries(a).every(([file,h])=>h===b[file])
 if(restore&&!check(JSON.parse(await readFile(join(from,'snapshot.json'),'utf8')),hashes))throw Error('备份校验失败')
 await mkdir(to,{mode:0o700})
 for(const key of Object.keys(hashes)){
  const path=join(to,key)
  await mkdir(dirname(path),{recursive:true,mode:0o700})
  await copyFile(join(from,key),path)
 }
 const verified=await manifest(to)
 if(!check(hashes,verified))throw Error('文件校验失败')
 await verifyDb(to,verified)
 if(!restore)await writeFile(join(to,'snapshot.json'),JSON.stringify(verified),{mode:0o600,flag:'wx'})
 return Object.keys(verified).length
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 const op=process.argv[2]
 if(op==='doctor'){
  const r=await disk(localDir,true)
  const tools=toolsReady()
  console.log('磁盘使用率',r.used+'%','可用',(r.free/2**30).toFixed(1),'GiB','写入通过')
  for(const [k,ok] of tools)console.log(k,ok?'通过':'缺失')
  if(r.protected||tools.some(([,v])=>!v))process.exitCode=1
 }else{
  const {exclusive}=await import('./instance-lock.mjs')
  const release=await exclusive('.data')
  try{
   const backups=join(localDir,'backups'),dir=join(localDir,'.data')
   await mkdir(backups,{recursive:true,mode:0o700})
   if(await realpath(backups)!==backups)throw Error('备份目录不能指向外部')
   const id=op==='backup'?String(Date.now()):process.argv[3]
   if(!/^\d{13}$/.test(id)||!['backup','restore'].includes(op))throw Error('请指定备份编号')
   const copy=join(backups,id),recover=join(localDir,'.data-restore-'+id)
   const n=op==='backup'?await snapshot(dir,copy):await snapshot(copy,recover,true)
   console.log('文件已核对',n,op==='backup'?copy:recover)
  }finally{await release()}
 }
}
