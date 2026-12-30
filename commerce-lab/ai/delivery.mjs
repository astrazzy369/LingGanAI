import {evaluate} from './board-private.mjs'

// Only editable inputs live on nodes. Results expose a match to the saved
// graph, never the execution spec used for billing and cache identity.
function deliverBoard(board){
 const {nodes,results}=board
 // A standalone result can pass through the main task queue a second time.
 const values=results.some(r=>'prompt' in r.spec)?evaluate(nodes,results):null
 return {...board,results:results.map(r=>({
  target:r.target,model:r.model,status:r.status,file:r.file,created:r.created,text:r.text,
  current:values?values[r.target]?.hit===r:r.current===true,
  resumable:r.spec.kind==='video'&&r.status==='unknown'&&(!!r.request||r.resumable===true),
  spec:{kind:r.spec.kind,ratio:r.spec.ratio}
 }))}
}
function deliverRun({id,project,at,completed,errors,state,plan}){
 return {id,project,at,completed,errors,state,plan:{
  scope:plan.scope,target:plan.target,edit:plan.edit,
  cloud:plan.cloud&&{count:plan.cloud.count},video:plan.video&&{count:plan.video.count}
 }}
}
export function canvasDelivery(value){
 if(!value||typeof value!=='object')return value
 if(Array.isArray(value.nodes)&&Array.isArray(value.results))return deliverBoard(value)
 if(Array.isArray(value.board?.results))return {...value,board:deliverBoard(value.board)}
 if(Array.isArray(value.cloudRecords)&&Array.isArray(value.videoRecords))return {...value,
  cloudRecords:value.cloudRecords.map(({project,action,status,model,at})=>({project,action,status,model,at})),
  videoRecords:value.videoRecords.map(({project,shot,model,seconds,status,created})=>({project,shot,model,seconds,status,created})),
  runs:value.runs.map(deliverRun)
 }
 return value
}
