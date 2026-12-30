import {control} from '../service-control.mjs'
import {toolsReady} from '../storage.mjs'
const command=process.argv[2]
const handle=async()=>{
 if(command==='tools'){
  const missing=toolsReady().filter(([,ok])=>!ok).map(([name])=>name)
  if(missing.length)throw Error(missing.join(', '))
  return 'OK'
 }
 const status=await control(command==='codes'?'codes':'setup')
 if(!status)return 'STOPPED'
 const {origin,setup,online}=status
 if(command==='codes')return status.codes.map(c=>c.email+'  '+c.code).join('\n')||'当前没有待使用的验证码。'
 if(command==='create'){
  if(!setup)throw Error('initialized')
  // Credentials arrive only through the parent process's private stdin.
  let input=''
  process.stdin.setEncoding('utf8')
  for await(const part of process.stdin)input+=part
  const {email,password}=JSON.parse(input.replace(/^\uFEFF/,''))
  const res=await fetch(origin+'/api/community/setup',{
   method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},redirect:'error',
   body:JSON.stringify({email,password,token:setup}),signal:AbortSignal.timeout(20000)
  })
  if(res.status===400)return 'INVALID'
  if(!(res.ok&&(await res.json()).initialized))throw Error('setup')
 }
 const state=await fetch(origin+'/api/community/state',{redirect:'error',signal:AbortSignal.timeout(5000)})
 const data=await state.json()
 if(!state.ok||data.offline!==!online||data.initialized!==(command==='create'||!setup))throw Error('status')
 return [origin,online?'ON':'OFF',data.initialized?'READY':'NEW'].join('|')
}
try{console.log(await handle())}catch{process.exitCode=1}
