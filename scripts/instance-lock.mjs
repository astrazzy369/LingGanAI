import {readFile,mkdir,unlink,writeFile} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'

const root=fileURLToPath(new URL('../',import.meta.url))
const local=name=>resolve(root,name)
export async function exclusive(name){
 if(!/^\.data(?:-verify-[a-f0-9]{8,32})?$/.test(name))throw Error('数据目录不匹配')
 await mkdir(local('.local'),{recursive:true})
 const file=local('.local/'+name+'.pid')
 const acquire=()=>writeFile(file,String(process.pid),{flag:'wx',mode:0o600})
 try{await acquire()}catch(e){
  if(e.code!=='EEXIST')throw e
  const pid=Number(await readFile(file,'utf8'))
  let occupied=true
  try{process.kill(pid,0)}catch(error){if(error.code==='ESRCH')occupied=false}
  if(occupied)throw Error('该社区版实例正在运行，请不要重复启动')
  await unlink(file);await acquire()
 }
 return async()=>{if(await readFile(file,'utf8')===String(process.pid))await unlink(file)}
}
