import {hasMembership,type MembershipTier} from './membership'

export const moduleLabels = {
 images:'图片生成',copywriting:'文案生成',fullNote:'整篇生成',titles:'热门标题与裂变',
 live:'Live 图创作',canvas:'无限画布',canvasImage:'画布图片生成',canvasText:'画布文字生成',canvasVideo:'画布视频生成',
 galleryBrowse:'探索画廊 · 浏览',galleryUnlock:'探索画廊 · 解锁',galleryUse:'探索画廊 · 使用',
 skillsBrowse:'技能市场 · 浏览',skillsUnlock:'技能市场 · 解锁',skillsUse:'技能市场 · 使用',
 imageEdit:'图片局部编辑',liveAdvanced:'Live 图高级生成',autoWash:'自动洗图',notes:'灵感模板与导入记录',
 parse:'标准解析',hd:'高清解析',wash:'批量洗图',provenance:'图片来源检测',
 brandBook:'品牌资料库',multiBrand:'多品牌管理',productVariants:'商品款式与参考图',planCreate:'单篇内容计划',weeklyPlan:'一周内容计划',monthlyPlan:'30 天内容计划',
 workEdit:'作品选片与文字编辑',workCalendar:'作品发布日历',workQuality:'作品质量分析',
 radar:'选品雷达',works:'我的作品',products:'产品档案',activities:'活动汇总'
} as const
export type MemberModule = keyof typeof moduleLabels
export type AccessLevel = MembershipTier | 'closed'
export type ModulePolicy = Record<MemberModule, AccessLevel>
export const modules = Object.keys(moduleLabels) as MemberModule[]
export const defaultPolicy: ModulePolicy = Object.fromEntries(modules.map(k=>[k,'basic'])) as ModulePolicy
export function isModulePolicy(value:unknown):value is ModulePolicy {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== modules.length) return false
  return modules.every(key => ['basic','plus','standard','premium','closed'].includes((value as ModulePolicy)[key]))
}
// Permissions are cumulative. An unlock cannot sell access that the same tier cannot use.
export const dependencies:Partial<Record<MemberModule,MemberModule[]>>={
 brandBook:['products'],multiBrand:['products','brandBook'],productVariants:['products'],
 planCreate:['products','fullNote'],weeklyPlan:['products','fullNote','planCreate'],monthlyPlan:['products','fullNote','planCreate','weeklyPlan'],
 workEdit:['works'],workCalendar:['works'],workQuality:['works'],
 canvasImage:['canvas'],canvasText:['canvas'],canvasVideo:['canvas','live'],liveAdvanced:['live'],
 galleryUse:['canvas','galleryBrowse'],galleryUnlock:['canvas','galleryBrowse','galleryUse'],
 skillsUse:['canvas','skillsBrowse'],skillsUnlock:['canvas','skillsBrowse','skillsUse']
}
export function moduleAllowed(tier:MembershipTier,policy:ModulePolicy,key:MemberModule){
 return [key,...dependencies[key]??[]].every(k=>policy[k]!=='closed'&&hasMembership(tier,policy[k] as MembershipTier))
}
export function allowedModules(user:{role:string;membershipTier?:MembershipTier;membershipExpiresAt?:number|null},policy:ModulePolicy,now:number) {
  if (user.role === 'admin') return modules
  if (user.membershipExpiresAt != null && user.membershipExpiresAt <= now) return []
  return modules.filter(key => moduleAllowed(user.membershipTier??'basic',policy,key))
}
export function pageModule(path:string):MemberModule|undefined {
  const route = path.split(/[?#]/)[0].toLowerCase().replace(/\/$/,'')
  if (/^\/app\/tools\/xhs-selection(?:\/|$)/.test(route)) return 'radar'
  if(route==='/app/tools/photo-wash')return 'wash'
  if(route==='/app/commerce/gallery')return 'galleryBrowse'
  if(route==='/app/commerce/skills')return 'skillsBrowse'
  if(route==='/app/assets')return 'notes'
  if(route==='/app/workspace')return undefined // each task is gated by its kind
  return /^\/app\/(images|copywriting|full-note|topics|live|commerce|works|products|activities)$/.test(route)?taskModule(route.slice(5)):undefined
}
export function taskModule(kind:string,hd=false):MemberModule{
 switch(kind){
  case 'live':case 'wash':case 'copywriting':case 'products':case 'activities':case 'works':return kind
  case 'full-note':return 'fullNote'
  case 'topics':case 'variants':return 'titles'
  case 'commerce':return 'canvas'
  case 'capture':return hd?'hd':'parse'
  default:return 'images'
 }
}
const resources:Record<string,MemberModule> = {
 'xhs-selection':'radar','photo-wash':'wash','image-provenance':'provenance',
 'video-jobs':'live','media-jobs':'live','motion-jobs':'live',
 'notes':'parse','hot-titles':'titles','inspiration-templates':'notes','inspiration-posts':'notes','image-batches':'images',
 'image-creations':'images','image-analyses':'images','copywriting':'copywriting','full-notes':'fullNote',
 'reference-plans':'images','prompt-optimizations':'images','topic-recommendations':'titles',
 'full-note-edits':'fullNote','image-work-edits':'imageEdit','copywriting-work-edits':'copywriting',
 products:'products',activities:'activities',topics:'titles',works:'works',commerce:'canvas'
}
export function apiModule(path:string):MemberModule|undefined {
  if(path==='/api/v1/commerce/api/hub')return undefined // shared by community flows and the skill market
  if(path==='/api/v1/notes/hd')return 'hd'
  if (/^\/api\/v1\/providers\/openai\/(text|probes)$/.test(path)) return 'copywriting'
  const match = /^\/api\/v1\/([^/]+)/.exec(path)
  return match && Object.hasOwn(resources,match[1]!) ? resources[match[1]!] : undefined
}
