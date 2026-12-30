// Gallery reference scripts are separate from the editable source and from
// user overrides. Never project either field into another model's request.
const sections=['subject_definitions','summary','retention_analysis','detailed_description','overall_soundscape','non_diegetic_music']
export function referenceDraft(text){
 if(!text?.trimStart().startsWith('{'))return null
 try{
  const obj=JSON.parse(text)
  if(sections.every(k=>typeof obj?.[k]==='string'&&obj[k].trim()))
   return Object.fromEntries(sections.map(k=>[k,obj[k]]))
 }catch{}
 return null
}
export function englishIssue(text){
 const scene=referenceDraft(text)
 if(!scene&&text?.trimStart().startsWith('{'))return '请补全 H3 英文执行稿的六项 JSON 字段，或使用英文描述'
 // Literal dialogue and on-screen words may use their original language.
 const prose=scene?Object.values(scene).join('\n').replace(/<d>[^<>]*<\/d>|(?:label|text|caption|intertitle) "[^"\n]+"/gi,''):text
 return /[\u3400-\u9fff]/.test(prose)?'请填写 H3 英文执行稿':''
}
export function draftText(n){
 if(n.execution?.trim())return n.execution.trim()
 const script=n.h3Script||''
 if(!n.h3Duration||!n.seconds||n.seconds===n.h3Duration)return script
 return script.replace(/(\[Shot \d+\] At 00:)(\d\d\.\d{3})/g,(_,head,time)=>
  head+(Number(time)*n.seconds/n.h3Duration).toFixed(3).padStart(6,'0'))
}
// Match authored instructions and port ordering, not transient generated files.
export function draftContext(n,map){
 const seen=new Set()
 function upstream(id){
  const src=map.get(id)
  if(!src||seen.has(id))return id
  seen.add(id)
  return [id,src.text??src.prompt,src.links?.map(upstream)]
 }
 return JSON.stringify([n.prompt,n.inputs,n.refs,(n.links||[]).map(upstream)])
}
export function draftIssue(n,s,context){
 if(!n.h3Script&&!s.execution)return ''
 if(n.h3Script&&!n.execution?.trim()&&n.h3Basis&&context&&context!==n.h3Basis)
  return '中文要求或参考连线已变，请核对并编辑 H3 英文执行稿'
 const problem=englishIssue(s.execution)
 if(problem)return problem
 const scene=referenceDraft(s.execution)
 if(!scene)return ''
 const shots=scene.detailed_description
 let last=0
 for(const [,min,sec] of shots.matchAll(/\[Shot \d+\]\s+At (\d+):([\d.]+)(?=,|\s)/gi)){
  const t=+min*60+Number(sec)
  if(!(t>last&&t<s.seconds))return '英文分镜时间超出视频时长或顺序有误，请调整执行稿'
  last=t
 }
 return ''
}
