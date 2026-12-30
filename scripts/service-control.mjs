// A per-launch local channel, separate from the web server. No PID-based termination.
import {createServer,createConnection} from 'node:net'
import {randomBytes} from 'node:crypto'
import {tmpdir} from 'node:os'
import {readFile,writeFile,unlink} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const local=fileURLToPath(new URL('../.local/',import.meta.url))
const descriptor=pid=>join(local,'service-'+pid+'.json')
const channel=id=>process.platform==='win32'?'\\\\.\\pipe\\linggan-community-'+id:join(tmpdir(),'lg-'+id+'.sock')
const random=()=>randomBytes(18).toString('hex')
const valid=value=>typeof value==='string'&&/^[a-f0-9]{36}$/.test(value)
export async function currentPid(){
 try{
  const id=Number(await readFile(join(local,'.data.pid'),'utf8'))
  if(!Number.isSafeInteger(id)||id<1)throw Error('实例锁格式异常，请核对 .local 目录')
  try{process.kill(id,0)}catch(e){if(e.code==='ESRCH')return null}
  return id
 }catch(e){if(e.code==='ENOENT')return null;throw e}
}
function receive(socket,timeout){
 return new Promise((resolve,reject)=>{
  let buffer='',done=false
  const fail=()=>{if(!done){done=true;socket.destroy();reject(Error('本机服务管理通道无响应'))}}
  socket.setEncoding('utf8').setTimeout(timeout)
  socket.once('error',fail).once('timeout',fail).once('close',fail)
  socket.on('data',chunk=>{
   if(done)return
   buffer+=chunk
   if(buffer.length>16384)return fail()
   if(buffer.includes('\n')){
    try{
     const msg=JSON.parse(buffer.trim())
     done=true
     socket.setTimeout(0)
     resolve(msg)
    }catch{fail()}
   }
  })
 })
}
export async function control(command='status',expected){
 const pid=await currentPid()
 if(!pid)return null
 if(expected&&expected!==pid)throw Error('运行实例已变化，已取消操作')
 let info
 try{info=JSON.parse(await readFile(descriptor(pid),'utf8'))}catch{
  throw Error('本目录正在启动、维护或由旧版占用。请稍后再试，旧版请用原窗口 Ctrl+C 停止。')
 }
 if(!valid(info.id)||!valid(info.key))throw Error('本机管理信息异常')
 const client=createConnection(channel(info.id))
 try{
  const answer=receive(client,command==='stop'?120000:3500)
  client.write(JSON.stringify({command,key:info.key})+'\n')
  const data=await answer
  if(data?.pid!==pid||data?.id!==info.id||!/^http:\/\/127\.0\.0\.1:\d{4,5}$/.test(data.origin))throw Error('本机管理响应不匹配')
  if(data.error)throw Error(data.error)
  return data
 }finally{client.destroy()}
}

export function verificationInbox(){
 let mail=[]
 return {
  add({purpose,email,code,expiresInMinutes}){
   if(!['register','password_reset','device_login'].includes(purpose)||!Number.isInteger(expiresInMinutes)||!Number.isFinite(Date.now()+expiresInMinutes*60000))return
   const address=String(email).replace(/[\x00-\x1f\x7f]/g,'').slice(0,256)
   if(!/^\d{4,10}$/.test(String(code)))return
   mail=mail.filter(item=>item.email!==address||item.purpose!==purpose).slice(-9)
   const item={purpose,email:address,code,expires:Date.now()+expiresInMinutes*60000}
   mail.push(item)
   setTimeout(()=>{mail=mail.filter(x=>x!==item)},expiresInMinutes*60000).unref()
  },
  list:()=>mail.filter(x=>x.expires>Date.now())
 }
}

export async function manageService(app,online,inbox){
 const pid=process.pid,id=random(),key=random(),base={id,pid,origin:app.origin,online}
 let shutdown
 const stop=()=>shutdown??=(async()=>{
  await app.close()
  await unlink(descriptor(pid)).catch(()=>{})
  server.close()
 })()
 const server=createServer(async socket=>{
  try{
   const request=await receive(socket,3000)
   if(request?.key!==key||!['status','stop','codes','setup'].includes(request.command))return socket.destroy()
   const reply={...base}
   if(request.command==='stop'){
    await stop()
    reply.stopped=true
   }else if(shutdown)reply.error='正在安全停止，请稍候'
   else if(request.command==='setup'||request.command==='codes'){
    if(app.setup&&!await app.db.prepare("SELECT 1 FROM users WHERE role='admin'").first())reply.setup=app.setup
    if(request.command==='codes')reply.codes=inbox.list()
   }
   socket.end(JSON.stringify(reply)+'\n')
  }catch{socket.destroy()}
 })
 try{
  await new Promise((resolve,reject)=>server.once('error',reject).listen(channel(id),resolve))
  await writeFile(descriptor(pid),JSON.stringify({id,key}),{mode:0o600})
 }catch(e){server.close();throw e}
 return stop
}
