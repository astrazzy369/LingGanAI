import {order} from '../../../commerce-lab/workflows.mjs'

// Positions index the original signed quote, never the completion order.
export function readyWave(nodes,targets,states,limits,stopping){
 const index=new Map(targets.map((t,i)=>[t,i]))
 const lanes={image:Math.min(3,limits.image),video:1,vision:1,text:1}
 const selected=[],waiting=[]
 for(const [i,id] of targets.entries()){
  if(states[i]==='poll'){
   const lane=nodes.find(n=>n.id===id)?.type==='video'?'video':'image'
   if(lanes[lane]>0&&waiting.length<3){waiting.push(i);lanes[lane]--}
  }
 }
 for(const [i,id] of targets.entries()){
  if(states[i]||stopping)continue
  const path=order(nodes,[id])
  const node=path.pop()
  const deps=path.map(n=>index.get(n.id)).filter(k=>k!==undefined)
  if(deps.some(k=>['failed','blocked'].includes(states[k]))){states[i]='blocked';continue}
  if(deps.some(k=>states[k]!=='done'))continue
  const lane=node.type==='video'?'video':['mix','paint'].includes(node.type)?'image':node.inputs?.length?'vision':'text'
  if(lanes[lane]>0&&waiting.length+selected.length<3){lanes[lane]--;selected.push(i)}
 }
 return [...waiting,...selected]
}
