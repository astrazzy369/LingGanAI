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
const app=await serve({name,port:19376,online:false})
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
 await page.getByLabel('每日调用上限').fill('0')
 await page.getByRole('button',{name:'保存上限'}).click()
 await page.getByText('调用上限已保存。').waitFor()
 await page.reload()
 await page.getByLabel('每日调用上限').waitFor()
 assert.equal(await page.getByLabel('每日调用上限').inputValue(),'0')
 console.log('OK 本机初始化、管理员密码登录与个人调用上限保存')
 await page.getByRole('link',{name:'探索画廊',exact:true}).first().click()
 for(const target of ['studio','canvas']){
  if(target==='canvas')await visit('/app/commerce/editor#gallery')
  await page.locator('.gallery .card').nth(11).waitFor()
  assert.equal(await page.locator('.gallery .card').count(),12)
  await page.locator('.gallery .card .poster').first().click()
  const detail=page.locator('.galleryDialog.detail[open]')
  await detail.waitFor()
  if(target==='studio'){
   await detail.getByRole('button',{name:'免费解锁',exact:true}).click()
   await page.getByRole('button',{name:'确认免费解锁'}).click()
  }
  await detail.getByRole('button',{name:'新建画布使用'}).waitFor()
  await detail.getByRole('button',{name:'关闭详情'}).click()
  console.log('OK '+target+' 画廊 12 份模板与本机解锁状态')
 }
 await page.locator('.hub').getByRole('button',{name:'我的工作流',exact:true}).click()
 await page.getByRole('button',{name:'我创建的'}).first().waitFor()
 await page.locator('.hub').getByRole('button',{name:'技能市场',exact:true}).click()
 await page.getByRole('button',{name:'新建 Skill'}).first().waitFor()
 for(const [path,title] of [['skills','创作 Skill · 社区版'],['canvas-skills','画布 Skill · 社区版']]){
  await visit('/admin/'+path)
  await page.getByRole('heading',{name:title,exact:true}).waitFor()
  await page.getByText(/修订 [1-9]\d* · [1-9]\d* 条规则/).first().waitFor()
 }
 const pages=['home','images','copywriting','full-note','topics','live','assets','tools/photo-wash','tools/xhs-selection/rankings','works','products','products?view=plans','activities','settings/profile','help']
 for(const path of pages){
  const response=await visit('/app/'+path)
  assert.equal(response.status(),200)
  await page.locator('.workbench-content').first().waitFor()
  await page.waitForLoadState('networkidle')
  assert.equal(new URL(page.url()).pathname,'/app/'+path.split('?')[0])
  const text=await page.locator('body').innerText()
  assert.doesNotMatch(text,/页面暂时未能加载|充值积分|会员价|暂无访问权限|服务器响应异常|服务响应异常|分享赚积分/)
 }
 console.log('OK '+pages.length+' 个工作台页面')
 await visit('/admin/invites')
 await page.getByRole('button',{name:'生成邀请码'}).click()
 await page.getByRole('button',{name:'确认提交'}).click()
 const inviteCode=await page.getByLabel('新邀请码').inputValue()
 assert.deepEqual(failures.splice(0),[['/api/v1/admin/invites',428]])
 assert.ok(inviteCode)
 const member=await browser.newContext({serviceWorkers:'block'})
 await member.route('**/*',route=>{
  const {origin,pathname}=new URL(route.request().url())
  if(origin!==app.origin){external.push(pathname);return route.abort()}
  return route.continue()
 })
 const registration=await member.newPage()
 registration.setDefaultTimeout(7500)
 registration.on('response',r=>{if(r.status()>=400)failures.push([new URL(r.url()).pathname,r.status()])})
 registration.on('pageerror',e=>errors.push(e.message))
 await registration.goto(app.origin+'/')
 await registration.getByRole('link',{name:'使用邀请码注册'}).click()
 // A guest session has no authenticated /me record.
 assert.deepEqual(failures.splice(0),[['/api/v1/auth/me',401]])
 await registration.locator('#auth-email').fill('offline-member@example.test')
 await registration.locator('#auth-invite').fill(inviteCode)
 await registration.getByText('本机不发送邮件。管理员可用「5.检查运行环境」查看验证码，前台启动时请查看原终端。').waitFor()
 // Only the temporary in-process test service can issue this one-time code.
 let code=''
 const original=process.stdout.write
 try{
  process.stdout.write=function(chunk,...args){
   const match=String(chunk).match(/\[LOCAL VERIFICATION\] register offline-member@example\.test: (\d{6})/)
   if(!match)return original.call(this,chunk,...args)
   code=match[1]
   return true
  }
  await registration.getByRole('button',{name:'获取验证码'}).click()
  await registration.getByText('请向本机管理员获取验证码。后台运行时请在「5.检查运行环境」中输入 C。').waitFor()
  for(let i=0;i<25&&!code;i++)await new Promise(r=>setTimeout(r,100))
 }finally{process.stdout.write=original}
 assert.ok(code,'未收到本机注册验证码')
 const memberPassword=randomBytes(10).toString('hex')
 await registration.locator('#auth-code').fill(code)
 await registration.locator('#auth-password').fill(memberPassword)
 await registration.locator('#auth-confirm').fill(memberPassword)
 await registration.locator('form button[type=submit]').click()
 await registration.waitForURL('**/app/**')
 await registration.goto(app.origin+'/app/settings/models')
 await registration.getByLabel('每日调用上限').waitFor()
 await registration.getByRole('heading',{name:'个人 API',exact:true}).waitFor()
 assert.equal(await registration.getByLabel('API 地址',{exact:true}).inputValue(),'https://api.openai.com/v1')
 await registration.getByLabel('新 Key 名称').fill('离线测试')
 await registration.getByLabel('新 API Key',{exact:true}).fill(randomBytes(32).toString('hex'))
 await registration.getByRole('button',{name:'添加 API Key',exact:true}).click()
 const refresh=registration.getByRole('button',{name:'获取模型列表',exact:true})
 await refresh.waitFor()
 assert.equal(await refresh.isDisabled(),true)
 assert.equal(await app.db.prepare("SELECT count(*) n FROM provider_credentials WHERE provider='openai'").first('n'),1)
 await member.close()
 console.log('OK 本机管理员邀请、终端验证码注册、成员 API 配置入口')
 assert.deepEqual(errors,[])
 assert.deepEqual(failures,[])
 assert.deepEqual(external,[])
 assert.equal(app.blocked(),0)
 for(const table of ['provider_runs','point_ledger'])assert.equal(await app.db.prepare('SELECT count(*) n FROM '+table).first('n'),0)
 console.log('OK 个人工作流、技能市场、独立 Skill 库、无外部请求或供应商任务')
} catch(err){
 console.error({url:page.url(),failures,external,errors,visible:page.url().endsWith('/admin/invites')?undefined:(await page.locator('body').innerText()).slice(-360)})
 throw err
} finally{
 await browser.close()
 await app.close()
 if(/^\.data-verify-[a-f0-9]{24}$/.test(name)&&dirname(dir)===local('.')&&await realpath(dir)===dir)
  await rm(dir,{recursive:true,maxRetries:3})
}
