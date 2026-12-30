// Keep the five provider capabilities separate at execution time.
export const modelGroups = {
 text: {label:'文本与识图', icon:'note', purposes:['text','vision']},
 images: {label:'图片', icon:'image', purposes:['image_generation','image_edit']},
 video: {label:'视频', icon:'video', purposes:['video']}
} as const
export type ModelGroup=keyof typeof modelGroups
export const groupKeys=Object.keys(modelGroups) as ModelGroup[]
export function groupForPurpose(purpose:string):ModelGroup{
 return purpose==='video'?'video':purpose==='images'||purpose.startsWith('image_')?'images':'text'
}
export type ModelInfo={directoryOnly?:boolean;classification?:Classification;id:string;name?:string;source?:string;capabilities?:Record<string,{status:string}>}

function inferName(name:string):ModelGroup|undefined{
 const id=name.toLowerCase().replace(/[ ./_:]+/g,'-')
 // Check specific media variants before matching broad multimodal families.
 if(/(?:^|-)(?:video|vidu|sora|veo|kling|hailuo|hunyuanvideo|wanx?-?i2v|i2v|t2v|v2v|pika|runway|luma|minimax-h(?:ailuo|3)|wan-?2(?:-\d)?-(?:i2v|t2v|video))(?=-|\d|$)|视频|海螺|可灵|文戏|武戏/.test(id))return 'video'
 if(/(?:^|-)(?:images?|imagen|imagegen|nano-?banana|dall-?e|midjourney|flux|sdxl|stable-diffusion|seedream|seededit|ideogram|recraft|t2i|i2i)(?=-|\d|$)|生图|绘图|文生图|图生图|图片生成|图片编辑/.test(id))return 'images'
 if(/(?:^|-)(?:embedding|rerank|tts|whisper|audio|speech|music|moderation)(?:-|$)/.test(id))return
 if(/(?:^|-)(?:gpt|chatgpt|gemini|claude|deepseek|qwen|qwq|glm|grok|doubao|llama|mistral|kimi|moonshot|gemma|o[134]|minimax-m|text|chat|vision|vl)(?=-|\d|$)|文本|文案|识图/.test(id))return 'text'
}

export type Rule={group:ModelGroup;include:string[];exclude:string[];priority:number;enabled:boolean}
export type Override={group:ModelGroup;purposes:string[]}
export type Classification={group?:ModelGroup;purposes?:string[];source:'admin'|'verified'|'rule'|'builtin'|'pending'|'conflict'}
export type DirectoryItem={id:string;name:string;discoveredAt:number;state:'active'|'offline'|'inactive';verified:string[];classification:Classification}
export type TransportMode='json'|'sse'
export type TextTransport={default:TransportMode;models:Record<string,TransportMode>}
export type Directory={transport?:TextTransport;items:DirectoryItem[];rules:Rule[];version:number;stats:{today:number;automatic:number;pending:number;offline:number}}
export function classify(id:string,name:string,manual:Override|null,verified:string[],rules:Rule[],videoHint=false):Classification{
 if(manual)return {...manual,source:'admin'}
 const groups=[...new Set(verified.map(groupForPurpose))]
 if(groups.length>1)return {source:'conflict'}
 if(groups.length===1)return {source:'verified',group:groups[0]}
 const haystack=(id+' '+name).toLowerCase()
 const matches=(word:string)=>haystack.includes(word.toLowerCase())
 // Rules are sorted on write. Equal priorities preserve the displayed order.
 const rule=rules.find(r=>r.enabled&&r.include.some(matches)&&!r.exclude.some(matches))
 if(rule)return {source:'rule',group:rule.group}
 const group=videoHint?'video':inferName(id)??inferName(name)
 return group?{source:'builtin',group}:{source:'pending'}
}
export function modelGroup(model:ModelInfo):ModelGroup|undefined{
 if(model.classification)return model.classification.group
 const verified=Object.keys(model.capabilities??{}).filter(p=>model.capabilities?.[p]?.status==='verified')
 return classify(model.id,model.name??'',null,verified,[]).group
}
export function supports(c:Classification|undefined,purpose:string){
 return !c||(!c.group||c.group===groupForPurpose(purpose))&&(!c.purposes||c.purposes.includes(purpose))
}
export function canBind(model:ModelInfo,purpose:string){
 if(purpose==='video'&&model.classification?.group!=='video'||model.directoryOnly||!supports(model.classification,purpose))return false
 const status=model.capabilities?.[purpose]?.status
 return model.source==='catalog'?status==='verified':status!=='unsupported'
}
