import type { Metrics,Metric,CommentStatus,PurchaseIntentAnalysis,PotentialScore,PotentialDimension } from '../../../shared/xhs-selection'
export interface PotentialInput {metrics:Metrics;fans:Metric;availableHistoryDays:number;appearedDays:number;commentTaskStatus:CommentStatus|'not_requested';comments:PurchaseIntentAnalysis}
const known=(m:Metric)=>m&&['exact','approximate','lower_bound'].includes(m.precision)&&typeof m.value==='number'&&Number.isFinite(m.value)&&m.value>=0&&!!m.raw?.trim()
const buckets=(value:number,steps:readonly (readonly [number,number])[])=>steps.find(([threshold])=>value>=threshold)?.[1]??0
export function scorePotential(input:PotentialInput):PotentialScore{
  const dimensions:PotentialDimension[]=[]
  function metric(key:string,label:string,weight:number,m:Metric,steps:readonly (readonly [number,number])[],rule:string){
    dimensions.push({key,label,weight,points:known(m)?buckets(m.value!,steps):null,estimated:known(m)&&m.precision!=='exact',input:m?.raw??'—',rule,reason:known(m)?m.precision==='exact'?'按已保存精确值匹配分段':'使用标准化近似/下界值，分值标估；并非精确统计':'指标缺失或无法标准化，未按0分处理'})
  }
  metric('interaction','新增互动强度',25,input.metrics.add_interactive,[[10000,25],[3000,20],[1000,15],[300,10],[1,5]],'≥10000得25；≥3000得20；≥1000得15；≥300得10；>0得5；0得0')
  metric('collected','收藏增长',20,input.metrics.add_collected,[[1000,20],[300,15],[100,10],[1,5]],'≥1000得20；≥300得15；≥100得10；>0得5；0得0')
  metric('comment','评论增长',15,input.metrics.add_comment,[[200,15],[50,10],[10,5],[1,2]],'≥200得15；≥50得10；≥10得5；>0得2；0得0')
  const fans=input.fans,heat=input.metrics.add_interactive,ratioValid=known(fans)&&fans.precision==='exact'&&fans.value!>0&&known(heat)&&heat.precision==='exact',ratio=ratioValid?heat.value!/fans.value!:null
  dimensions.push({key:'fan_ratio',label:'互动相对粉丝规模',weight:15,points:ratio===null?null:buckets(ratio,[[1,15],[.3,10],[.1,5],[Number.MIN_VALUE,2]]),estimated:false,input:ratio===null?`新增互动 ${heat?.raw??'—'} / 粉丝 ${fans?.raw??'—'}`:`${heat.value} / ${fans.value} = ${Number(ratio.toFixed(4))}`,rule:'分子分母均精确且粉丝>0；比例≥1得15；≥0.3得10；≥0.1得5；>0得2；0得0',reason:ratio===null?'粉丝/互动不是可用精确值或粉丝为0，比例无法可靠计算':'仅为本笔记新增互动与作者粉丝的相对比值'})
  const historyValid=Number.isInteger(input.availableHistoryDays)&&Number.isInteger(input.appearedDays)&&input.availableHistoryDays>=2&&input.appearedDays>=1&&input.appearedDays<=input.availableHistoryDays
  dimensions.push({key:'persistence',label:'多日持续出现',weight:10,points:historyValid?buckets(input.appearedDays,[[3,10],[2,6]]):null,estimated:false,input:`${input.appearedDays}个上榜日 / ${input.availableHistoryDays}个已存日`,rule:'截至所选日期30天内按笔记+日期去重；至少有2个已存日才评分；≥3日得10；2日得6；1日得0',reason:historyValid?'只计已保存的不同日期，多赛道不增加天数':'历史日期不足或计数无效，不能推断持续性'})
  const comments=input.comments,intentValid=['completed','partial'].includes(input.commentTaskStatus)&&comments.sampleCount>=5&&comments.purchaseIntent>=0&&comments.purchaseIntent<=comments.sampleCount,rate=intentValid?comments.purchaseIntent/comments.sampleCount:null
  dimensions.push({key:'purchase_intent',label:'评论购买意向',weight:15,points:rate===null?null:buckets(rate,[[.3,15],[.1,10],[Number.MIN_VALUE,5]]),estimated:false,input:`${comments.purchaseIntent}条明确线索 / ${comments.sampleCount}条去重评论`,rule:'对应日期任务已完成/部分完成且去重样本≥5；明确线索比例≥30%得15；≥10%得10；>0得5；0得0',reason:rate===null?'评论任务未结束或去重样本不足5条，未将缺失当成无购买意向':'仅计算规则命中的样本比例，不是购买转化率'})
  const coverageWeight=dimensions.reduce((sum,d)=>sum+(d.points===null?0:d.weight),0),observedPoints=dimensions.reduce((sum,d)=>sum+(d.points??0),0),total=coverageWeight===100?observedPoints:null
  return {method:'rules',version:'potential-v1',total,observedPoints,coverageWeight,estimated:dimensions.some(d=>d.estimated),grade:total===null?'证据不足':total>=75?'优先验证':total>=50?'继续研究':'先补充需求证据',dimensions,disclaimer:'平台内部规则估算，不是RedFox或小红书官方评分，不代表销量、利润或真实转化率；缺失项不归零、不重分配权重'}
}
