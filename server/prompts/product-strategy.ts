import {reshootIssue,reshootList,type ReshootList} from '../../src/shared/natural-reshoot'
import {legacyPhoto,type Photography} from './photography'
import {reshootDirection} from './natural-reshoot'
import {shotsError,shotEdit,motionLabel,regions,detailFor,type ShotSettings} from '../../src/shared/shot-settings'
import {AuthError} from '../auth/errors'
import {actionNames,categories,choiceError,isScene,modes,strengths,type ProductChoice,type Strategy} from '../../src/shared/product-creation'

const invalid=(message:string):never=>{throw new AuthError(400,'INVALID_PRODUCT_STRATEGY',message)}
const fields=(obj:any,keys:string[])=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).length===keys.length&&keys.every(k=>Object.hasOwn(obj,k))
const text=(s:unknown,n=240)=>typeof s==='string'&&s.trim()&&s.length<=n
// Historical image jobs pin the old strategy by version id. Adapt a copy on read.
export function upgradeStrategy(s:Strategy):Strategy{
 if(!s?.catalog?.珠宝首饰||!s.catalog.美食烘焙||!s.protection)return s
 const catalog:Strategy['catalog']={},protection:Strategy['protection']={}
 const merged:Record<string,string[]>={饰品:['珠宝首饰','时尚配饰'],食饮生鲜:['美食烘焙','食品饮品'],数码潮玩:['数码电子'],通用商品:['通用商品','非商品类创作'],宠物用品:['通用商品']}
 for(const [order,name] of Object.keys(categories).entries()){
  const keys=merged[name]??[name],configs=keys.map(k=>s.catalog[k]).filter(Boolean)
  if(!configs.length)continue
  catalog[name]={...configs[0],order,actions:[...new Set(configs.flatMap(c=>c.actions))],
   keywords:name==='宠物用品'?'宠物,猫粮,狗粮':name==='通用商品'?'':configs.map(c=>c.keywords).join(',').slice(0,120)}
  const rule=keys.map(k=>s.protection[k]).filter(Boolean).join('。')
  if(rule)protection[name]=(name==='通用商品'?s.protection.通用商品:rule)?.slice(0,240)
 }
 for(const item of Object.values(categories).flat())if(s.protection[item])protection[item]=s.protection[item]
 if(s.protection.非商品类创作)protection.场景创作=s.protection.非商品类创作
 return {...s,catalog,protection}
}
export function parseStrategy(body:string):Strategy{
 let s:Strategy
 try{s=upgradeStrategy(JSON.parse(body))}catch{return invalid('商品创作策略格式无效')}
 const names=Object.keys(categories)
 if(!fields(s,['common','catalog','protection','modes','actions','strengths'])||!text(s.common,500)||
    !fields(s.catalog,names)||!fields(s.modes,Object.keys(modes))||!fields(s.strengths,strengths)||
    !fields(s.actions,actionNames)||!s.protection||typeof s.protection!=='object'||Array.isArray(s.protection))return invalid('商品策略缺少必要的分类或规则')
 const items=Object.values(categories).flat()
 for(const k of Object.keys(s.protection))if(!names.includes(k)&&!items.includes(k))return invalid('未知保护类目')
 // Resolve empty category fields at read time so they keep tracking the general rule.
 for(const [key,value] of Object.entries(s.protection)){
  if(typeof value==='string'&&!value.trim())delete s.protection[key]
 }
 if(!text(s.protection['通用商品']))return invalid('请填写通用商品的外观保护要求')
 for(const name of names)s.protection[name]??=s.protection['通用商品']
 for(const rules of [s.actions,s.strengths,s.modes,s.protection])if(Object.values(rules).some(v=>!text(v)))return invalid('每条保护、动作和幅度规则应填写 1–240 字')
 for(const name of names){
  const c=s.catalog[name]
  if(!text(s.protection[name])||!fields(c,['enabled','order','keywords','actions'])||typeof c.enabled!=='boolean'||
     !Number.isInteger(c.order)||c.order<0||c.order>999||typeof c.keywords!=='string'||c.keywords.length>120||
     !Array.isArray(c.actions)||!c.actions.includes('自然重拍')||c.actions.some(a=>!actionNames.includes(a))||new Set(c.actions).size!==c.actions.length)
    return invalid('请检查'+name+'的排序、关键词、动作及保护规则')
 }
 if(!s.catalog.通用商品.enabled)return invalid('请保留通用商品作为默认类目')
 return s
}

export function verifyChoice(s:Strategy,c:ProductChoice,data:Record<string,any>){
 const error=choiceError(c,data.noteReferenceIds??[],data.imageOptions?.productAssetId,data.imageMode==='scene-renew',s.catalog)
 if(error)invalid(error)
 const conflict=shotsError(data.imageOptions?.shotSettings,c,data.noteReferenceIds??[],data.imageOptions?.productAssetId,data.imageMode==='scene-renew',s.catalog)
 if(conflict)invalid(conflict)
 const blocked=reshootIssue(reshootList(data,c))
 if(blocked)invalid(blocked)
}
export function strategyPrompt(s:Strategy,c:ProductChoice,ids:string[],stage:'copy'|'plan'|'image',index=0,settings?:ShotSettings,own='',plans:ReshootList=[],planned=false,photo:Photography=legacyPhoto,visual=false,independent=false,skillPose=false){
 const standard=ids.indexOf(c.standardId),scene=isScene(c)
 const category=[c.category,c.category==='其他商品'?'':c.item].filter(Boolean).join(' / ')
 if(stage==='copy'){
  const subject=scene?'围绕场景写作，无需推荐商品。':c.mode==='own'?'使用已确认的自有商品资料。':
   c.mode==='each'&&ids.length>1?'依据原文辨认是否有多个款式，逐款说明，不按照片张数推算款数。':'描述这件商品有依据的特点。'
  return ['选题为'+category+'，从原笔记获取话题。',subject,'不在正文讨论拍摄步骤。缺乏依据时省去材质、尺寸、价格和效果方面的断言。'].join('\n')
 }
 function source(){
  if(scene)return '以场景为主题，延续原有主体。'
  if(c.mode==='each')return '本张主图决定本张的货品款式。各图单独处理。'
  if(c.mode==='own')return '按第一张的拍摄场景，展示第二张的自有商品。'
  const selection='standard-product 取第'+(standard+1)+'张所选照片的商品作为全组样本，场地可各不相同。'
  if(stage==='plan'&&!independent)return selection
  return selection+(standard===index?'本张主图即样本。':'第一张用于参考场地，第二张用于核对货品。')
 }
 const batchPlan=stage==='plan'&&!independent
 const active=batchPlan?plans.some(Boolean):!!plans[index]
 function instruction(i:number){
  const edit=shotEdit(c,settings,ids[i]),retake=plans[i]
  const detail=detailFor(settings,c,ids[i],own)
  const locks=regions.filter(k=>edit.controls[k]==='锁定')
  const changes=regions.filter(k=>edit.controls[k]==='调整')
  const direction=retake?reshootDirection(retake,c,stage==='plan',ids[0],planned,photo,skillPose):
   [s.actions[edit.action],edit.strength,s.strengths[edit.strength]].join(' · ')
  return [
   (stage==='plan'?'图 '+(i+1)+' · ':'')+motionLabel(c,edit,i),direction,
   active&&!retake?'仅处理所选动作，其他部分沿用原图。':'',
   locks.length?'保留不动的部分为'+locks.join('、')+'。':'',
   changes.length?'可改动的部分包括'+changes.join('、')+'。':'',
   detail?.segmented?'末图透明区之外是保护对象，保留其边界、色纹、组件和数量。仅在许可范围内调整周围，保持遮挡合理，不把遮罩或拼图画进成片。':
   detail?'末图供查验局部特征，不能作为拼图或放大构图。'+(retake?'按本次重拍取景。':'构图参照完整主图。'):''
  ].filter(Boolean).join(' ')
 }
 const guide=stage==='image'?'':batchPlan?'shots 依选图次序返回 '+ids.length+' 项。'+(visual?'逐图根据画面设计。':'没有像素依据时不描述外观。'):'本次只为附上的高清主图及选定辅助素材返回一项 shots。'
 return [
  category,source(),active?photo.shared.reshootCommon:s.common,
  active?(stage==='plan'?photo.shared.reshootPlanner:photo.shared.reshootFinal):'',
  scene?'':active&&c.mode==='standard'?'用样本核对外观，在当前场景上按所选条件重拍。':s.modes[c.mode],
  s.protection[c.category],c.category!=='其他商品'&&c.item?s.protection[c.item]:'',
  '先确保商品正确，再遵循锁定区域与本次动作。通用拍摄建议仅适用于其余部分。',guide,
  batchPlan?ids.map((_,i)=>instruction(i)).join('\n'):instruction(index)
 ].filter(Boolean).join('\n')
}
