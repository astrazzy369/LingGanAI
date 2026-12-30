import {validScene,movements,type Scene} from './live-scene'
import {scopeKeys} from './prompt-scopes'
import {adapterNames} from './prompt-adapters'
import {actionNames} from './product-creation'

export const modules:Record<string,string>={images:'图片生成','full-note':'整篇生成',copywriting:'文案生成',topics:'热门标题',live:'Live 图创作',commerce:'AI 创作画布'}
export const stages:Record<string,string>={observe:'主视觉识别',plan:'拍摄规划',image:'图片编辑与生成',redo:'单张重做',copy:'文案',title:'标题裂变',vision:'图片理解',locate:'商品定位',check:'一致性检查',video:'视频'}
export const groups=['基础','类目','动作','商品模式','模型','文案','质量检查','功能','展示方式','Live 场景','重拍流程']
export const products:Record<string,string>={each:'逐图保留',standard:'统一标准款',own:'替换自家商品'}
export const actions=[...actionNames,'subtle','camera','product']
import {sceneScopes} from './photo-scenes'
export function sceneMatches(s:Skill,ctx:SkillContext){
 return !s.scenePolicy||s.scenePolicy===ctx.scenePolicy
}
export const blankSkill=()=>({scenePolicy:'',h3Body:'',h3Zh:'',h3Subject:'',livePhase:'',inferDisplay:'',cues:'',intensity:'',allow:'',display:'',elements:[] as string[],movement:'',name:'',title:'',description:'',body:'',modules:['images'],stages:['image'],subject:'',group:'基础',model:'',adapter:'',action:'',product:'',priority:50,exclusive:'',enabled:true})
export type Skill=ReturnType<typeof blankSkill>
export type SkillRow=Skill&{id:string;version:number}
export interface SkillContext extends Partial<Scene>{shotOrder?:string;retakeTargets?:string;scenePolicy?:string;camera?:string;framing?:string;poseLocked?:string;handLocked?:string;strength?:string;module:string;stage:string;subject:string;model:string;action:string;product:string}
export type SkillPart={review?:string;name:string;section:string;layer:string;text:string}
export type SkillTrace={planLead?:string;planSource?:{index:number;content:string};review?:string;singleImage?:boolean;parts?:SkillPart[];context:SkillContext;release:string;hits:{id:string;name:string;version:number;title:string}[];skipped:string[];removed:string[];before:number;after:number}
export const blankContext=():SkillContext=>({module:'images',stage:'image',model:'gpt-image',subject:'通用商品',action:'自然重拍',product:'each'})
function fail(msg:string):never{throw new Error(msg)}
const validName=(s:string)=>/^[a-z][a-z0-9-]{0,62}$/.test(s)&&!['constructor','prototype'].includes(s)
export function validateSkill(input:unknown):Skill{
 if(!input||typeof input!=='object'||Array.isArray(input))fail('技能格式错误')
 const base=blankSkill()
 for(const [k,v] of Object.entries(input)){
  if(!Object.hasOwn(base,k))fail('未知字段 '+k)
  if(typeof v!==typeof base[k as keyof Skill]||v===null)fail('字段类型错误 '+k)
  if(typeof v==='string'&&!['body','h3Body','h3Zh'].includes(k)&&(/[\r\n\0]/.test(v)||v.length>200))fail('元数据长度或格式错误 '+k)
 }
 const s={...base,...input}
 if(!validName(s.name)||s.exclusive&&!validName(s.exclusive))fail('技能标识和互斥组需用小写英文开头，可含数字和短横线')
 if(!s.title.trim()||s.title.length>64||!s.body.trim()||s.body.length>8000||s.body.includes('\0'))fail('请填写标题（最多 64 字）和正文（最多 8000 字）')
 for(const [values,options] of [[s.modules,modules],[s.stages,stages]] as const)
  if(!Array.isArray(values)||!values.length||new Set(values).size!==values.length||values.some(k=>typeof k!=='string'||!Object.hasOwn(options,k)))fail('请选择有效的模块和执行阶段')
 if(s.scenePolicy&&(!Object.hasOwn(sceneScopes,s.scenePolicy)||s.modules.some(m=>!['images','full-note'].includes(m))||s.stages.some(k=>!['image','plan','observe'].includes(k))))fail('生成方式限定图片与整篇的识别、规划和出图阶段')
 if(!groups.includes(s.group)||s.subject&&!scopeKeys.includes(s.subject)||s.adapter&&!Object.hasOwn(adapterNames,s.adapter)||s.action&&!actions.includes(s.action)||s.product&&!Object.hasOwn(products,s.product))fail('分组、类目、动作、保留方式或模型系列无效')
 const photo=s.modules.every(m=>['images','full-note'].includes(m))&&s.stages.every(k=>['image','plan','redo'].includes(k))&&!s.allow&&!s.movement
 if((s.allow&&(!Object.hasOwn(movements,s.allow)||s.allow==='camera'||s.movement))||!validScene(s)||(!photo&&(s.allow||s.display||s.movement||s.elements.length)&&(s.modules.length!==1||s.modules[0]!=='live'||s.stages.length!==1||s.stages[0]!=='video')))fail('展示条件限图片或 Live 视频，允许动作仅限 Live 视频，请检查展示方式、元素和动作')
 if(!Number.isInteger(s.priority)||s.priority<0||s.priority>100)fail('优先级必须为 0 至 100 的整数')
 if(s.model&&(!/^[\w./:+\u4e00-\u9fff-]{1,160}$/.test(s.model)||s.adapter))fail('请只填实际模型 ID 或只选模型系列')
 return s
}
export function markdown(value:Skill){
 const s=validateSkill(value)
 return ['---',...Object.entries(s).filter(([k])=>k!=='body').map(([k,v])=>k+': '+JSON.stringify(v)),'---',s.body].join('\n')
}
// A deliberately small data grammar. No YAML tags, scripts, remote references or file loading.
export function parseSkill(source:string):Skill{
 if(source.length>32768)fail('仅支持 32K 字符以内的单个 Markdown 文件')
 const match=/^---\n([\s\S]*?)\n---\n([\s\S]+)$/.exec(source.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n'))
 if(!match)fail('请用 --- 分隔文件头与正文')
 const data:Record<string,unknown>=Object.create(null)
 let list=''
 const scalar=(s:string):string=>{
  if(s.startsWith('"')){const v=JSON.parse(s);return typeof v==='string'?v:fail('文件头只支持文本')}
  return s.replace(/^'(.*)'$/,'$1')
 }
 for(const line of match[1].split('\n')){
  if(!line.trim()||line.trim().startsWith('#'))continue
  const item=/^\s*-\s+(.+)$/.exec(line)
  if(list&&item){(data[list] as string[]).push(scalar(item[1].trim()));continue}
  const row=/^([A-Za-z][\w-]*):\s*(.*?)\s*$/.exec(line)
  if(!row)fail('不支持嵌套文件头或执行指令')
  const [,key,v]=row
  if(key in data||key==='body')fail('重复字段 '+key)
  list=''
  if(['modules','stages','elements'].includes(key)){
   if(!v){list=key;data[key]=[]}
   else if(v==='[]')data[key]=[]
   else if(v.startsWith('[')&&v.endsWith(']'))data[key]=v.slice(1,-1).split(',').map(x=>scalar(x.trim()))
   else data[key]=[scalar(v)]
  }else if(key==='priority'||key==='enabled')data[key]=JSON.parse(v)
  else data[key]=scalar(v)
 }
 if(data.category&&data.subject||data.stage&&data.stages||data.subcategory&&!data.category)fail('类目或阶段声明冲突')
 if(data.category)data.subject=[data.category,data.subcategory].filter(Boolean).join(' / ')
 if(data.stage)data.stages=[data.stage==='generation'?'image':data.stage]
 for(const k of ['category','subcategory','stage','version'])delete data[k]
 for(const [key,map] of [['modules',modules],['stages',stages]] as const){
  if(data[key])data[key]=(data[key] as string[]).map(x=>Object.keys(map).find(k=>map[k]===x)??x)
 }
 return validateSkill({...data,title:data.title||data.name,body:match[2]})
}
