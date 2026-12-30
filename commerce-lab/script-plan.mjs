import {active,check,movements,transitions,scenes,sourceLimit,validateMovie} from './core.mjs'
export const timings={6:[2,2,2],10:[2,3,3,2],15:[3,3,3,3,3],20:[3,4,3,4,3,3]}
export function local(c,ids,durations,style){
 const take=(s,n)=>Array.from(s).slice(0,n).join('')
 const name=take(c.name.trim(),10)
 const features=c.identity||{}
 const priorities=[
  [features.highlights,c.facts,features.appearance,features.material],
  [features.appearance,features.highlights,features.material,c.facts],
  [features.material,features.appearance,c.facts,features.highlights]]
 const details=priorities[style]
   .filter(Boolean).flatMap(t=>t.split(/[，；。·、\n]/)).map(t=>t.trim()).filter(s=>s&&s.length<=18)
 const opens=['今日上新','看看这款','细节放大']
 const ends=['换个角度再看看','你会怎么搭配','再看整体效果']
 const body=[...new Set([...details,'换个角度看','近看表面细节','看看整体比例','最后看全貌'])]
 return durations.map((seconds,i)=>{
   const first=i===0,last=i===durations.length-1
   const caption=first?opens[style]+' · '+name:last?ends[style]:body[i-1]
   const narration=first?(name.length>seconds*5?opens[style]:name):last?ends[style]:caption.length<=seconds*5?caption:'近看这处细节'
   return {photo:ids[i%ids.length],seconds,caption,narration,move:movements[[[0,2,1,3,0,4],[3,0,2,1,4,0],[0,4,2,0,3,1]][style][i]],transition:last?transitions[1]:transitions[0]}
 })
}
