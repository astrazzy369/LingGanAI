export interface ProfitSettings {
 perYuan:number;multiple:number;high:number;top:number;lowest:number;reward:number;floor:number
}
export function memberProfit(s:ProfitSettings,price:number,gift:number,periods:number,share:number,usage:number,fee:number,labor:number,principal:number){
 const total=gift*periods+principal
 const cost=(points:number,discount:number)=>points*100/(s.perYuan*s.multiple*discount)
 const rewards=cost(Math.ceil(price*s.perYuan*s.reward/100),s.lowest)
 const grantCost=cost(total,share)
 const operating=price*fee/100+labor+rewards
 const profit=price-operating-grantCost*usage/100
 const worst=price-operating-cost(total,s.lowest)
 return {total,grantCost,rewards,profit,worst,margin:100*profit/price,worstMargin:100*worst/price,
  ceiling:Math.max(0,Math.floor(((price*(1-s.floor/100)-operating)/cost(1,s.lowest)-principal)/periods))}
}
