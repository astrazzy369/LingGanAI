import type {Env} from '../../src/worker/env'
import {parseReferencePlan,referenceRoles} from '../../src/shared/reference-plan'
import {analysisReference} from '../image-analyses/reference'
import {AuthError} from '../auth/errors'
const fields={composition:['composition','lighting','colorPalette','style','camera','uncertainties'],product:['subject','colorPalette','style','uncertainties'],model:['subject','camera','style','uncertainties']}
export async function resolveReferencePlan(env:Env,userId:string,input:unknown,assetIds:string[]){
 let plan:ReturnType<typeof parseReferencePlan>;try{plan=parseReferencePlan(input)}catch(error){throw new AuthError(400,'INVALID_REFERENCE_PLAN',(error as Error).message)}
 const result=[]
 for(const assignment of plan){
  const analysis=await analysisReference(env,userId,assignment.analysisId,assetIds)
  if(analysis.assetId!==assignment.assetId)throw new AuthError(409,'ANALYSIS_SOURCE_CHANGED','参考图片与所选分析来源不一致，请重新选择')
  result.push({...assignment,roleName:referenceRoles[assignment.role],promptVersionId:analysis.promptVersionId,observations:Object.fromEntries(fields[assignment.role].map(field=>[field,analysis.result[field]]))})
 }
 return result
}
