import type {BillingModule,ModuleRates,ModelRates} from './billing-modules'
export const vendorNames={openai:'OpenAI 官方'}
export type Vendor=keyof typeof vendorNames
export const vendorBases={openai:'https://api.openai.com/v1'} as const
export const catalogPriced=(v:string)=>v==='openai'
export interface Tariff {
 openai?:number
 modules?:ModuleRates
 modelRates?:ModelRates
 version:number; enabled:number; fx:number; per_yuan:number; max_points:number
}
export const receiptLabels={held:'已冻结',released:'已解冻',record:'仅记账',pending:'待结算',charged:'已扣分',review:'待复核',exempt:'免扣',unmatched:'未核实'}
export interface BillingRow{
 billingModule?:BillingModule
 id:string;email?:string;userId?:string;finishedAt?:number|null;provider:Vendor;model:string;feature:string;created:number;status:string;state:keyof typeof receiptLabels;
 fixedCopy?:number;copyCount?:number;listReserved?:number|null;listPoints?:number|null;discountDivisor?:number;cappedBy?:number;basis?:string;estimate?:number|null;reserved:number|null;discount:number|null;micros:number|null;points:number|null;version:number;task:string|null;fx:number;multiple:number;perYuan:number
}
export interface PriceSample{
 purpose?:'image_edit'|'image_generation'|null;average?:number;provider:Vendor;model:string;size:number|null;seconds:number|null;samples:number;price:number;low:number;high:number;latest:number
}
export function sampleKey(x:PriceSample){
 return x.provider+'|'+x.model+(x.size?'|'+x.size+'p'+x.seconds+'s':x.purpose?'|'+x.purpose:'')
}
export type CostView='provider'|'day'|'user'|'model'
export interface CostTotals{
 actual:number;estimated:number;actualCount:number;estimatedCount:number;revenue:number;total:number;charged:number;missing:number
}
export interface CostGroup extends CostTotals{
 bucket:string;provider:Vendor|null;email:string|null
}
export interface BillingReport {
 localOpenaiLedger?:boolean
 costs?:CostTotals;groups?:CostGroup[];groupCount?:number;
 frozen:number;tariff:Tariff;items:BillingRow[];total:number;openaiCny?:number|null;charged:number;missing:number;review:number;converted:number;calculated:number;health?:{stage:string;updated_at:number}
}
