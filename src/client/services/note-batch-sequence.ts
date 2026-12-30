export type NoteBatchStage='copywriting'|'analysis'|'plan'|'image'
interface SequenceOptions {
 current:()=>boolean
 create?:()=>Promise<boolean>
 stages:NoteBatchStage[]
 run:(stage:NoteBatchStage)=>Promise<string>
}
// This lock spans creation and all paid stages. Cancelling prevents further
// dispatch; it never retries or pretends to revoke a request already submitted.
export function createNoteBatchSequence(onBusy:(value:boolean)=>void){
 let running=false,epoch=0
 return {
  cancel(){epoch++},
  async start(options:SequenceOptions):Promise<'complete'|'stopped'|'busy'>{
   if(running)return 'busy'
   if(!options.current())return 'stopped'
   const turn=epoch,current=()=>turn===epoch&&options.current()
   running=true;onBusy(true)
   try{
    if(options.create&&(!await options.create()||!current()))return 'stopped'
    for(const stage of options.stages){
     if(!current()||await options.run(stage)!=='succeeded'||!current())return 'stopped'
    }
    return 'complete'
   }finally{running=false;onBusy(false)}
  },
 }
}
