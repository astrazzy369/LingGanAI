import type {Env} from '../../src/worker/env'
import {AuthError} from '../auth/errors'
import {AssetService} from '../assets/service'
import {validateAnalysis} from './schema'
export async function analysisReference(env:Env,userId:string,id:string,assetIds:string[]){
 const row=await env.DB.prepare("SELECT id,source_asset_id,result_json,prompt_version_id FROM provider_runs WHERE id=? AND user_id=? AND kind='text' AND capability='vision' AND feature='image-analysis' AND status='succeeded'").bind(id,userId).first<{id:string;source_asset_id:string;result_json:string;prompt_version_id:string}>()
 if(!row)throw new AuthError(404,'NOT_FOUND','识图分析不存在或不可访问')
 if(!assetIds.includes(row.source_asset_id))throw new AuthError(409,'ANALYSIS_SOURCE_CHANGED','分析来源图片不在当前任务中，请重新选择参考')
 const assets=new AssetService(env,userId),asset=await assets.row(row.source_asset_id)
 if(!assets.public(asset).available)throw new AuthError(410,'ASSET_UNAVAILABLE','分析来源图片已过期或不可用，未提交新的模型请求')
 return {id:row.id,assetId:row.source_asset_id,promptVersionId:row.prompt_version_id,result:validateAnalysis(JSON.parse(row.result_json))}
}
