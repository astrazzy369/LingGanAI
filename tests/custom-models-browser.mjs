// Real local service + Chromium, with an isolated database and all external browser requests blocked.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { chromium } from 'playwright'
import { serve } from '../scripts/start.mjs'
import { mkdir,realpath,rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import { local } from '../scripts/initialize.mjs'

const name='.data-verify-'+randomBytes(12).toString('hex')
const dir=local(name)
await mkdir(dir,{mode:0o700})
const app=await serve({name,port:process.env.COMMUNITY_SETTINGS_PREVIEW==='1'?19380:19379,online:false})
const browser=await chromium.launch({args:['--disable-background-networking']}).catch(async err=>{await app.close();throw err})
const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:900}})
const page=await ctx.newPage(),failures=[],external=[],errors=[]
const email='offline-admin@example.test',password=randomBytes(10).toString('hex')
page.setDefaultTimeout(7500)
await ctx.route('**/*',route=>{
 const {origin,pathname}=new URL(route.request().url())
 if(origin!==app.origin){external.push(pathname);return route.abort()}
 return route.continue()
})
page.on('response',r=>{if(r.status()>=400)failures.push([new URL(r.url()).pathname,r.status()])})
page.on('pageerror',e=>errors.push(e.message))
const visit=path=>page.goto(app.origin+path)
try{
 await visit('/')
 await page.locator('a[href="/community-source.zip"]').waitFor()
 await page.getByLabel('管理员邮箱').fill(email)
 await page.getByLabel('登录密码').fill(password)
 await page.getByLabel('一次性初始化口令').fill(app.setup)
 await page.getByRole('button',{name:/创建账号/}).click()
 await page.waitForURL('**/admin/login?setup=1')
 await page.locator('#auth-email').fill(email)
 await page.locator('#auth-password').fill(password)
 await page.locator('form button[type=submit]').click()
 await page.getByRole('heading',{name:/本机管理/}).waitFor()
 await page.getByRole('link',{name:'配置我的 API'}).click()

 const dialog=page.getByRole('dialog')
 const button=(scope,name)=>scope.getByRole('button',{name,exact:true})
 const add=()=>button(page,'＋ 添加模型').click()
 const url=i=>'https://interface-'+i+'.example.com/v1'
 const secret=randomBytes(32).toString('hex')
 async function create(group,i,id,extra=async()=>{}){
  await add()
  const select=dialog.getByLabel('使用接口')
  if(i>1)await select.selectOption('')
  await button(dialog,group).click()
  if(i){
   await dialog.getByLabel('API 地址').fill(url(i))
   await dialog.getByLabel('新 API Key',{exact:true}).fill(secret+i+'-demo')
  }
  await dialog.getByLabel('模型名称',{exact:true}).fill(id)
  await extra()
  await button(dialog,'保存模型').click()
  await dialog.waitFor({state:'hidden'})
  await page.locator('.binding-options article').filter({hasText:id}).first().waitFor()
  assert.equal(await page.locator('body').innerText().then(t=>t.includes(secret)),false)
 }
 await create('文本与识图',1,'custom-same')
 await create('图片',2,'custom-same',async()=>{
  await dialog.getByLabel('接口协议').selectOption('async-image')
  await dialog.getByLabel('最多参考图').fill('3')
  await dialog.getByLabel('3:4',{exact:true}).check()
  await dialog.getByText('高级设置',{exact:true}).click()
  await dialog.getByLabel('任务查询路径').fill('/jobs/{id}')
  await dialog.getByLabel('任务编号字段').fill('data.task')
 })
 await create('视频',3,'custom-same',async()=>{
  await dialog.getByLabel('视频时长').fill('5, 10')
  await dialog.getByLabel('支持的清晰度').fill('480p, 720p')
  await dialog.getByLabel('视频提示词').selectOption('h3')
  await dialog.getByLabel('最多参考图').fill('3')
  await dialog.getByLabel('首尾帧').check()
  await dialog.getByLabel('视频参考').check()
 })
 await create('文本与识图',0,'second-text',async()=>{
  await dialog.getByLabel('设为默认模型').check()
  await dialog.getByLabel('图片识别').uncheck()
 })
 const count=async table=>app.db.prepare('SELECT COUNT(*) n FROM '+table).first('n')
 assert.equal(await count('provider_credentials'),3)
 assert.equal(await count('provider_models'),4)
 assert.equal(await count('provider_model_mappings'),6)
 const get=async path=>page.evaluate(async path=>(await (await fetch('/api/v1/providers'+path)).json()).data,path)
 let status=await get('')
 assert.equal(status.mappings.find(m=>m.purpose==='text').modelId,'second-text')
 for(const [name,version] of [['vision',1],['image_edit',2],['video',3]]){
  const m=status.mappings.find(m=>m.purpose===name)
  assert.equal(m.credentialVersion,version)
  assert.ok(m.usable)
 }
 assert.equal(status.mappings.find(m=>m.purpose==='image_edit').options.idField,'data.task')
 const video=status.mappings.find(m=>m.purpose==='video').options
 assert.equal(video.promptStyle,'h3')
 assert.deepEqual(video.qualities,['480','720'])
 assert.equal(video.firstLast,true)
 assert.ok(!JSON.stringify(status).includes(secret))
 assert.ok(await button(page,'获取模型列表').isDisabled())
 const row=page.locator('.binding-options article').filter({hasText:'second-text'})
 await button(row,'禁用').click()
 await button(row,'启用').waitFor()
 assert.equal((await get('')).mappings.some(m=>m.modelId==='second-text'),false)
 await button(row,'启用').click()
 await button(row,'编辑').click()
 await dialog.getByLabel('模型名称',{exact:true}).fill('renamed-text')
 await button(dialog,'保存模型').click()
 const updated=page.locator('.binding-options article').filter({hasText:'renamed-text'})
 await button(updated,'删除').click()
 await button(dialog,'确认删除').click()
 await updated.waitFor({state:'hidden'})
 assert.equal(await count('provider_models WHERE available=1'),3)
 for(const [width,height] of [[1024,768],[1366,768],[1920,1080]]){
  await page.setViewportSize({width,height})
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
  await add()
  await button(dialog,'视频').click()
  await dialog.getByText('高级设置',{exact:true}).click()
  assert.equal(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth&&el.querySelector('fieldset').scrollWidth<=el.querySelector('fieldset').clientWidth),true)
  await button(dialog,'取消').click()
 }
 await page.reload()
 await page.getByRole('heading',{name:'个人 API',exact:true}).waitFor()
 await page.getByRole('navigation',{name:'模型用途'}).getByRole('button',{name:/视频/}).click()
 await page.locator('.binding-options article').filter({hasText:'custom-same'}).waitFor()
 if(process.env.COMMUNITY_SETTINGS_PREVIEW==='1'){
  // Capture only the disposable fixture's redacted settings. No credential form is open.
  await page.getByLabel('选择 API Key').selectOption({index:2})
  await page.locator('.base-url').filter({hasText:url(3)}).waitFor()
  assert.equal(await page.locator('input[type=password]').count(),0)
  assert.equal(await page.locator('body').innerText().then(t=>t.includes(secret)),false)
  await page.setViewportSize({width:1600,height:1100})
  await page.evaluate(()=>window.scrollTo(0,0))
  await page.screenshot({path:'.local/preview-settings.png',animations:'disabled'})
  await button(page.locator('.binding-options article'),'编辑').click()
  await dialog.getByLabel('视频时长').waitFor()
  await page.screenshot({path:'.local/preview-video-options.png',animations:'disabled'})
  await button(dialog,'取消').click()
 }
 await page.locator('.api-history > summary').click()
 await page.getByText('暂无调用记录',{exact:true}).first().waitFor()
 for(const target of ['images','copywriting','full-note','live']){
  await visit('/app/'+target)
  await page.waitForLoadState('networkidle')
  if(target!=='live')await button(page,'新建任务').click()
  const count=target==='full-note'?2:1
  await page.waitForFunction(n=>Array.from(document.querySelectorAll('select')).filter(s=>s.selectedOptions[0]?.text.includes('custom-same')).length>=n,count)
  const values=await page.locator('select').evaluateAll(nodes=>nodes.filter(n=>n.selectedOptions[0]?.text.includes('custom-same')).map(n=>n.value))
  if(target!=='live'){
   const versions=values.map(item=>JSON.parse(item)[0]).sort()
   assert.deepEqual(versions,target==='full-note'?[1,2]:[target==='images'?2:1])
  }
  if(target==='images'){
   await button(page,'16:9').click()
   await page.locator('.creation-picker .conflict').filter({hasText:'图片模型不支持 16:9 比例'}).first().waitFor()
   assert.equal(await page.getByRole('button',{name:/生成一张图片/}).isDisabled(),true)
  }
 }
 assert.deepEqual(failures,[])
 assert.deepEqual(external,[])
 assert.deepEqual(errors,[])
 assert.equal(await app.blocked(),0)
 assert.equal(await count('provider_runs'),0)
 console.log('OK 离线三接口同名模型、跨用途复用、设置默认、能力与协议映射、禁用/启用、编辑/删除、三种分辨率、调用记录、图片/文案/整篇/Live 选模与图片兼容拦截，无真实模型调用')
} catch(err){
 console.error({url:page.url(),failures,external,errors,visible:page.url().endsWith('/admin/invites')?undefined:(await page.locator('body').innerText()).slice(-360)})
 throw err
} finally{
 await browser.close()
 await app.close()
 if(/^\.data-verify-[a-f0-9]{24}$/.test(name)&&dirname(dir)===local('.')&&await realpath(dir)===dir)
  await rm(dir,{recursive:true,maxRetries:3})
}

