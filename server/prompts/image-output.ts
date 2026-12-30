import type {SkillTrace} from '../../src/shared/skills'

// Enforce the output contract after template, shot, category and model rules
// have been merged. Input ordinals and quantities of objects are not outputs.
export const imageOutputRule='仅生成一张图片。'
type Message={role:string;content:string}

const verb='(?:生成|输出|交付|返回|呈现|绘制|创作|制作|重绘|提供|渲染|出图)'
const count='(?:[0-9０-９一二两三四五六七八九十多几]+|单) *[张幅]'
const qualifier='(?:本次|每次|最终)?(?:请|务必|必须|严格)?(?:只允许|只能|仅可|只需|仅需|只|仅|不要|禁止|不得)?'
const end=String.raw`(?=$|[\s，,。；;！!、"”\\])`
const request=qualifier+verb+'(?: *(?:恰好|且仅|共))? *'+count
const directive=new RegExp(request+'(?: *(?:完整|独立|新|最终|成品)*(?:图片|画面|图像|照片|成图|成片|效果图|图)'+end+'|(?=$|[\\n，,。；;！!"”\\\\]))[。，,；;]?','g')
const styled=new RegExp(request+' *(?=(?:[0-9]+[:：][0-9]+|自然|写实|高清|竖版|横版|竖图|横图|实拍|商品|不同(?:角度|风格))[^，。；\\n"\\\\]{0,30}(?:图片|图像|照片|画面|成片|图)'+end+')','g')

// Historical templates remain editable and pinned. Keep their non-count clauses.
export function stripOutputCounts(text:string){
 return text
  .replace(/第\d+张 · 指定动作 /g,'指定动作 ')
  // Scope to an output verb plus an image noun. E.g. "生成一张木桌" and
  // "最后一张参考图" must survive. Preserve style modifiers and aspect ratios.
  .replace(directive,'')
  .replace(styled,'采用')
  .replace(/(^|[。；\n])(?:一张自然照片|一张独立画面|一幅完整画面)[。；]/g,'$1')
  .replace(/(^|[\s，。；,;])n\s*=\s*[0-9]+(?=$|[\s，。；,;])/gi,'$1')
  .replace(/(?:只|仅)?(?:输出|生成|返回|交付) *(?:多图|多幅|单图)(?=[，,。；;！!"”\\]|$)[。，,；;]?/g,'')
  .replace(/(?:出图|输出|生成)(?:数量|张数) *[:：=为] *[0-9０-９一二两三四五六七八九十多]+[张幅]?[。，,；;]?/g,'')
  .replace(/\b(?:please\s+)?(?:generate|output|return|produce|create)\s+(?:only\s+|exactly\s+)?(?:a single|a|one|two|three|four|multiple|several|\d+)\s+(?:images?|photos?|pictures?)\b[.,]?/gi,'')
}

export function singleImage(messages:Message[],trace?:SkillTrace){
 const cleaned=messages.map(m=>({...m,content:stripOutputCounts(m.content)}))
 const changed=cleaned.some((m,i)=>m.content!==messages[i].content)
 if(cleaned[0]?.role!=='system')cleaned.unshift({role:'system',content:''})
 const first=cleaned[0]
 first.content=[imageOutputRule,first.content.replace(/^\n+/,'')].filter(Boolean).join('\n')
 if(trace){
  trace.singleImage=true
  if(changed)trace.removed.push('合并出图数量要求，统一为首行单图指令')
  trace.after=cleaned.reduce((sum,m)=>sum+m.content.length,0)
 }
 return {messages:cleaned,trace}
}
