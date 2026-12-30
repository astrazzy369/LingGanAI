import assert from 'node:assert/strict'
import {mkdir,readFile} from 'node:fs/promises'
import {homePhotos} from '../scripts/home-photos.mjs'
import {chromium} from 'playwright'

// Called with the disposable launcher instance. Leave SW registration and the
// network intact so a stopped service really refuses the navigation.
export async function verifyReconnect({url,email,password,stop,start}){
 const browser=await chromium.launch({args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']})
 try{
  const desktop={width:1366,height:768}
  const ctx=await browser.newContext({viewport:desktop,serviceWorkers:'allow'})
  const page=await ctx.newPage()
  const screenshots=process.env.COMMUNITY_PWA_PREVIEW==='1'
  if(screenshots)await mkdir('output/playwright',{recursive:true})
  const capture=async name=>{
   if(screenshots)await page.screenshot({path:'output/playwright/'+name+'.png',animations:'disabled'})
  }
  page.setDefaultTimeout(12000)
  await page.goto(url+'/admin/login')
  await page.locator('#auth-email').fill(email)
  await page.locator('#auth-password').fill(password)
  await page.locator('form button[type=submit]').click()
  await page.getByRole('heading',{name:/本机管理/}).waitFor()
  const checkPhotos=async()=>{
   const section=page.locator('.home-inspiration')
   await section.scrollIntoViewIfNeeded()
   await page.waitForFunction(()=>{
    const imgs=[...document.querySelectorAll('.home-inspiration .cover img')]
    return imgs.length===4&&imgs.every(img=>img.complete&&img.naturalWidth>0)
   })
   assert.deepEqual(await section.locator('.card-title').allTextContents(),homePhotos.map(p=>p.title))
   assert.deepEqual(await section.locator('.category-badge').allTextContents(),['食饮生鲜','宠物用品','饰品','鞋靴箱包'])
   for(const action of ['.use-button','.full-note'])assert.equal(await section.locator(action+':enabled').count(),4)
  }
  const path=url+'/app/home?origin=check'
  await page.goto(path)
  await checkPhotos()
  if(screenshots)await page.locator('.home-inspiration').screenshot({path:'output/playwright/community-packaged-photos.png',animations:'disabled'})
  await page.locator('.workbench-content').waitFor()
  await page.waitForFunction(()=>navigator.serviceWorker.controller?.scriptURL.endsWith('/app/sw.js'))
  const cache=async()=>page.evaluate(async()=>{
   const keys=(await caches.keys()).filter(name=>name.startsWith('linggan-program-v1-'))
   const files=[]
   for(const k of keys)for(const req of await (await caches.open(k)).keys())files.push(req.url)
   return files.sort()
  })
  await page.reload({waitUntil:'networkidle'})
  const stored=await cache()
  assert.ok(stored.some(f=>f.endsWith('.js'))&&stored.some(f=>f.endsWith('.css')))
  assert.ok(stored.every(f=>/^\/(assets|api\/v1\/commerce\/assets)\/[\w.-]+\.(css|js)$/.test(new URL(f).pathname)))
  await stop()
  await assert.rejects(fetch(url+'/api/community/state',{signal:AbortSignal.timeout(3000)}),e=>e.cause?.code==='ECONNREFUSED')
  const retry=page.getByRole('link',{name:'重新连接'})
  const reconnect=async()=>{
   const [response]=await Promise.all([page.waitForNavigation({waitUntil:'domcontentloaded'}),retry.click()])
   return response
  }
  async function offline(response){
   assert.ok(response.fromServiceWorker())
   assert.equal(response.status(),503)
   assert.equal(response.headers()['cache-control'],'no-store')
   assert.equal(page.url(),path)
   await page.getByRole('heading',{name:'本机服务未连接'}).waitFor()
   await page.getByText('2.启动灵感AI.bat',{exact:true}).waitFor()
   assert.doesNotMatch(await page.locator('body').innerText(),/请联网后刷新|暂时无法连接网络/)
   await retry.waitFor()
  }
  await offline(await page.reload())
  await capture('community-stopped')
  await offline(await reconnect())
  for(const [width,height] of [[390,844],[320,568],[474,248]]){
   await page.setViewportSize({width,height})
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
   assert.ok(await page.evaluate(()=>document.querySelector('a').getBoundingClientRect().bottom<=innerHeight))
   if(width===390)await capture('community-stopped-mobile')
   if(width===474)await capture('community-stopped-compact')
  }
  await page.setViewportSize(desktop)
  const remaining=await cache()
  assert.ok(stored.every(f=>remaining.includes(f)))
  await start()
  const restored=await reconnect()
  assert.equal(restored.status(),200)
  await page.locator('.workbench-content').waitFor()
  await page.waitForLoadState('networkidle')
  assert.equal(page.url(),path)
  assert.equal(await retry.count(),0)
  assert.ok(await page.evaluate(()=>!!navigator.serviceWorker.controller))
  const after=await cache()
  assert.ok(stored.every(f=>after.includes(f)))
  const {version}=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8'))
  await page.getByRole('button',{name:'V'+version+' 查看更新日志',exact:true}).waitFor()
  await checkPhotos()
  console.log('OK 安装包内四张实拍封面在停机前和重连后均可见')
  await capture('community-reconnected')
  console.log('OK 停机后显示本机服务提示，停机重连仍为 503，启动后重连恢复原工作台与查询参数，保留 '+stored.length+' 个程序缓存文件')
 }finally{await browser.close()}
}
