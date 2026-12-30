import type {Rect,Subject} from './shot-settings'
export type Point=[number,number]
export interface Location {confidence:number;outline:Point[];note:string}
export interface Inspection {confidence:number;verdict:'match'|'different'|'uncertain';findings:string[]}
export interface Origin {
 referenceId:string
 subject:Subject
 work?:{id:string;kind:'note'|'image';slot:number;revision:number}
}
export const threshold=0.65
export function bounds(points:Point[]):Rect{
 const x=points.map(p=>p[0]/1000),y=points.map(p=>p[1]/1000)
 const left=Math.max(0,Math.min(...x)-.025),top=Math.max(0,Math.min(...y)-.025)
 return {x:left,y:top,w:Math.min(1,Math.max(...x)+.025)-left,h:Math.min(1,Math.max(...y)+.025)-top}
}
export function validOutline(points:Point[]){
 if(!Array.isArray(points)||points.length<3||points.length>64||points.some(p=>!Array.isArray(p)||p.length!==2||p.some(n=>!Number.isFinite(n)||n<0||n>1000)))return false
 const area=points.reduce((a,[x,y],i)=>{const next=points[(i+1)%points.length];return a+x*next[1]-y*next[0]},0)
 return Math.abs(area)>=100
}
