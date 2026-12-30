export type Variant={name:string;sku:string;spec:string;price:string;assetIds:string[]}
export type Brand={id:string;name:string;version:number;details:{audience:string;tone:string;style:string;avoid:string;facts:string}}
export type Brief={day:string;title:string;outline:string;shots:string[]}
export type Period=1|7|30
export type Entry=Brief&{id:string;version:number;taskId:string|null;batchId:string|null;state:string|null;workId:string|null;cover:string|null;confirmed:number;copyCap:number;imageCap:number;paid:number;held:number;remaining:number}
export type PlanView={id:string;product:string;productVersion:number;period:Period;budget:number;snapshot:{assetIds:string[];facts:string;audience:string;goal:string;brand?:Brand;category:string};entries:Entry[]}
export type PlanQuote={copy:number;image:number;copyList:number;imageList:number;text:string;picture:string;key:string}
export function planScope(period:number){return period===30?'monthlyPlan':period===7?'weeklyPlan':'planCreate'}
export function dateAt(day:string,n:number){return new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10)}
// A short series has its own story, not the first three posts of the daily series.
const shortWeek=[["第一眼印象","从最显眼的一处设计说起","平视拍下完整外观","第一处看点","放进使用场地"],
  ["细看设计","选一个细节说明使用方式","斜侧方看轮廓","连接处近照","退远一点看比例"],
  ["适合谁","把一个真实需求和已有信息对应起来","让使用环境和商品同时入镜","需求相关细节","使用视角"]]
const dailyWeek=[["日常使用","从一次具体的使用场合切入","拍下商品所在的日常空间","操作位置","使用后的状态"],
  ["细节展示","讲清表面能看到的质感","近拍一处纹理","边缘的衔接","整体轮廓"],
  ["场景搭配","根据现有色彩提出一种搭配","略微俯视主体和周围环境","侧面线条","换个距离看搭配"],
  ["选购问答","用已知信息回答一个问题","完整正视图","与问题有关的部位","侧面比例"],
  ["实用技巧","分享一条能由资料验证的用法","以使用者的视角拍摄","重点步骤","完成时的画面"],
  ["款式解读","从一处设计说明本款的辨识点","从侧面看外轮廓","识别细节","从另一侧看整体"],
  ["一周回顾","回顾本周的场合，说明选择的理由","从远处交代周围空间","一处代表性细节","回到日常环境"]]
const planIdeas=(period:Period,count:number)=>period===7&&count===3?shortWeek:dailyWeek
export function presetShots(period:Period,count:number,index:number){
 const ideas=planIdeas(period,count)
 return ideas[index%ideas.length].slice(2)
}
export function makeOutline(product:string,first:string,period:Period,count:number,focus:string){
 const ideas=planIdeas(period,count)
 return Array.from({length:count},(_,n)=>{
  const [topic,how,...shots]=ideas[n%ideas.length],week=['初次了解','日常搭配','深度体验','购买决策','复盘'][Math.floor(n/7)]
  const suffix=' · '+topic+(period===30?' · '+week:'')
  return {day:dateAt(first,count===1?0:Math.round(n*(period-1)/(count-1))),title:Array.from(product).slice(0,96-Array.from(suffix).length).join('')+suffix,
   outline:[period===30?week:'',how,focus].filter(Boolean).join('。'),shots}
 })
}
// Only enrich unedited weekly clothing briefs. Never add a model to a product-only reference.
const fashionWeeks:Record<number,readonly (readonly [string,string])[]>={"3":[["整体配色","从正面拍下这套衣服的颜色关系"],
  ["衣边形状","靠近能看清的收边处"],
  ["版型与长短","侧面展示衣摆落点"]],"7":[["全身穿搭","人在路边刚停步时取全景"],
  ["相邻面料","贴近材质接缝处取景"],
  ["呼应的颜色","半身构图带上原有配饰"],
  ["整体松量","双手放松展示正面廓形"],
  ["开合结构","保持当前扣合状态拍细节"],
  ["走线细节","从斜侧面看现有线条"],
  ["使用场合","在能看清环境的位置拍全身"]]}
export function fashionBrief(category:string,period:Period,count:number,index:number,entry:Brief,audience='',goal=''){
 if(period!==7||!['服装穿搭','服装','服饰','穿搭'].includes(category)||!fashionWeeks[count]?.[index])return
 const [topic,outline,...shots]=planIdeas(period,count)[index]
 const standard=[goal,[audience,goal].filter(Boolean).join(' · ')].some(focus=>entry.outline===[outline,focus].filter(Boolean).join('。'))
 if(!entry.title.endsWith(' · '+topic)||!standard||entry.shots.some((shot,i)=>shot!==shots[i]))return
 const [copy,photo]=fashionWeeks[count][index]
 const theme='图文主题（需要素材依据） · '+copy
 return {copy:theme,photo:theme+'。以下仅为参考，以用户选择为准。原图无人则只换视点和场地，穿着照才可调整姿势。'+photo}
}
export function priorTopics(entries:{id:string;batchId:string|null;title:string;priorTitle?:string}[],id:string){
 return entries.filter(e=>e.id!==id&&e.batchId).slice(-6).map(e=>Array.from(e.priorTitle||e.title).slice(-48).join(''))
}
export const emptyBrand=():Brand=>({id:'',name:'',version:0,details:{audience:'',tone:'',style:'',avoid:'',facts:''}})
export function productSummary(name:string,data:Record<string,unknown>,variant?:Variant,brand?:Brand){
 const f=brand?.details
 return [['商品',name],['分类',data.category],['款号',variant?.sku],['款式',variant?.name],['规格',variant?.spec||data.spec],
 ['标价（元）',variant?.price||data.price],['材质',data.material],['卖点',data.sellingPoints],['场景',data.scenes],
 ['品牌',brand?.name],['受众',f?.audience],['品牌语气',f?.tone],['视觉风格',f?.style],['固定事实',f?.facts],['禁止出现',f?.avoid]]
 .filter(([,v])=>v).map(([k,v])=>k+' · '+v).join('\n')
}
