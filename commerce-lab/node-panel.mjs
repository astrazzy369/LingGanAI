// Display sizes are board metadata, never part of a generation recipe.
const profiles={
 mix:[368,216,368,146],
 photo:[238,196,226,116],
 words:[318,126,286,72],
 clip:[318,196,286,100],
 audio:[318,64,286,54],
 job:[346,105,326,68]
}
export function panelProfile(type,media){
 if(type==='mix'||type==='photo')return type
 if(type==='text'&&typeof media==='string'&&media)return media.endsWith('.mp4')?'clip':'audio'
 return ['text','prompt','skill'].includes(type)?'words':'job'
}
export function panelSize(size,profile='mix'){
 const [width,preview,minWidth,minHeight]=profiles[profile]
 if(!Number.isFinite(size?.width)||!Number.isFinite(size?.preview))return {width,preview}
 return {
  width:Math.round(Math.max(minWidth,Math.min(1080,size.width))),
  preview:Math.round(Math.max(minHeight,Math.min(1080,size.preview)))
 }
}
export function dragPanel(start,dx,dy,zoom,profile='mix'){
 return panelSize({width:start.width+dx/zoom,preview:start.preview+dy/zoom},profile)
}
