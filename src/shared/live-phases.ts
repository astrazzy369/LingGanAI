export const livePhases={
 vision:'识图与动作规划',scene:'首帧场景',category:'商品与类目',motion:'动作与节奏',
 camera:'机位与景别',space:'环境与光影',continuity:'首帧与连续性',model:'模型适配',output:'最终组装'
}
export type LivePhase=keyof typeof livePhases
export const liveOrder=Object.keys(livePhases) as LivePhase[]
export const livePhaseOf=(s:{livePhase?:string;subject?:string;group:string})=>s.livePhase||
 (s.group==='模型'?'model':s.subject?'category':'continuity')
