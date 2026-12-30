// Run after npm run build. Intercept every request, including documents and assets.
import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'

const origin='http://127.0.0.1:18942'
const browser=await chromium.launch({args:['--disable-background-networking']})
const ctx=await browser.newContext({serviceWorkers:'block',viewport:{width:1440,height:900}})
const page=await ctx.newPage()
page.setDefaultTimeout(5000)
const failed=[],unexpected=[]
page.on('pageerror',error=>failed.push(error.message))
let initialized=false,role='admin',budget=20,galleryReads=0,unlocked=false
const creds={email:'local@example.test',password:'Aa1-'+crypto.randomUUID().slice(0,14),token:'setup-only-in-this-mock'}
const fixture={id:'offline-card',title:'离线素材示例',category:'演示',description:'本机测试',count:1,issues:[],cover:'offline.png',price:0,revision:1,
 doc:{nodes:[{k:'text',t:'正文',txt:'从本机开始',mi:-1,x:0,y:0}],edges:[],notes:[],media:[]}}
const data=(route,value)=>route.fulfill({json:{ok:true,data:value}})
const file=(route,path)=>readFile(new URL('../dist/client/'+path,import.meta.url))
 .then(body=>route.fulfill({body,contentType:({'.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'})[extname(path)]||'text/html; charset=utf-8'}))
 .catch(()=>{failed.push('Missing built file '+path);return route.abort()})
await ctx.route('**/*',async route=>{
 const req=route.request(),url=new URL(req.url()),path=url.pathname,method=req.method()
 if(url.origin!==origin){unexpected.push(path);return route.abort()}
 if(path.startsWith('/assets/'))return file(route,'assets/'+basename(path))
 if(path.startsWith('/api/v1/commerce/assets/'))return file(route,'canvas-static/'+basename(path))
 if(path==='/app/commerce/editor')return file(route,'canvas-static/editor.shell')
 if(req.resourceType()==='document')return file(route,'index.html')
 if(path==='/api/community/state')return route.fulfill({json:{initialized,offline:true}})
 if(path==='/api/community/setup'&&method==='POST'){
   assert.deepEqual(req.postDataJSON(),creds)
   initialized=true
   return route.fulfill({json:{ok:true}})
 }
 const user={id:'local-user',email:creds.email,modules:['galleryBrowse','galleryUse','galleryUnlock','canvas','skillsBrowse','skillsUse','skillsUnlock'],role}
 if(path==='/api/v1/auth/me'||path==='/api/v1/auth/login')return data(route,{user,csrfToken:'local-fixture'})
 if(path==='/api/v1/auth/config')return data(route,{localAdminPasswordOnly:true})
 if(path==='/api/v1/providers/budget'){
  if(method==='PUT'){assert.equal(req.headers()['x-csrf-token'],'local-fixture');budget=req.postDataJSON().dailyLimit}
  return data(route,{dailyLimit:budget,used:0,remaining:budget})
 }
 if(path==='/api/v1/providers')return data(route,{credential:{configured:false},encryptionReady:true,mappings:[],credentials:[]})
 if(path==='/api/v1/gallery'){
  if(url.searchParams.has('file'))return route.fulfill({status:503})
  if(method==='POST'){
   const body=req.postDataJSON()
   assert.equal(body.action,'unlock');assert.equal(body.price,0);unlocked=true
   return data(route,{})
  }
  if(url.searchParams.has('id'))return data(route,{...fixture,unlocked})
  galleryReads++
  return data(route,[{...fixture,unlocked}])
 }
 if(path==='/api/v1/commerce/api/init')return route.fulfill({json:{pricing:{},runs:[],catalog:[],snapshots:[],brands:[],batches:[],
   projects:[{id:'local',name:'本机项目',state:'draft',config:{counts:[1,0,0,0,0,0],sources:[],mapping:[]}}]}})
 if(path==='/api/v1/commerce/api/hub')return route.fulfill({json:{items:[],likes:[]}})
 if(method!=='GET')unexpected.push(method+' '+path)
 return data(route,{items:[],notices:[],count:0})
})
try {
 await page.goto(origin)
 await page.getByText('创建本机管理员').waitFor()
 for(const [width,height] of [[390,844],[1366,768],[1920,1080]]){
  await page.setViewportSize({width,height})
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 }
 await page.getByLabel('管理员邮箱').fill(creds.email)
 await page.getByLabel('登录密码').fill(creds.password)
 await page.getByLabel('一次性初始化口令').fill(creds.token)
 await page.getByRole('button',{name:/创建账号/}).click()
 await page.waitForURL('**/admin/login?setup=1')
 assert.ok(initialized)
 await page.locator('#auth-email').fill(creds.email)
 await page.locator('#auth-password').fill(creds.password)
 await page.locator('form button[type=submit]').click()
 await page.getByRole('heading',{name:/本机管理/}).waitFor()
 assert.equal(await page.locator('a[href^="/admin/points"],a[href^="/admin/membership"]').count(),0)
 role='user'
 await page.goto(origin+'/app/settings/models')
 await page.getByRole('heading',{name:'API 与模型'}).waitFor()
 await page.locator('input[type=password]').first().waitFor()
 await page.getByLabel('每日调用上限').fill('0')
 await page.getByRole('button',{name:'保存上限'}).click()
 await page.getByText('调用上限已保存。').waitFor()
 assert.equal(budget,0)
 await page.getByRole('link',{name:'探索画廊',exact:true}).first().click()
 await page.getByText(fixture.title,{exact:true}).first().click()
 await page.getByRole('dialog').first().waitFor()
 await page.getByRole('dialog').getByRole('button',{name:'免费解锁',exact:true}).click()
 await page.getByRole('button',{name:'确认免费解锁'}).click()
 await page.getByRole('button',{name:'新建画布使用'}).waitFor()
 assert.equal(unlocked,true)
 assert.equal(galleryReads,1)
 assert.equal(await page.locator('a[href="/app/membership"],a[href="/app/rewards"]').count(),0)
 console.log('Offline UI passed: setup, login, admin navigation, personal API settings, zero limit, gallery details')
 if(!process.argv.includes('--studio-only')){
  await page.goto(origin+'/app/commerce/editor#gallery')
  await page.getByText(fixture.title,{exact:true}).first().click()
  await page.getByRole('dialog').first().waitFor()
  await page.getByRole('button',{name:'关闭详情'}).click()
  assert.equal(galleryReads,2)
  await page.locator('.hub').getByRole('button',{name:'我的工作流',exact:true}).click()
  await page.getByRole('button',{name:'我创建的'}).first().waitFor()
  await page.locator('.hub').getByRole('button',{name:'技能市场',exact:true}).click()
  await page.getByRole('button',{name:'新建 Skill'}).first().waitFor()
  console.log('Offline UI passed: embedded gallery, personal workflows and skills')
 }
 assert.deepEqual(failed,[])
 assert.deepEqual(unexpected,[])
} catch(error){
 console.error({page:page.url(),errors:failed,unexpected,visible:(await page.locator('body').innerText()).slice(0,420)})
 throw error
} finally{await browser.close()}
