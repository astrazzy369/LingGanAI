import type {Env} from '../../src/worker/env'
import {imageDimensions} from './image-dimensions'
import {imageInputs} from '../../src/shared/image-settings'
import {AssetService,imageSignature} from '../assets/service'
import {previewBytes} from '../downloads/preview'
import {AuthError} from '../auth/errors'
import {containsAnySecret} from './secrets'

export const visualFeature='fragment:visual-plan'
export type PlanRef={id:string;role:string;shots:number[];auxiliary?:{role:string;shots:number[]}[]}
// The draft and server-side imageInputs are the only source of asset ids.
// List primary photos in the user's order before any shared auxiliary materials.
export function planRefs(data:Record<string,any>,primary?:string,single=false){
 const ordered=data.referenceStrategy==='per-image'
 const ids:string[]=ordered&&!single?data.noteReferenceIds:[primary||data.imageReferenceId]
 const refs:PlanRef[]=[]
 function add(id:string,role:string,shot:number){
  if(!id)return
  const prev=refs.find(r=>r.id===id)
  if(prev){
   const groups=prev.auxiliary??=[]
   const usage=prev.role===role?prev:groups.find(g=>g.role===role)
   if(!usage)groups.push({role,shots:[shot]})
   else if(!usage.shots.includes(shot))usage.shots.push(shot)
  }else refs.push({id,role,shots:[shot]})
 }
 ids.forEach((id,i)=>add(id,'主参考',i+1))
 ids.forEach((id,i)=>{for(const ref of imageInputs(data,id))if(ref.id!==id)add(ref.id,ref.role,i+1)})
 return refs
}
export const refLabel=(ref:PlanRef,i:number)=>'附件 '+(i+1)+' · '+[ref,...ref.auxiliary??[]].map(r=>r.role+' · 对应参考序号 '+r.shots.join('、')).join(' / ')
export async function visualMessage(env:Env,user:string,refs:PlanRef[],secrets:readonly string[],edge=0){
 const assets=new AssetService(env,user)
 const parts:unknown[]=[],meta:{originalSize:number;originalDimensions:ReturnType<typeof imageDimensions>;target?:number;fallback:boolean;type:string;size:number;preview:boolean;label:string;dimensions:ReturnType<typeof imageDimensions>}[]=[]
 let total=0
 for(const [i,ref] of refs.entries()){
  const row=await assets.row(ref.id)
  if(!assets.public(row).available)throw new AuthError(410,'ASSET_UNAVAILABLE','参考图失效，未提交规划')
  // Display thumbnails must never substitute for a model reference.
  const object=await env.MEDIA.get(row.object_key)
  if(!object||object.size!==row.file_size)throw new AuthError(410,'ASSET_UNAVAILABLE','未取得完整参考图，未提交规划')
  if(object.size>8*1024*1024||total+object.size>16*1024*1024){
   await object.body.cancel()
   throw new AuthError(400,'PLAN_IMAGE_LIMIT','原图单张超过 8 MiB 或合计超过 16 MiB，未压缩或发送')
  }
  let type=row.content_type,small=false
  let bytes:Uint8Array=new Uint8Array(await object.arrayBuffer())
  const originalDimensions=imageDimensions(bytes,type)
  let fallback=false
  if(edge&&originalDimensions&&Math.max(originalDimensions.width,originalDimensions.height)>edge){
   try{
    const resized=await previewBytes(env,row,false,0,Date.now()+300000,edge)
    const d=imageDimensions(resized,'image/jpeg')
    // Old processors return 480px. Never silently accept a display thumbnail.
    if(!d||Math.abs(Math.max(d.width,d.height)-edge)>2||!imageSignature(resized,'image/jpeg'))throw Error('size')
    type='image/jpeg';small=true;bytes=resized
   }catch{fallback=true}
  }
  total+=bytes.length
  if(total>16*1024*1024||!small&&bytes.length!==row.file_size||!imageSignature(bytes,type))throw new AuthError(400,'PLAN_IMAGE_LIMIT','规划图片过大或格式异常，请减少张数后重试')
  if(containsAnySecret(new TextDecoder().decode(bytes),secrets))throw new AuthError(400,'SECRET_IN_INPUT','参考图片包含敏感信息')
  let encoded=''
  for(let pos=0;pos<bytes.length;pos+=12288)encoded+=btoa(String.fromCharCode(...bytes.subarray(pos,pos+12288)))
  parts.push({type:'text',text:refLabel(ref,i)},{type:'image_url',image_url:{url:'data:'+type+';base64,'+encoded}})
  meta.push({originalSize:row.file_size,originalDimensions,target:edge,fallback,type,size:bytes.length,preview:small,label:refLabel(ref,i),dimensions:imageDimensions(bytes,type)})
 }
 return {message:{role:'user',content:parts},meta}
}
