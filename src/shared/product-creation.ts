export const strategyFeature='fragment:product-strategy'
// 唯一的商品分类表。二级名称也用作商品保护策略键，必须全局唯一。
export const categories:Record<string,string[]>={
 通用商品:['日用百货','办公文具','礼品礼盒','户外装备','运动器材','汽车用品','场景创作'],
 饰品:['项链','吊坠','戒指','耳环','耳钉','手链','手镯','胸针','手表','眼镜','发饰','帽子','丝巾','腰带','首饰套装'],
 服装穿搭:['羽绒服','棉服','大衣','风衣','西装','夹克','卫衣','针织衫','衬衫','T恤','背心','连衣裙','半身裙','牛仔裤','休闲裤','运动服','内衣','家居服','套装'],
 鞋靴箱包:['运动鞋','休闲鞋','高跟鞋','平底鞋','凉鞋','拖鞋','短靴','长靴','手提包','单肩包','斜挎包','背包','钱包','行李箱'],
 美妆护肤:['洁面','爽肤水','精华液','面霜','眼霜','面膜','防晒','粉底','气垫','口红','眼影','腮红','香水','洗护用品','美容工具'],
 美甲美睫:['穿戴甲','甲片','甲油胶','美甲贴纸','美甲工具','睫毛','假睫毛','睫毛胶','美睫工具'],
 食饮生鲜:['贝果','蛋糕','面包','饼干','甜点','巧克力','零食','包装食品','咖啡','茶饮','果汁','乳制品','水果','蔬菜','牛排','肉禽蛋品','水产海鲜','熟食','粮油调味','速冻食品'],
 家居生活:['家具','灯具','床品','家纺','餐具','杯子','厨具','收纳用品','家居摆件','清洁用品','家用电器','香薰'],
 数码潮玩:['手机','手机壳','平板电脑','笔记本电脑','耳机','音箱','相机','键盘','鼠标','智能穿戴','充电配件','游戏机','手办','盲盒','模型摆件'],
 母婴玩具:['童装','童鞋','婴儿车','安全座椅','奶瓶','辅食餐具','纸尿裤','婴童洗护','积木','拼图','玩偶','益智玩具','绘本'],
 宠物用品:['猫粮','狗粮','宠物零食','宠物餐具','宠物玩具','宠物服饰','项圈','牵引绳','宠物窝','猫砂','猫爬架','宠物洗护','宠物外出包']
}
export const legacyCategories:Record<string,string>={
 珠宝首饰:'饰品',时尚配饰:'饰品',配饰好物:'饰品',饰品配件:'饰品',穿搭服饰:'服装穿搭',服饰:'服装穿搭',
 美妆个护:'美妆护肤',美食烘焙:'食饮生鲜',食品饮品:'食饮生鲜',数码电子:'数码潮玩',其他商品:'通用商品',非商品类创作:'通用商品'
}
export function canonicalSubject(category:string,item=''){
 if(Object.hasOwn(legacyCategories,category)){
  if(category==='非商品类创作')item='场景创作'
  if(category==='其他商品'&&!categories.通用商品.includes(item))item=''
  category=legacyCategories[category]
 }
 return {category,item}
}
export const itemSubjects=Object.entries(categories).flatMap(([category,items])=>items.map(item=>({category,item}))).sort((a,b)=>b.item.length-a.item.length)

export const actionNames:string[]=["自然重拍","手部动作","佩戴展示","更换穿搭","珠宝特写","光影变化","更换背景","商品特写","自然站立","插兜","整理衣领","拉拉链","转身","上脚","肩背","手提","手持展示","滴管展示","摆盘","切面","掰开","端杯","桌面","空间布置","平铺","姿态调整"]
export const hands=['自动分配','保留原动作','轻托吊坠','轻拉链条','指尖触碰','手扶锁骨','撩发','手持展示','自然垂手','双手展示']
export const strengths=['轻微','适中','较大']
export const modes={each:'每张保留各自原图商品',standard:'全部使用同一款商品',own:'替换为我的商品'}
export type Mode=keyof typeof modes
export interface ProductChoice {
 category:string; item:string; mode:Mode; standardId:string
 action:string; hand:string; strength:string
}
export interface CategoryConfig {enabled:boolean; order:number; keywords:string; actions:string[]}
export type Catalog=Record<string,CategoryConfig>
export interface Strategy {
 catalog:Catalog; protection:Record<string,string>; actions:Record<string,string>
 modes:Record<Mode,string>; strengths:Record<string,string>; common:string
}
export function initialChoice(own=false):ProductChoice{
 return {category:'通用商品',item:'',mode:own?'own':'each',standardId:'',action:'自然重拍',hand:'自动分配',strength:'轻微'}
}
export const categoryLabel=(c:ProductChoice)=>[c.category,c.item].filter(Boolean).join(' / ')
export const isScene=(c:Pick<ProductChoice,'category'|'item'>)=>c.category==='非商品类创作'||c.category==='通用商品'&&c.item==='场景创作'
export const sceneActions=['自然重拍','光影变化','更换背景','空间布置']
export function parseChoice(value:unknown):ProductChoice{
 let c=value as ProductChoice
 if(typeof c?.category==='string'&&typeof c.item==='string')c={...c,...canonicalSubject(c.category,c.item)}
 const bad=():never=>{throw Error('请重新选择商品类目、保留方式和动作')}
 const keys=Object.keys(initialChoice())
 if(!c||typeof c!=='object'||Array.isArray(c)||Object.keys(c).length!==keys.length||
    keys.some(k=>typeof (c as any)[k]!=='string')||!Object.hasOwn(categories,c.category)||
    !Object.hasOwn(modes,c.mode)||!hands.includes(c.hand)||!strengths.includes(c.strength)||
    !/^[A-Za-z0-9_-]{0,100}$/.test(c.standardId)||c.standardId&&c.mode!=='standard'||
    !/^[\u4e00-\u9fff]{2,12}$/.test(c.action)||c.item.length>30||
    (c.item&&!categories[c.category].includes(c.item))||
    isScene(c)&&c.mode!=='each'||c.action!=='手部动作'&&c.hand!=='自动分配')return bad()
 return {...c,item:c.item}
}
export function availableHands(c:ProductChoice){
 return hands.filter(h=>!['轻托吊坠','轻拉链条','手扶锁骨'].includes(h)||canonicalSubject(c.category).category==='饰品'&&['','项链','吊坠'].includes(c.item))
}
export function distributedHand(c:ProductChoice,index:number){
 if(c.hand!=='自动分配')return c.hand
 const list=availableHands(c).slice(2)
 return list[index%list.length]
}
export function choiceError(c:ProductChoice,ids:string[],productId:string|undefined,scene:boolean,catalog?:Catalog){
 if(scene&&(c.mode!=='each'||!sceneActions.includes(c.action)))return '原景出新仅保留原商品并调整场景或光影，请更换创作模式或商品设置'
 if(c.mode==='standard'&&!ids.includes(c.standardId))return '请从已勾选的图片中指定一张标准商品图'
 if(c.mode==='own'&&!productId)return '请关联含可用图片的产品档案或选择商品实拍图'
 if(!availableHands(c).includes(c.hand))return '请重新选择适合当前商品的手部动作'
 if(catalog&&(!catalog[c.category]?.enabled||!catalog[c.category].actions.includes(c.action)))return '类目或动作已停用，请重新选择'
 return ''
}
