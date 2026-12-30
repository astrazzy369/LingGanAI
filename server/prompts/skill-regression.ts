import {blankContext, type Skill} from '../../src/shared/skills'
import {imageOutputRule} from './image-output'
import {compileSkills,type Release} from './skills'

// A closed, reproducible input set. No access to customer prompts, assets or provider credentials.
const fixtures=[
 ['images','observe','饰品 / 项链','水滴形蓝色吊坠','按原挂环方向识别'],
 ['full-note','plan','服装穿搭 / 羽绒服','米白短款双排贝壳纽扣','室外自然光'],
 ['images','image','鞋靴箱包 / 运动鞋','深棕鞋带与白色鞋底','保留鞋侧车线'],
 ['full-note','image','食饮生鲜 / 茶饮','青柠与薄荷双层茶饮','杯身文字保持原样'],
 ['images','redo','美甲美睫 / 穿戴甲','奶白底色和银色月牙','只修改桌布'],
 ['copywriting','copy','美妆护肤 / 香水','磨砂瓶身与金色瓶盖','不虚构香调'],
 ['topics','title','家居生活 / 灯具','可调光胡桃木台灯','从阅读场景切入'],
 ['images','check','服装穿搭 / 牛仔裤','浅蓝双缝线直筒牛仔裤','核对裤脚和口袋']
] as const

export async function skillRegression(release:Release,enabled:boolean,draft?:Skill){
 const baseline=draft&&enabled?release:null
 const candidate=draft?{...release,items:[...release.items.filter(item=>item.name!==draft.name),{...draft,id:'draft',version:0}]}:release
 const rows=[]
 for(const [module,stage,subject,fact,request] of fixtures){
  const still=stage==='image'||stage==='redo'
  const context={...blankContext(),module,stage,subject,model:still?'gpt-image':'gemini',scenePolicy:stage==='image'?'smart':''}
  async function evaluate(set:Release|null){
   const {messages,trace}=compileSkills(set,context,[
    {role:'system',content:still?'按商品事实处理参考图。':'按已提供的商品资料完成任务。'},
    {role:'user',content:['类别：'+JSON.stringify(subject),'事实：'+JSON.stringify(fact),'要求：'+JSON.stringify(request),'结构化商品模式："source-product"'].join('\n')}
   ])
   const content=messages.map(m=>m.content).join('\n')
   const warnings:string[]=[]
   if(!content.includes(fact))warnings.push('遗漏商品事实')
   if(!content.includes(request))warnings.push('遗漏用户要求')
   if(still&&(!content.startsWith(imageOutputRule)||content.split(imageOutputRule).length!==2))warnings.push('单图指令异常')
   const lines=content.split('\n').map(l=>l.trim()).filter(l=>l.length>=24)
   if(new Set(lines).size!==lines.length)warnings.push('存在重复长句')
   const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(messages)))
   return {hash:Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join(''),
    length:messages.reduce((n,m)=>n+m.content.length,0),hits:(trace?.hits??[]).map(h=>h.name),warnings}
  }
  const before=await evaluate(baseline),after=await evaluate(candidate)
  rows.push({module,stage,subject,fact,request,before,after,changed:before.hash!==after.hash})
 }
 return {suite:'studio-1',release:release.id,enabled,baseline:baseline?'当前发布版':'不叠加 Skill',candidate:draft?draft.name:'当前发布版',rows}
}
