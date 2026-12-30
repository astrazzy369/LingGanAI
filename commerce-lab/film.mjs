import {active,check,soundtrack,validateMovie,sourceLimit} from './core.mjs'
import {local} from './ai/script.mjs'
import {rank} from './ai/frames.mjs'
import {hasVoice} from './sound.mjs'
const timings={6:[2,2,2],10:[2,3,3,2],15:[3,3,3,3,3],20:[3,4,3,4,3,3]}
export function filmOptions(raw){
 if(!raw)return null
 const {length,style,music,width,aspect='3:4',speaker='melo',captionStyle='classic'}=raw
 check([6,10,15,20].includes(length)&&[0,1,2].includes(style),'请检查脚本与时长设置')
 check(['off','morning','velvet','pulse'].includes(music)&&[540,810,1080,1440].includes(width),'请选择可用的内置配乐及画质')
 check(['3:4','9:16','1:1','16:9'].includes(aspect)&&['melo','soft','explain','promo'].includes(speaker)&&['classic','bold','clean'].includes(captionStyle))
 return {length,style,music,width,aspect,speaker,captionStyle,voice:false}
}
export async function buildFilm(dir,p,options){
 const {length,style,music,width,aspect,speaker,captionStyle}=options
 const ids=Array.from({length:sourceLimit(p)},(_,i)=>i+1)
 for(const n of ids){
  const v=active(p,'image-'+n)
  if(p.config.counts[0])check(v?.file&&v.decision!=='rejected'&&!(v.inspection?.verdict==='review'&&v.decision!=='accepted'),'请核对第 '+n+' 张主图再制作视频')
 }
 const clips=local(p.config,await rank(dir,p,null,ids),timings[length],style)
 const edit={clips,coverIndex:0,mix:{...soundtrack(),voice:false,music,width,aspect,speaker,captionStyle}}
 validateMovie(p,edit)
 return edit
}