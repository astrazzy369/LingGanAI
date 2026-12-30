export const analyses={
 overview:['使用概览','按天汇总账号注册、登录和提交任务次数。'],
 retention:['用户增长与留存','以注册日分组，按第 N 个北京时间自然日是否提交任务计算留存，观察至昨天，未满整天显示 —。DAU、WAU、MAU 为截至当天的 1、7、30 日去重任务用户。'],
 cost:['功能与模型成本','按实际模型调用统计，含失败费用，排除探测。实扣与估算互斥，未核价单列。存在未核价时只列可核算部分的贡献，含估算。预留差额只统计有原价记录的已结算任务。仅覆盖模型账单，未含固定扣分项目与基础设施。'],
 heat:['活跃时段热力图','按任务提交时间汇总。每格显示所选期间同一星期和小时的合计次数。耗时从提交到任务结束，含排队时间。'],
 category:['商品类目与偏好','按已记录的商品一级类目统计模型调用，模板使用按模板当前分类统计。重做占比为重做调用占全部静态生图调用的比例，不推断用户满意度。缺少分类时列为未分类。'],
 accounts:['测试账号管理','标记仅影响报表统计口径。'],
} as const
export type Analysis=keyof typeof analyses
export type Cell=string|number|null
export type Row=Record<string,Cell>
export type Sheet={columns:Record<string,string>;rows:Row[];more:boolean}
export type AnalysisResult=Sheet&{time:number;summary:Row;previous:Row;report:Analysis}
export const analysisNames=Object.keys(analyses) as Analysis[]
export const kpis={signup:'新增账号',active:'活跃账号',tasks:'提交任务'}
