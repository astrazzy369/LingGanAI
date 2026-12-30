import {livePrompts,type LiveSettings} from '../../src/shared/live-settings'
import type {VideoService} from './service'

type Detail=Awaited<ReturnType<VideoService['get']>>
type Summary=Awaited<ReturnType<VideoService['list']>>['items'][number]

// Stored jobs also contain the rendered instructions, provider settings and billing.
// Only the original, validated editor settings may be restored into a Live draft.
function editorSettings(value?:LiveSettings){
 if(!value)return
 const {ratio,customWidth,customHeight,quality,seconds,prompt,requirements,motionType,motionAmplitude,quantity,targets,androidProfile,productSubject}=value
 return {generationMode:value.generationMode,cameraModel:value.cameraModel,sceneDisplay:value.sceneDisplay,ratio,customWidth,customHeight,quality,seconds,prompt:livePrompts.includes(prompt)?prompt:'general',
  requirements:typeof requirements==='string'?requirements:'',motionType,motionAmplitude,quantity,targets,androidProfile,
  productSubject:productSubject?{category:productSubject.category,item:productSubject.item}:undefined}
}
function fields(value:Record<string,unknown>,keys:string[]){
 return Object.fromEntries(keys.map(key=>[key,value[key]]))
}
function source(value:Record<string,any>){
 return {assetId:value.assetId,expiresAt:value.expiresAt,video:value.video&&fields(value.video,['width','height','duration','fps','codec'])}
}
function delivery(output:Record<string,any>){
 const {mediaType,livePhoto,coverFrame,originalAssetId,originalSource,cut,normalization,appleDelivery}=output
 return {...source(output),mediaType,livePhoto,coverFrame,originalAssetId,
  originalSource:originalSource&&source(originalSource),
  cut:cut&&fields(cut,['startMs','endMs','speed']),
  normalization:normalization&&fields(normalization,['sourceDuration','trimStart','trimEnd']),
  appleDelivery:appleDelivery&&fields(appleDelivery,['platform','format','deliveryMode','validationStatus',
   'deviceVerificationStatus','durationSeconds','coverTimestampSeconds','videoCodec','videoMime','fileSize'])}
}

export function videoForClient(job:Detail|Summary,admin:boolean){
 const {id,kind,status,taskId,taskVersion,sourceAssetId,progress,errorCode,createdAt,dispatchPending,canRecoverOutput,recoveryPoints,savedWork,input,output,editSource}=job
 const {seconds,size,width,height,editBeforeDelivery,appleDeliveryMode,silentLive,verifyProfile}=input
 return {updatedAt:job.updatedAt,upstreamDone:job.upstreamDone,id,kind,status,taskId,taskVersion,sourceAssetId,progress,errorCode,recoveryAt:job.recoveryAt,createdAt,dispatchPending,canRecoverOutput,recoveryPoints,
  savedWork:savedWork?{id:savedWork.id,deletedAt:savedWork.deletedAt}:null,
  input:{seconds,size,width,height,editBeforeDelivery,appleDeliveryMode,silentLive,verifyProfile,creationSettings:editorSettings(input.creationSettings)},
  output:output?delivery(output):null,editSource:editSource?source(editSource):null,
  ...('batch' in job?{batch:job.batch.map(item=>fields(item,['id','status','needsEdit','progress','createdAt','updatedAt','upstreamDone','errorCode','outputAssetId','outputIndex','sourceAssetId']))}:{}),
  ...(admin&&kind==='probe'?{modelId:job.modelId,credentialVersion:job.credentialVersion,providerId:job.providerId,
   providerRequestId:job.providerRequestId,usage:{totalTokens:job.usage?.totalTokens??null}}:{})}
}
