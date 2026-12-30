export interface ProfitRules {
 scale?:boolean; enabled:boolean; stack:boolean; floor:number; welcome:number; first:number; next:number; vipFirst:number; vipNext:number
}
export function simulatePromotion(r:ProfitRules,fen:number,principal:number,perYuan:number,unit:number,vip:boolean,first:boolean){
 const active=r.enabled && (r.stack || principal*100<=fen*perYuan)
 const reward=(pct:number)=>active?Math.min(1000000,Math.floor(fen*perYuan*pct/10000)):0
 const gift=first?reward(r.welcome):0
 const commission=reward(vip?(first?r.vipFirst:r.vipNext):(first?r.first:r.next))
 const planned=gift+commission
 const limit=Math.max(0,Math.floor(fen*(100-r.floor)/(100*unit)+1e-8)-principal)
 const total=r.scale?Math.min(planned,limit):planned
 const welcome=planned?Math.round(total*gift/planned):0
 const cost=(principal+total)*unit
 const profit=fen-cost
 const margin=profit*100/fen
 return {planned,gift:welcome,commission:total-welcome,cost,profit,margin,limit,active,review:gift+commission>0 && cost>fen*(100-r.floor)/100+1e-8}
}
