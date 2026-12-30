import {modes} from '../fusion.mjs'
export const nodeTitle=n=>n.type==='mix'?n.inputs.length?modes[n.mode].label:'文生图':n.label
export const inputs=n=>[...(n.inputs||[]),...(n.links||[])].filter(Boolean)
export function diagram(nodes){
 const left=Math.min(...nodes.map(n=>n.x)),top=Math.min(...nodes.map(n=>n.y))
 const width=Math.max(...nodes.map(n=>n.x))-left+350,height=Math.max(...nodes.map(n=>n.y))-top+320
 const items=nodes.map(n=>({...n,x:n.x-left+20,y:n.y-top+24}))
 const edges=items.flatMap(n=>inputs(n).map(id=>[items.find(v=>v.id===id),n]))
 return {box:'0 0 '+width+' '+height,items,edges}
}
