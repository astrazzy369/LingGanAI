import type {D1Database} from '@cloudflare/workers-types'
import {PromptRepository} from '../prompts/repository'
import {AuthError} from '../auth/errors'
export async function imagePromptSnapshot(db:D1Database,feature:string,variables:Record<string,string>,scope?:{area:string;subject:string;modelId?:string;versionId?:string}){
 if(!['image-free-multi','image-inspire-multi','image-scene-multi','image-free','image-inspire','image-scene','image-fission','image-batch','note-image-redo'].includes(feature))throw new AuthError(400,'INVALID_PROMPT','单图模板不受支持')
 const snapshot=await new PromptRepository(db).preview(feature,variables,scope)
 // The image protocol consumes the published, expanded sections directly. It
 // must not inherit the text prompt optimizer's JSON response instruction.
 const messages=[{role:'system',content:snapshot.sections.system},{role:'user',content:snapshot.sections.generate}]
 if(new TextEncoder().encode(messages.map(m=>m.content).join('\n\n')).length>32768)throw new AuthError(400,'INVALID_PROMPT','单图提示词超过32KiB')
 return {...snapshot,messages}
}
