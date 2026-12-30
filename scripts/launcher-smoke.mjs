// Run the packaged launcher in a disposable directory. Never use the operator's instance.
import assert from 'node:assert/strict'
import {randomBytes} from 'node:crypto'
import {execFile} from 'node:child_process'
import {once} from 'node:events'
import {createServer} from 'node:net'
import {cp,mkdir,mkdtemp,readFile,readdir,realpath,rm,writeFile} from 'node:fs/promises'
import {resolve,dirname,join,sep} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {unzipSync} from 'fflate'
import {DatabaseSync} from 'node:sqlite'

const root=resolve(fileURLToPath(new URL('../',import.meta.url)))
const work=join(root,'.local')
await mkdir(work,{recursive:true})
assert.equal(await realpath(work),work)
const prefix=join(work,'启动 回放-')
const dir=await mkdtemp(prefix)
const check=async()=>assert.ok((await realpath(dir))===dir&&dir.startsWith(prefix)&&dirname(dir)===work)
await check()
const listener=createServer()
const reserve=async()=>{listener.listen(0,'127.0.0.1');await once(listener,'listening');return listener.address().port}
let port=await reserve()
const run=(args,input='')=>new Promise(resolve=>{
 const child=execFile(process.execPath,['scripts/manage.mjs',...args.split(' '),'--no-browser'],{
  cwd:dir,env:{...process.env,COMMUNITY_PORT:String(port),COMMUNITY_ONLINE:'0',COMMUNITY_CONTAINER:'0'},timeout:115000,windowsHide:true
 },(err,out,detail)=>resolve({code:err?.code??0,out,detail}))
 child.stdin.end(input)
})
const success=async(...args)=>{
 const {code,out,detail}=await run(...args)
 if(code!==0)throw Error('启动器操作异常 '+args[0]+' '+detail.slice(-260))
 return out
}
let control,clean=false
try{
 const src=unzipSync(await readFile(join(root,'dist/community-source.zip')))
 assert.deepEqual(Object.keys(src).filter(f=>/\.jpe?g$/i.test(f)).sort(),['cat-bed','hair-clips','soda','winter-shoes'].map(n=>'media/home-photos/'+n+'.jpg'))
 for(const required of ['1.安装运行环境.bat','2.启动灵感AI.bat','3.停止灵感AI.bat','4.重启灵感AI.bat','5.检查运行环境.bat','6.备份用户数据.bat','使用说明.md'])assert.ok(src[required])
 for(const [name,value] of Object.entries(src)){
  const target=resolve(dir,name)
  assert.ok(target.startsWith(dir+sep)&&!/^(?:\.data|\.local|backups|node_modules)/.test(name))
  await mkdir(dirname(target),{recursive:true})
  await writeFile(target,value,{flag:'wx'})
 }
 await cp(join(root,'dist'),join(dir,'dist'),{recursive:true})
 ;({control}=await import(pathToFileURL(join(dir,'scripts/service-control.mjs')).href))
 assert.notEqual((await run('start --offline')).code,0)
 assert.ok(listener.listening)
 await success('stop')
 assert.ok(listener.listening)
 await new Promise(resolve=>listener.close(resolve))
 await success('start --menu','1\n')
 const before=await control('setup')
 assert.ok(before?.setup&&!before.online)
 await success('start --offline')
 assert.equal((await control()).pid,before.pid)
 const url='http://127.0.0.1:'+port
 const send=(path,body)=>fetch(url+path,{method:'POST',headers:{origin:url,'content-type':'application/json'},body:JSON.stringify(body),redirect:'error'})
 assert.deepEqual(await (await fetch(url+'/api/community/state')).json(),{offline:true,initialized:false})
 const email='admin@example.test',password='Temp!'+randomBytes(7).toString('hex')
 const response=await send('/api/community/setup',{token:before.setup,email,password})
 assert.equal(response.status,200)
 assert.ok(!(await control('setup')).setup)
 const request=await send('/api/v1/auth/password/forgot/request-code',{email})
 assert.equal(request.status,202)
 const mail=(await control('codes')).codes
 assert.ok(mail.length===1&&/^\d{6}$/.test(mail[0].code))
 assert.ok(!(await success('check')).includes(mail[0].code))
 assert.ok((await success('check --menu','c\n')).includes(mail[0].code))
 assert.ok((await run('backup')).code!==0)
 await success('backup --menu','n\n')
 assert.equal((await control()).pid,before.pid)
 await success('restart --menu','0\n')
 assert.equal((await control()).pid,before.pid)
 await success('restart --offline')
 assert.notEqual((await control()).pid,before.pid)
 assert.deepEqual(await (await fetch(url+'/api/community/state')).json(),{offline:true,initialized:true})
 assert.equal((await control('codes')).codes.length,0)
 if(process.argv.includes('--pwa')){
  const {verifyReconnect}=await import('../tests/community-pwa.mjs')
  await verifyReconnect({url,email,password,stop:()=>success('stop'),start:()=>success('start --offline')})
 }
 await success('backup --menu','y\n')
 assert.equal(await control(),null)
 const backups=await readdir(join(dir,'backups'))
 assert.equal(backups.length,1)
 const manifest=JSON.parse(await readFile(join(dir,'backups',backups[0],'snapshot.json'),'utf8'))
 assert.ok(manifest['instance.json'])
 const dbFile=Object.keys(manifest).find(n=>/d1\/.+\/[a-f0-9]{64}\.sqlite$/.test(n))
 const db=new DatabaseSync(join(dir,'backups',backups[0],dbFile),{readOnly:true})
 try{
  assert.equal(db.prepare('select count(*) n from provider_runs').get().n,0)
  assert.equal(db.prepare("select count(*) n from users where role='admin'").get().n,1)
 }finally{db.close()}
 await success('start --offline')
 await success('stop')
 await success('stop')
 assert.equal(await control(),null)
 clean=true
 console.log('OK 中文与空格路径、端口保护、后台启停、重复启动、初始化、私密验证码、取消操作、重启和停机备份，零供应商任务')
}finally{
 if(listener.listening)listener.close()
 if(!clean&&control)await run('stop')
 await check()
 if(clean)await rm(dir,{recursive:true,maxRetries:4,retryDelay:400})
}
