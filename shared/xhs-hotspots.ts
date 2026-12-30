export type HotspotSort = 'updateTime' | 'hotView'
export interface HotspotQuery { keyword: string; sort: HotspotSort; page: number }
export interface Hotspot {
  hotId: string
  hotName: string
  hotView: number | null
  createTime: string
  updateTime: string
}
export interface HotspotPage { list: Hotspot[]; pages: number; total: number }
export interface StoredHotspotQuery extends HotspotQuery { subject:string; snapshot?:string }
export interface StoredHotspotPage extends HotspotPage {
  list:(Hotspot & {subject:string})[]
  snapshot:string|null
  syncState:'pending'|'ready'|'fetching'|'complete'|'failed'
}
export type HotspotWorkSort = 'likeNum' | 'publishTime'
export interface HotspotWorkQuery { hotId:string; sort:HotspotWorkSort; page:number }
export interface HotspotWork {
  opusId:string; title:string; description:string; nickname:string; publishTime:string
  type:string; cover:string|null; url:string|null; likeNum:number|null; commentNum:number|null
}
export interface HotspotWorkPage { cached?:boolean; list:HotspotWork[]; pages:number; total:number }

// Only the hotspot name is available before a user asks for its works.
const subjects:ReadonlyArray<[string,RegExp]>=[
  ['美食饮品',/美食|食谱|菜谱|吃法|下饭|好吃|餐厅|餐桌|烘焙|面包|贝果|吐司|饼干|咖啡|奶茶|饮品|果茶|早餐|午餐|晚餐|宵夜|夜宵|做饭|家常菜|必吃|火锅|蛋糕|甜品|小吃|卤味|电饭煲|烤箱|空气炸锅|红烧|清蒸|蒜蓉|凉拌|糖醋|烧烤|烤肉|烤鱼|烤虾|烤鳗|烧鹅|炖菜|焖饭|抓饭|炒饭|盒饭|饭团|饺子|馄饨|包子|拉面|冷面|豆腐|鸡蛋|牛肉|羊肉|排骨|五花肉|咖喱|辣白菜|疙瘩汤/],
  ['穿搭美妆',/穿搭|服饰|时装|美妆|彩妆|护肤|口红|发型|妆容|大衣/],
  ['萌宠动物',/宠物|猫咪|小猫|小狗|狗狗|猫狗|熊猫|萌宠|毛孩子|动物/],
  ['摄影创作',/摄影|拍照|拍人|人像|镜头|构图|出片|画画|插画|原图|美学|拍遍/],
  ['旅行户外',/旅行|旅游|露营|徒步|自驾|风景|滑雪|登山|骑行/],
  ['家居生活',/家居|收纳|装修|租房|家具|家务|卧室|改造|生活指南|生活.*技巧/],
  ['文娱运动',/电影|综艺|追剧|演唱会|音乐|舞台|舞蹈|运动|健身|比赛|篮球|足球/],
  ['数码科技',/数码|手机|电脑|相机|科技|人工智能|机器人|华为|鸿蒙/],
  ['游戏动漫',/游戏|电竞|通关|手游|玩家|动漫|漫画|三角洲行动/],
  ['手工创意',/手工|折纸|纸艺|纸折|钩织|编织|黏土|粘土/],
  ['社会时事',/外交|时政|民生|政策|立法|国务院/],
]
export function hotspotSubject(name:string){return subjects.find(([,pattern])=>pattern.test(name))?.[0]??'其他'}
export const hotspotSubjects=[...subjects.map(([name])=>name),'其他']
