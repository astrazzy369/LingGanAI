import {draftIssue,englishIssue} from './h3-draft.mjs'
// These profiles describe offline draft formats only. They never authorize a provider.
export const standard='happywan-standard-r2v',prime='happywan-prime-r2v'
export const ratios=['3:4','9:16','16:9','4:3','1:1']
const profile=(label,min,max,high='720p')=>({label,min,max,resolutions:['480p',high]})
export const videos={
 offline:{label:'通用草稿',min:4,max:45,resolutions:['480p','720p','768p']},
 wenxi:profile('MiniMax H3 文戏',5,15,'768p'),wuxi:profile('MiniMax H3 武戏',5,15,'768p'),
 [standard]:profile('HappyWan Standard',4,45),
 [prime]:profile('HappyWan Prime',4,45),
}
export const h3=m=>m==='wenxi'||m==='wuxi'
export const modelId=m=>h3(m)?'minimax-h3-'+m:m
export const modelKey=m=>Object.keys(videos).find(k=>modelId(k)===m)
export const maximum=m=>videos[m]?.max??videos.offline.max
export const recommend=(seconds,resolution,images,english)=>images&&english&&seconds>=5&&seconds<=15&&resolution!=='720p'?'wenxi':standard
export function videoIssue(s){
 const {model,seconds,ratio,resolution,prompt='',files=[],refs=[]}=s
 if(!Object.hasOwn(videos,model))return '请选择可用的视频模型'
 const p=videos[model],video=refs.filter(f=>f.endsWith('.mp4')).length,audio=refs.filter(f=>f.endsWith('.mp3')).length
 if(model!=='offline'&&!p.resolutions.includes(resolution))return p.label+' 支持 '+p.resolutions.join(' / ')+'，请手动调整'
 const max=maximum(model,video)
 if(!Number.isInteger(seconds)||seconds<(model==='offline'?1:p.min)||seconds>(model==='offline'?600:max))return p.label+' 支持 '+p.min+'–'+max+' 整秒'
 if(!ratios.includes(ratio))return '该画幅不支持，请选择视频比例'
 if(!files.length&&(h3(model)||model!=='offline'&&!video))return '请连接参考图片'
 if(files.length>9||video>1||audio>1||video+audio!==refs.length)return '画布支持最多 9 张图、1 段 MP4 和 1 段 MP3'
 if(new Set(refs).size!==refs.length)return '请勿重复引用素材'
 for(const [,kind,num] of prompt.matchAll(/(?:@|<)(图片|图像|视频|音频|Picture|Video|Audio)\s*(\d+)/gi)){
  const count=/图片|图像|picture/i.test(kind)?files.length:/视频|video/i.test(kind)?video:audio
  if(+num<1||+num>count)return '缺少对应的'+kind+num
 }
 return ''
}
export const classic=s=>h3(s.model)&&s.files.length===1&&!s.refs?.length&&s.seconds===5&&s.ratio==='3:4'&&!s.execution&&!s.referenceMode
export function routeIssue(spec,route){
 if(!route)return '请先在「API 与模型」中配置视频模型'
 if(!route.references&&!classic(spec))return '该渠道仅支持单图 5 秒 3:4，请更换模型'
 return ''
}

export const needsEnglish=spec=>h3(spec.model)&&!classic(spec)&&!!englishIssue(spec.execution||spec.prompt)
export function videoInputIssue(n,spec,wait,context){
 let incompatible=videoIssue({...spec,resolution:String(spec.resolution).toLowerCase()})
 if(spec.execution)incompatible||=videoIssue({...spec,prompt:spec.execution})||draftIssue(n,spec,context)
 if([...spec.prompt.matchAll(/@文本\s*(\d+)/g)].some(m=>+m[1]<1||+m[1]>(n.links?.length||0)))incompatible='缺少上游文字连线'
 if(new Set(n.inputs).size!==n.inputs.length)incompatible='同一参考图不能重复连接'
 if(n.inputs.includes(''))incompatible='请补齐或移除空白图片端口'
 if(h3(spec.model)&&!classic(spec)&&!spec.execution&&wait==='等待上游文字')incompatible='请先完成上游文字并核对 H3 英文执行稿'
 if(!incompatible&&needsEnglish(spec))incompatible='请填写 H3 英文执行稿'
 return incompatible
}
