import {handleSkills} from './skill-http'
import {adapterRules} from './adapter-rules'
import {reshootRule} from '../../src/shared/natural-reshoot'
import {initialChoice} from '../../src/shared/product-creation'
import {reshootDirection} from './natural-reshoot'
import {photography,policy,captureInstructions,readPhotography,parsePhotography,liveDirection} from './photography'
import type {Env} from '../../src/worker/env'
import {createAuth,requireSession,validateOrigin,assertCurrentSession} from '../auth/http'
import {AuthError} from '../auth/errors'
import {readJson} from '../http/body'
import {json} from '../http/response'
import {keys,string} from '../business/schema'
import {ProviderRepository} from '../providers/repository'
import {containsSecret} from '../providers/redaction'
import {productPresets} from './product-presets'
import {parseStrategy,strategyPrompt,verifyChoice} from './product-strategy'
import {liveProtection} from '../videos/product-motion'
import {parseShots,type ShotSettings} from '../../src/shared/shot-settings'
import {parseChoice,strategyFeature} from '../../src/shared/product-creation'
import {definitions} from './engine'
import {PromptRepository} from './repository'
export async function handlePrompts(request:Request,env:Env,requestId:string):Promise<Response|null>{
 const path=new URL(request.url).pathname,match=/^\/api\/v1\/admin\/prompts(?:\/([^/]+))?(?:\/(versions|publish|rollback|preview))?$/.exec(path),featureList=path==='/api/v1/prompts/features'
 if(/^\/api\/v1\/admin\/prompts\/(?:canvas-)?skills(?:\/|$)/.test(path))return handleSkills(request,env,requestId)
 const productList=path==='/api/v1/prompts/product-catalog'
 if(path==='/api/v1/prompts/product-presets'){
  const auth=createAuth(request,env),session=await requireSession(request,auth,false)
  if(!['GET','PUT'].includes(request.method))throw new AuthError(405,'METHOD_NOT_ALLOWED','不支持该操作')
  if(request.method==='PUT')validateOrigin(request,env)
  const input=request.method==='PUT'?await readJson(request,65536):undefined
  const result=await productPresets(env.DB,session.user.id,session.sessionId,input)
  await assertCurrentSession(auth,session,false)
  return json(requestId,200,result)
 }
 if(!match&&!featureList&&!productList)return null
 const auth=createAuth(request,env),session=await requireSession(request,auth,!featureList&&!productList),method=request.method
 const repo=new PromptRepository(env.DB,{sessionId:session.sessionId,userId:session.user.id})
 if(!['GET','HEAD'].includes(method))validateOrigin(request,env)
 let result:unknown,status=200
 if(productList&&method==='GET'){
  const version=await repo.version(strategyFeature)
  result={catalog:parseStrategy(version.body).catalog,reshoot:policy(await readPhotography(env.DB,(await repo.template(photography)).active_version_id??undefined))}
 }
 else if(featureList&&method==='GET')result={items:Object.entries(definitions).filter(([,d])=>d.output!=='fragment').map(([id,d])=>({id,name:d.name,variables:d.variables,sections:d.sections}))}
 else if(match){
  let feature='';try{feature=decodeURIComponent(match[1]??'')}catch{throw new AuthError(400,'INVALID_PROMPT','功能ID格式不正确')}
  const action=match[2]
  if(!feature&&method==='GET')result=await repo.list()
  else if(feature&&!action&&method==='GET')result={...await repo.detail(feature,new URL(request.url).searchParams.get('selected')??undefined),adapterRules}
  else if(feature&&method==='POST'){
   const input=await readJson(request,786432)
   const provider=new ProviderRepository(env,session.user.id),revision=await provider.revision()
   await provider.assertNoSecret(input)
   repo.writeContext!.credentialVersion=revision
   if(action==='preview'&&feature===photography){
    keys(input,['body','variables','versionId'])
    const body=input.body===undefined?(await repo.version(photography,input.versionId===undefined?undefined:string(input.versionId,200,true))).body:string(input.body,100000,true)
    const photo=parsePhotography(body)
    const v=(input.variables??{}) as Record<string,string>
    const key=v.profile??'服装穿搭',strength=v.strength??'适中',motion=v.motion??'subtle-gentle'
    if(!Object.hasOwn(photo.profiles,key)||!Object.hasOwn(photo.goals,strength)||!Object.hasOwn(photo.profiles.服装穿搭.motion!,motion))throw new AuthError(400,'INVALID_PROMPT','请检查拍摄预览选项')
    const [category,group]=key.split(' · ')
    const item=({箱体:'行李箱',鞋靴:'运动鞋',包袋:'单肩包',手腕与手指:'手链',头部佩戴:'耳环',睫毛:'假睫毛',甲片:'穿戴甲',工具与耗材:'美甲工具'} as Record<string,string>)[group]??''
    const c={...initialChoice(),category,item,strength}
    const subject=[category,item].filter(Boolean).join(' / ')
    const settings={motionType:motion.split('-')[0],motionAmplitude:motion.split('-')[1]} as Parameters<typeof liveDirection>[2]
    const shots=[0,1,2].map(i=>reshootRule({...c,controls:{}},i,category,policy(photo))!)
    result={规划:[photo.shared.reshootCommon,photo.shared.reshootPlanner,reshootDirection(shots[0],c,true,'',false,photo),captureInstructions(photo,true)].filter(Boolean).join('\n'),
     逐图:[photo.shared.reshootFinal,...(photo.capture?[captureInstructions(photo,false)]:[]),...shots.map(s=>reshootDirection(s,c,false,'',false,photo))],
     Live中文:liveDirection(photo,subject,settings,false),Live英文:liveDirection(photo,subject,settings,true)}
   }
   else if(action==='preview'&&feature===strategyFeature){
    keys(input,['body','variables','versionId','section'])
    const draft=await repo.preview(feature,{}, {body:input.body===undefined?undefined:string(input.body,20000,true),versionId:input.versionId===undefined?undefined:string(input.versionId,200,true)})
    const rules=parseStrategy(draft.sections.fragment),ids=['a','b','c']
    let choice,settings:ShotSettings|undefined
    try{
     const {shotSettings,...base}=input.variables as Record<string,unknown>
     choice=parseChoice(base)
     if(shotSettings)settings=parseShots(shotSettings)
    }catch{throw new AuthError(400,'INVALID_PROMPT','请检查商品预览选项')}
    verifyChoice(rules,choice,{noteReferenceIds:ids,imageOptions:{productAssetId:'demo',shotSettings:settings}})
    result={文案:strategyPrompt(rules,choice,ids,'copy'),规划:strategyPrompt(rules,choice,ids,'plan',0,settings,'demo'),逐图:ids.map((_,i)=>strategyPrompt(rules,choice,ids,'image',i,settings,'demo')),Live商品保护:liveProtection(rules,choice)||'沿用通用动态规则'}
   }
   else if(action==='preview'){keys(input,['body','variables','versionId','section','area','subject','overrides','adapter']);result=await repo.preview(feature,input.variables,{adapter:input.adapter===undefined?undefined:string(input.adapter,24,true),overrides:input.overrides,area:input.area===undefined?undefined:string(input.area,20,true),subject:input.subject===undefined?undefined:string(input.subject,80,true),body:input.body===undefined?undefined:string(input.body,feature===photography?100000:20000,true),versionId:input.versionId===undefined?undefined:string(input.versionId,200,true),section:input.section===undefined?undefined:string(input.section,40,true)})}
   else {
    const revision=input.expectedRevision;if(typeof revision!=='number'||!Number.isSafeInteger(revision)||revision<1)throw new AuthError(400,'INVALID_VERSION','请提供有效提示词版本')
    if(action==='versions'){keys(input,['body','changeNote','expectedRevision','overrides']);result=await repo.create(feature,string(input.body,feature===photography?100000:20000,true),string(input.changeNote,1000,true),revision,session.user.id,input.overrides);status=201}
    else if(action==='publish'||action==='rollback'){
     keys(input,['versionId','expectedRevision'])
     const selected=string(input.versionId,200,true)
     if(action==='rollback'&&!(await repo.version(feature,selected)).published_at)throw new AuthError(409,'PROMPT_ROLLBACK_UNAVAILABLE','请选择已发布的历史版本')
     result=await repo.publish(feature,selected,revision,session.user.id,action)
    }
   }
  }
 }
 if(result===undefined)throw new AuthError(404,'NOT_FOUND','接口不存在或尚未开放')
 if(match&&['GET','HEAD'].includes(method))await assertCurrentSession(auth,session,true)
 return json(requestId,status,result)
}
