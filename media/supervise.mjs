// Hong Kong container only. A wedged event loop cannot supervise itself.
// Never touch any process other than our own processor child.
import {spawn} from 'node:child_process'
const child=spawn(process.execPath,['/app/processor.mjs'],{stdio:'inherit'})
let checking=false,failures=0,stopping=false
function stop(){
 if(stopping)return
 stopping=true
 clearInterval(timer)
 child.kill('SIGTERM')
 setTimeout(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL')},100000).unref()
}
const timer=setInterval(async()=>{
 if(checking||stopping)return
 checking=true
 try{
  const res=await fetch('http://127.0.0.1:8791/health',{redirect:'error',signal:AbortSignal.timeout(3000)})
  const health=await res.json()
  if(!res.ok||health.ok!==true||health.version!==1)throw Error()
  failures=0 // Busy is healthy. Never interrupt an encoding job for being busy.
 }catch{
  if(++failures>=5){console.error('MEDIA_UNRESPONSIVE');stop()}
 }finally{checking=false}
},15000)
process.on('SIGTERM',stop)
process.on('SIGINT',stop)
child.on('error',()=>process.exit(1))
child.on('exit',code=>process.exit(stopping&&!failures?0:code||1))
