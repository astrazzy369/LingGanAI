import {test} from 'node:test'
import assert from 'node:assert/strict'
import {DatabaseSync} from 'node:sqlite'
import {readFileSync} from 'node:fs'
import {seedSkills} from '../scripts/community-skills.mjs'
import {PromptRepository} from '../server/prompts/repository'
import {definitions} from '../server/prompts/engine'
import {loadSkills,loadCanvasSkills,compileSkills} from '../server/prompts/skills'
import {blankContext,parseSkill,markdown} from '../src/shared/skills'
import {scopeKeys} from '../src/shared/prompt-scopes'
import {categories} from '../src/shared/product-creation'
import {compileLive,plannerText,readPlan} from '../server/videos/live-skills'
import {compileCanvasReference} from '../server/prompts/canvas-h3'
import {parsePhotography} from '../server/prompts/photography'
import {parseStrategy} from '../server/prompts/product-strategy'
import type {D1Database} from '@cloudflare/workers-types'

// D1's read API backed by an isolated SQLite database. No provider or network.
function fixture() {
  const db=new DatabaseSync(':memory:')
  db.exec(readFileSync(new URL('../migrations/0001_schema.sql',import.meta.url),'utf8'))
  seedSkills(db)
  const d1={prepare(sql:string) {
    const statement=db.prepare(sql)
    let args:any[]=[]
    return {
      bind(...params:any[]){args=params;return this},
      async first(field?:string) {
        const row=statement.get(...args)
        return (field?row?.[field]:row)??null
      },
      async all(){return {results:statement.all(...args)}}
    }
  }} as unknown as D1Database
  return {db,d1}
}

test('two installs leave local edits, disabled releases and schema integrity intact',async t=>{
  const {db,d1}=fixture()
  t.after(()=>db.close())
  const studio=await loadSkills(d1),canvas=await loadCanvasSkills(d1)
  assert.ok(studio?.layered && studio.liveV2 && studio.threeStages && studio.h3English)
  assert.ok(canvas?.layered)
  assert.ok(studio.items.every(s=>!s.modules.includes('commerce')))
  assert.ok(canvas.items.every(s=>s.modules.length===1&&s.modules[0]==='commerce'))
  for (const {id,version,...skill} of [...studio.items,...canvas.items]) {
    assert.deepEqual(parseSkill(markdown(skill)),skill)
  }
  db.exec("UPDATE prompt_templates SET name='Edited' WHERE id='free'; UPDATE skill_releases SET enabled=0")
  seedSkills(db)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[])
  assert.equal(db.prepare("SELECT name FROM prompt_templates WHERE id='free'").get()?.name,'Edited')
  assert.equal(await loadSkills(d1),null)
  assert.deepEqual(await loadCanvasSkills(d1),canvas)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM skill_versions').get()?.n,studio.items.length)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM canvas_skill_versions').get()?.n,canvas.items.length)
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM prompt_versions').get()?.n,43)
  assert.throws(()=>compileSkills(studio,{...blankContext(),module:'commerce'},[]))
  assert.throws(()=>compileSkills(canvas,blankContext(),[]))
})

test('every community template and section renders through PromptRepository with pinned fragments',async t=>{
  const {db,d1}=fixture()
  t.after(()=>db.close())
  const repo=new PromptRepository(d1)
  assert.equal(Object.keys(definitions).length,43)
  for (const [id,{variables,sections,output}] of Object.entries(definitions)) {
    const params=Object.fromEntries(Object.entries(variables).map(([key,s])=>[
      key,key==='writingSamples'?JSON.stringify(['今天带上这个小杯子，在路上喝水正方便。']):
      key==='target'?'title':key==='productFacts'?'白色杯子':s.default||(s.required?s.choices?.[0]??'杯子':'')
    ]))
    for (const section of output==='fragment'?[undefined]:sections.filter(k=>k!=='system')) {
      const snap=await repo.preview(id,params,{section})
      assert.ok(snap.messages.length,id)
      for (const msg of snap.messages) {
        assert.ok(msg.content.trim(),id)
        assert.doesNotMatch(msg.content,/\{\{include:|\$\{/,id)
      }
    }
  }
  const strategy=parseStrategy((await repo.version('fragment:product-strategy')).body)
  assert.deepEqual(Object.keys(strategy.catalog),Object.keys(categories))
  const photo=parsePhotography((await repo.version('fragment:photography')).body)
  assert.deepEqual(Object.keys(photo.profiles),Object.keys(categories))
})

test('163 scopes preserve single image and route to independent studio, Live and canvas skills',async t=>{
  const {db,d1}=fixture()
  t.after(()=>db.close())
  const studio=await loadSkills(d1),canvas=await loadCanvasSkills(d1)
  assert.ok(studio&&canvas)
  assert.equal(Object.keys(categories).length,11)
  assert.equal(scopeKeys.length,163)
  for (const subject of scopeKeys) {
    const parent=subject.split(' / ')[0]
    for (const module of ['images','full-note','commerce']) {
      const result=compileSkills(module==='commerce'?canvas:studio,{...blankContext(),module,subject},[{role:'user',content:'显示一个杯子'}])
      assert.ok(result.trace?.singleImage)
      assert.ok(result.trace.hits.some(h=>h.title.startsWith(parent+' · ')),subject)
      assert.ok(result.messages[0].content.startsWith('仅生成一张图片。'))
    }
    const context={...blankContext(),module:'commerce',stage:'video',subject,model:'minimax-h3-wenxi'}
    const result=compileCanvasReference(canvas,context)
    assert.ok(result.trace?.hits.length)
    assert.doesNotMatch(result.messages[0].content,/\p{Script=Han}/u)
    const seed={model:'minimax-h3-wenxi',feature:'live-h3',seconds:'5',subject,action:'subtle',moderate:true,requirements:'自然呼吸',legacy:'',generationMode:'standard' as const}
    const live=await compileLive(d1,studio,seed,{})
    assert.ok(live.trace.hits.some(h=>h.title.startsWith(parent+' · ')),subject)
    assert.match(live.messages[0].content,/Breathe softly\./)
    assert.doesNotMatch(live.messages[0].content,/\p{Script=Han}|\{\{|undefined/u)
    assert.match(live.messages[0].content,/^For the target video, at 0\.00 seconds into the target video, <Picture 1> \(from \[Shot 1\]\) is fully referenced\.\n\nintegrated_multimodal_description: \[Shot 1\] .+\n\noverall_soundscape: N\/A\n\nnon_diegetic_music: N\/A$/)
    assert.match(live.trace.review!,/自然呼吸/)
  }
})

test('all motion controls, English advanced planning and other Live models compile locally',async t=>{
  const {db,d1}=fixture()
  t.after(()=>db.close())
  const studio=await loadSkills(d1)
  assert.ok(studio)
  for (const action of ['subtle','camera','product']) for (const moderate of [true,false]) {
    const seed={model:'minimax-h3-wuxi',feature:'live-h3',subject:'饰品 / 项链',action,moderate,requirements:'',legacy:'',seconds:'5',generationMode:'advanced' as const}
    const planner=plannerText(studio,seed)
    assert.match(planner,/JSON/)
    assert.doesNotMatch(planner,/\{\{/)
    const evidence=readPlan(JSON.stringify({scene:'展示项链',en:{scene:'A necklace rests on a stand.'}}))
    const {messages,trace}=await compileLive(d1,studio,seed,evidence)
    assert.match(messages[0].content,/A necklace rests on a stand\./)
    assert.doesNotMatch(messages[0].content,/\p{Script=Han}|\{\{/u)
    assert.ok(trace.hits.some(h=>h.name==='community-live-'+action+'-'+(moderate?'moderate':'gentle')))
    const alt=await compileLive(d1,studio,{...seed,model:'offline-video',feature:'live-delivery',multi:true},evidence)
    assert.match(alt.messages[0].content,/@Image 1/)
    assert.match(alt.messages[0].content,/展示项链/)
  }
})

import {sampleBase} from '../server/prompts/skill-preview'
import {initialChoice} from '../src/shared/product-creation'
import {reshootRule} from '../src/shared/natural-reshoot'
import {policy} from '../server/prompts/photography'
import {enforceReshootPlan,reshootDirection} from '../server/prompts/natural-reshoot'

test('administrator preview uses the published templates at every stage without running a model',async t=>{
  const {db,d1}=fixture()
  t.after(()=>db.close())
  const set=await loadSkills(d1)
  for (const module of ['images','full-note']) for (const stage of ['observe','plan','image','redo','vision','check','locate']) {
    const context={...blankContext(),module,stage,scenePolicy:'smart',subject:'服装穿搭 / 棉服'}
    const sample=await sampleBase(d1,context,{},set)
    assert.ok(sample.messages[0]?.content.length,stage)
    assert.doesNotMatch(sample.messages[0].content,/undefined/)
    if(stage==='image'){
      assert.doesNotMatch(sample.messages[0].content,/只返回一个 JSON/)
      const compiled=compileSkills(set,context,sample.messages)
      assert.ok(compiled.trace?.singleImage)
    }
  }
  for (const [module,stage] of [['copywriting','copy'],['full-note','copy'],['topics','title']]) {
    const context={...blankContext(),module,stage,subject:'食饮生鲜 / 贝果'}
    const sample=await sampleBase(d1,context,{},set)
    assert.ok(sample.messages[0]?.content.length)
  }
  for (const model of ['minimax-h3-wenxi','offline-video','happywan']) {
    const context={...blankContext(),module:'live',stage:'video',action:'subtle',model}
    const sample=await sampleBase(d1,context,{},set)
    assert.ok(sample.messages[0]?.content.length)
  }
})

test('editable motion profiles reach Live, reshoot strength and per-shot locks work in every parent category',async t=>{
  const {db,d1}=fixture()
  t.after(()=>db.close())
  const repo=new PromptRepository(d1),version=await repo.version('fragment:photography')
  const photo=parsePhotography(version.body)
  const studio=await loadSkills(d1)
  assert.ok(studio)
  for (const category of Object.keys(categories)) {
    assert.equal(Object.keys(photo.profiles[category].motion!).length,6)
    for (const [index,strength] of ['轻微','适中','较大'].entries()) {
      const choice={...initialChoice(),category,strength}
      const shot=reshootRule({...choice,controls:{手部:'锁定',姿势:'锁定'}},0,category,policy(photo))!
      assert.ok(!shot.targets.includes('pose'))
      assert.equal(shot.targets.length,index+1)
      const direction=reshootDirection(shot,choice,false,'demo',false,photo)
      assert.ok(direction.includes(strength))
      assert.doesNotMatch(direction,/undefined/)
      const result=enforceReshootPlan({roundDiversityBrief:'',shots:[{angle:'',framing:'',pose:'转身',background:'',prompt:'转身'}]},[shot],choice,'demo',photo)
      assert.ok(!JSON.stringify(result).includes('转身'))
    }
  }
  photo.profiles.饰品.motion!['subtle-gentle'].en='The original necklace remains on its stand.'
  db.prepare('UPDATE prompt_versions SET body=? WHERE id=?').run(JSON.stringify(photo),version.id)
  const seed={model:'minimax-h3-wenxi',feature:'live-h3',subject:'饰品 / 项链',action:'subtle',moderate:false,requirements:'',legacy:'',seconds:'5',generationMode:'standard' as const,photo:version.id}
  const result=await compileLive(d1,studio,seed,{})
  assert.match(result.messages[0].content,/The original necklace remains on its stand\./)
})

import {ImageBatchService} from '../server/image-batches/service'
import {ProviderRepository} from '../server/providers/repository'
import {prepareLive} from '../server/videos/live-pipeline'
import {imageInputs} from '../src/shared/image-settings'
import {planRefs, visualMessage} from '../server/providers/visual-plan'
import {OpenAIClient} from '../server/providers/openai'
import {imageDimensions} from '../server/providers/image-dimensions'
import {imagePromptSnapshot} from '../server/providers/image-prompt'
import {crc32,deflateSync} from 'node:zlib'
import type {Env} from '../src/worker/env'

// Record the actual batch statements and stop before writing any tasks.
// The services use only in-memory templates, simulated model mappings and assets.
test('image and full-note batches schedule one output per source with no extra analysis in standard mode',async t=>{
  const {db,d1}=fixture()
  t.after(()=>db.close())
  const ids=['reference-one','reference-two','reference-three']
  const data={imageMode:'inspire',imageRatio:'3:4',imageCount:ids.length,imageCategory:'家居生活',
    imageOptions:{reshoot:'v1',productChoice:{...initialChoice(),category:'家居生活',item:'杯子'}},
    noteReferenceIds:ids,assetIds:ids,imageReferenceId:ids[0],referenceStrategy:'per-image',requirements:'为办公室选杯子'}
  const mappings=['text','image_edit'].map(purpose=>({purpose,modelId:'offline-'+purpose,version:1,credentialVersion:1,directUse:true,usable:true}))
  t.mock.method(ProviderRepository.prototype,'modelState',async()=>({mappings,policy:{limits:{}}}))
  t.mock.method(ProviderRepository.prototype,'credential',async()=>({version:1}))
  for(const kind of ['images','full-note'] as const) for(const standard of [true,false]){
    const full=kind==='full-note'
    const captures:{sql:string,params:any[]}[]=[]
    const env={SESSION_PEPPER:'temporary-local-test-only'.repeat(2),DB:{
      prepare(sql:string){
        if (!sql.startsWith('INSERT INTO image_batch'))return d1.prepare(sql)
        return {bind(...params:unknown[]){return {sql,params}}}
      },
      async batch(statements:typeof captures) {
        captures.push(...statements)
        return statements.map(()=>({meta:{changes:1}}))
      }
    }} as unknown as Env
    const batches=new ImageBatchService(env,'fixture-user','fixture-session',kind)
    t.mock.method(batches,'get',async()=>({}))
    t.mock.method(batches.records,'get',async()=>({id:'fixture-task',version:1,kind,data}))
    t.mock.method(batches.assets,'row',async(id:string)=>({id}))
    t.mock.method(batches.assets,'public',()=>({available:true}))
    const models=Object.fromEntries(mappings.filter(m=>!standard||full||m.purpose!=='text')
      .map(m=>[m.purpose,{modelId:m.modelId,mappingVersion:1,credentialVersion:1}]))
    await batches.create({taskId:'fixture-task',expectedVersion:1,credentialVersion:1,models,idempotencyKey:crypto.randomUUID(),standard})
    const first=captures.shift()!
    assert.match(first.sql,/^INSERT INTO image_batches/)
    const snap=JSON.parse(first.params[8])
    assert.equal(snap.independent,true)
    assert.equal(!!snap.threeStages,!standard)
    assert.equal(snap.callBudget,Number(full)+ids.length*(standard?1:3))
    assert.equal(captures.length,snap.callBudget)
    assert.equal(captures.filter(s=>s.sql.includes("'copywriting'")).length,Number(full))
    assert.equal(captures.filter(s=>s.sql.includes('is_analysis')).length,standard?0:ids.length)
    assert.equal(captures.filter(s=>s.params.includes('plan')).length,standard?0:ids.length)
    assert.equal(captures.filter(s=>s.params.includes('image')).length,ids.length)
    assert.deepEqual(snap.groups.map((g:any)=>g.referenceId),ids)
    for(const g of snap.groups){
      assert.equal(g.quantity,1)
      assert.deepEqual(imageInputs(data,g.referenceId).map(x=>x.id),[g.referenceId])
      assert.deepEqual(planRefs(data,g.referenceId,true).map(x=>x.id),[g.referenceId])
    }
  }
})

test('standard Live skips text mappings, advanced prepares one visual plan per source and both use English H3',async t=>{
  const {db,d1}=fixture()
  t.after(()=>db.close())
  const studio=await loadSkills(d1)
  assert.ok(studio)
  let lookups=0
  const repo={userId:'fixture-user',mappings:async()=>{
    lookups++
    return [{modelId:'offline-visual',purpose:'vision',usable:true,version:1,credentialVersion:1}]
  }} as unknown as ProviderRepository
  const seed={model:'minimax-h3-wenxi',feature:'live-h3',subject:'食饮生鲜 / 水果',action:'subtle',moderate:true,requirements:'镜头固定',legacy:'',seconds:'5'}
  for (const generationMode of ['standard','advanced'] as const){
    const [draft]=await prepareLive({DB:d1} as Env,repo,studio,['fixture-frame'],[{...seed,generationMode}])
    assert.equal(lookups,generationMode==='advanced'?1:0)
    assert.equal(!!draft.live.analysis,generationMode==='advanced')
    assert.equal(!!draft.live.mapping,generationMode==='advanced')
    assert.match(draft.submittedPrompt,/^For the target video, at 0\.00 seconds/)
    assert.match(draft.submittedPrompt,/integrated_multimodal_description: \[Shot 1\]/)
    assert.doesNotMatch(draft.submittedPrompt,/\p{Script=Han}|\{\{/u)
    if(generationMode==='standard')assert.match(draft.submittedPrompt,/Keep the camera still\./)
  }
})

// Synthetic 8-bit grayscale image for the transport boundary. No real
// photographs, access credentials, provider calls or external files.
function fixturePng(width:number,height:number) {
  const int=(n:number)=>{const b=Buffer.alloc(4);b.writeUInt32BE(n);return b}
  const chunk=(kind:string,body:Buffer)=>{
    const bytes=Buffer.concat([Buffer.from(kind),body])
    return Buffer.concat([int(body.length),bytes,int(crc32(bytes))])
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.concat([int(width),int(height),Buffer.from([8,0,0,0,0])])),
    chunk('IDAT',deflateSync(Buffer.alloc((width+1)*height))),
    chunk('IEND',Buffer.alloc(0))
  ])
}

test('HD source remains byte-identical through visual input and single-image multipart assembly',async t=>{
  const {db,d1}=fixture()
  t.after(()=>db.close())
  const original=fixturePng(2160,2880)
  const asset={id:'fixture-frame',object_key:'original.png',content_type:'image/png',file_size:original.length,
    user_id:'fixture-user',status:'active',group_status:'active',expires_at:Date.now()+60_000,group_expires:Date.now()+60_000}
  const source={DB:{prepare(){return {bind(){return {first:async()=>asset}}}}},MEDIA:{
    async get(key:string){
      assert.equal(key,asset.object_key)
      return {size:original.length,arrayBuffer:async()=>Uint8Array.from(original).buffer}
    }
  }} as unknown as Env
  const frame=await visualMessage(source,asset.user_id,[{id:asset.id,role:'主参考',shots:[1]}],[])
  assert.deepEqual(frame.meta[0].dimensions,{width:2160,height:2880})
  assert.equal(frame.meta[0].preview,false)
  const image=frame.message.content[1] as {image_url:{url:string}}
  assert.deepEqual(Buffer.from(image.image_url.url.split(',')[1],'base64'),original)
  const studio=await loadSkills(d1)
  assert.ok(studio)
  for(const module of ['images','full-note']){
    const snapshot=await imagePromptSnapshot(d1,module==='images'?'image-inspire-multi':'image-batch',
      {category:'家居生活 / 杯子',shotPrompt:'靠近杯口观察',diversityBrief:'正面',ratio:'3:4'})
    const context={...blankContext(),module,subject:'家居生活 / 杯子'}
    const {messages}=compileSkills(studio,context,snapshot.messages)
    let submitted:FormData|undefined
    const client=new OpenAIClient('local-no-credential-'+crypto.randomUUID(),async()=>{throw Error('network disabled')})
    t.mock.method(client,'request',async(path:string,body:FormData)=>{
      assert.equal(path,'/images/edits')
      submitted=body
      throw Error('offline multipart captured')
    })
    await assert.rejects(client.image('offline-image',messages.map(m=>m.content).join('\n\n'),[{bytes:original,contentType:'image/png'}],'1086x1448'),/offline multipart captured/)
    assert.ok(submitted)
    assert.equal(submitted.get('n'),'1')
    assert.equal(submitted.getAll('image').length,1)
    assert.equal(submitted.getAll('image[]').length,0)
    assert.match(String(submitted.get('prompt')),/^仅生成一张图片。/)
    const bytes=Buffer.from(await (submitted.get('image') as File).arrayBuffer())
    assert.deepEqual(imageDimensions(bytes,'image/png'),{width:2160,height:2880})
    assert.deepEqual(bytes,original)
  }
})
