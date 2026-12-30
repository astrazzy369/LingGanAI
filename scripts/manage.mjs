import {createRequire} from 'node:module'
import {spawn,spawnSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {mkdir,readFile,realpath} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createServer} from 'node:net'
import {createInterface} from 'node:readline/promises'
import {setTimeout as wait} from 'node:timers/promises'
import {currentPid,control} from './service-control.mjs'
import {disk,snapshot,toolsReady} from './storage.mjs'
import {exclusive} from './instance-lock.mjs'

const root=fileURLToPath(new URL('../',import.meta.url))
const local=f=>join(root,f)
const [action,...args]=process.argv.slice(2)
const mode=online=>online?'联网模式（模型调用可能产生费用）':'离线模式'
const menu=args.includes('--menu')
const port=Number(process.env.COMMUNITY_PORT||18940)
const log=console.log
const prompt=async q=>{
 const ui=createInterface({input:process.stdin,output:process.stdout})
 try{return (await ui.question(q)).trim().toLowerCase()}finally{ui.close()}
}
async function portFree(value){
 if(!Number.isInteger(value)||value<1024||value>65535||[5173,8787,8791,8792,8793,8794,8795,19526].includes(value))throw Error('请指定可用的独立社区版端口')
 const test=createServer()
 return new Promise(resolve=>test.once('error',()=>resolve(false)).listen(value,'127.0.0.1',()=>test.close(()=>resolve(true))))
}
function missing(){
 const absent=[]
 const resolve=(dir,packages)=>{
  const require=createRequire(local(dir+'package.json'))
  return packages.every(name=>{try{require.resolve(name);return true}catch{return false}})
 }
 if(!resolve('',['tsx','miniflare','undici']))absent.push('工作台依赖')
 if(!resolve('commerce-lab/',['vite']))absent.push('画布依赖')
 if(!['dist/worker.mjs','dist/client/index.html','dist/client/canvas-static/editor.shell','dist/community-source.zip'].every(f=>existsSync(local(f))))absent.push('程序构建')
 return absent
}
async function ready(online){
 const absent=missing()
 if(absent.length)throw Error('缺少'+absent.join('、')+'，请先运行 1.安装运行环境.bat')
 const space=await disk(root,true)
 if(online&&space.protected)throw Error('磁盘使用率达 85%，请先清理磁盘再联网')
 if(!await portFree(port))throw Error('本机端口 '+port+' 已被占用，未关闭任何程序。请检查是否运行了旧版。')
}
async function diagnose(){
 log('工作目录',root)
 const npm=spawnSync(process.platform==='win32'?'where.exe':'which',[process.platform==='win32'?'npm.cmd':'npm'],{windowsHide:true,stdio:'ignore'}).status===0
 const absent=missing(),tools=toolsReady(),space=await disk(root,true)
 log('Node.js',process.version,'  npm',npm?'已安装':'未找到')
 log('程序与依赖',absent.length?'缺少'+absent.join('、'):'已就绪')
 for(const [name,ok] of tools)log(name,ok?'通过':'未就绪')
 log('磁盘写入通过，已用',space.used+'%，可用',(space.free/2**30).toFixed(1),'GiB',space.protected?'存储保护已开启':'')
 log('用户数据',existsSync(local('.data/instance.json'))?local('.data'):'首次启动时创建')
 const info=await control()
 const available=info||await portFree(port)
 if(info)log('正在运行',info.origin,mode(info.online))
 else log('服务未启动，端口',port,available?'可用':'被其他程序占用')
 if(!available||!npm||absent.length||space.protected||tools.some(([,ok])=>!ok))process.exitCode=1
 if(info&&menu&&(await prompt('在本机私下查看初始化口令或临时验证码请输入 C，直接回车跳过  '))==='c'){
  const result=await control('codes',info.pid)
  if(result?.setup)log('一次性初始化口令',result.setup)
  if(!result?.setup&&!result?.codes?.length)log('当前没有未过期的验证码。前台启动请查看原终端。')
  for(const m of result?.codes??[])log(m.email,{register:'注册',password_reset:'重置密码',device_login:'设备登录'}[m.purpose],m.code,'有效至',new Date(m.expires).toLocaleTimeString())
 }
}
async function stop(info){
 if(!info){log('社区版已停止，无需重复操作。');return}
 log('正在等待本机任务和存储安全关闭…')
 const result=await control('stop',info.pid)
 if(!result?.stopped)throw Error('未确认服务关闭，已取消后续操作。')
 log('本目录的社区版已停止。')
}
async function backup(info){
 if(info){
  if(!args.includes('--stop-first')){
   if(!menu)throw Error('请先停止社区版再备份。')
   const answer=await prompt('备份会先安全停止本机社区版，结束后保持停止。是否继续？[y/N] ')
   if(answer!=='y')return log('已取消，服务状态未变。')
  }
  await stop(info)
 }
 const release=await exclusive('.data')
 try{
  const dest=local('backups')
  if(!existsSync(local('.data/instance.json')))throw Error('请首次启动创建用户数据后再备份')
  await mkdir(dest,{recursive:true,mode:0o700})
  if(await realpath(dest)!==dest)throw Error('备份目录不能指向外部')
  const path=join(dest,String(Date.now()))
  const count=await snapshot(local('.data'),path)
  log('备份完成，已逐一核对',count,'个文件。')
  log(path)
  log('备份包含密钥和个人资料，请妥善保管。需要继续使用时请运行 2.启动灵感AI.bat。')
 }finally{await release()}
}
async function start(online){
 const child=spawn(process.execPath,['--import','tsx','scripts/start.mjs','--background'],{
  cwd:root,windowsHide:true,detached:true,stdio:'ignore',
  env:{...process.env,COMMUNITY_CONTAINER:'0',COMMUNITY_ONLINE:online?'1':'0',COMMUNITY_PORT:String(port)}
 })
 let failed
 child.once('error',e=>{failed=e})
 child.unref()
 const deadline=Date.now()+90000
 while(Date.now()<deadline){
  await wait(250)
  if(failed)throw failed
  const info=await control().catch(()=>null)
  if(info)return info
  if(child.exitCode!==null||child.signalCode)break
 }
 throw Error('未确认服务就绪。请运行 5.检查运行环境.bat，或在本目录运行 npm start 查看前台启动信息。')
}
async function open(info){
 const status=await control('setup',info.pid)
 if(!status)throw Error('服务已停止')
 log('社区版已就绪',status.origin,mode(status.online))
 const r=await fetch(status.origin+'/api/community/state',{redirect:'error',signal:AbortSignal.timeout(5000)})
 if(!r.ok||(await r.json()).offline!==!status.online)throw Error('服务状态检查未通过，请检查端口和当前模式。')
 if(!args.includes('--no-browser')){
  const cmd=process.platform==='win32'?['rundll32.exe','url.dll,FileProtocolHandler']:process.platform==='darwin'?['open']:['xdg-open']
  const browser=spawn(cmd[0],[...cmd.slice(1),status.origin+'/'],{stdio:'ignore',windowsHide:true,detached:true})
  browser.once('error',()=>log('请使用上方地址打开浏览器。'))
  browser.unref()
 }
 if(status.setup){
  log('首次配置请复制一次性初始化口令，切勿公开或截图分享。')
  log(status.setup)
  if(menu)await prompt('完成管理员注册后按回车关闭此窗口，服务将继续运行。')
 }
}
async function main(){
 const {version}=JSON.parse(await readFile(local('package.json'),'utf8'))
 log('\n  灵感 AI 社区版   v'+version+'\n')
 if(action==='check')return diagnose()
 const info=await control()
 if(action==='stop')return stop(info)
 if(action==='backup')return backup(info)
 if(!['start','restart'].includes(action))throw Error('请使用 start / stop / restart / check / backup')
 if(args.includes('--online')&&args.includes('--offline'))throw Error('请指定一种启动模式')
 if(info&&action==='start'){
  log('检测到本目录已有实例，未重复启动。')
  if((args.includes('--online')&&!info.online)||(args.includes('--offline')&&info.online))throw Error('当前为'+mode(info.online)+'。请使用 4.重启灵感AI.bat 切换模式。')
  return open(info)
 }
 let online=args.includes('--online')
 if(menu&&!online&&!args.includes('--offline')){
  if(info)log('当前为'+mode(info.online)+'，重启将先安全停止本机服务。')
  log('  1   离线使用，禁止外部模型请求（默认）')
  log('  2   联网使用，可能恢复排队任务并产生供应商费用')
  log('  0   取消\n')
  const answer=await prompt('请选择启动模式，直接回车使用离线模式  ')
  if(answer==='0')return log('已取消。')
  if(!['','1','2'].includes(answer))throw Error('输入无效，未修改服务状态。')
  online=answer==='2'
 }
 if(info){
  // Check dependencies and disk before closing an otherwise healthy instance.
  if(missing().length)throw Error('本机依赖或构建不完整，未停止当前服务。')
  if((await disk(root,true)).protected&&online)throw Error('磁盘保护已开启，未停止当前服务。')
  if(info.origin!=='http://127.0.0.1:'+port&&!await portFree(port))throw Error('目标端口被占用，未停止当前服务。')
  await stop(info)
 }
 await ready(online)
 log('正在后台启动，'+mode(online)+'…')
 const launched=await start(online)
 if(launched.online!==online)throw Error('已有服务以其他模式启动，请核对运行状态。')
 return open(launched)
}
main().catch(error=>{console.error('\n操作未完成。'+error.message);process.exitCode=1})

