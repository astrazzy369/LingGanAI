export interface NotePolicy {
 standard:boolean
 standardDaily:number
 hd:boolean
 shared:boolean
 ttlHours:number
 sharedPrice:number|null
 cooldown:number
 version:number
}
export interface NoteReport {
 policy:NotePolicy
 totals:{fresh:number;supplier:number;shared:number;points:number;personal:number;standard:number;freeHits:number;freeFailed:number;hdFailed:number;stock:number;web:number}
 failures:{event:string;n:number}[]
}
