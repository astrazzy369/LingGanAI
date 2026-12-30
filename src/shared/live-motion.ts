// Translate complete clauses only. A partial match could reverse a negative request.
const motions=new Map<string,string>([
 ['自然停住|停下|保持不动|保持姿势|保持原姿势|人物不动|主体不动','Hold the pose naturally.'],
 ['自然呼吸|轻微呼吸|轻轻呼吸|呼吸','Breathe softly.'],
 ['眨眼|轻轻眨眼|眨一下眼|自然眨眼','Blink once naturally.'],
 ['微笑|轻轻微笑|浅笑','Let a faint smile appear.'],
 ['微微低头|轻轻低头','Lower the chin slightly.'],
 ['轻轻抬头|微微抬头','Lift the chin slightly.'],
 ['轻微转头|微微转头','Turn the head just a little.'],
 ['手腕轻轻转一下|手腕微转|轻轻转腕','The wrist turns slightly and comes to rest.'],
 ['手指微动|手指轻微移动','Let the fingertips shift slightly.'],
 ['重心微移|轻微调整重心','Shift weight almost imperceptibly.'],
 ['衣角轻动|衣摆微动','Let the hem move slightly.'],
 ['头发微动|发丝轻动','Let a few strands of hair move slightly.'],
 ['保持构图|构图不变','Keep the framing unchanged.'],
 ['镜头不动|镜头固定|固定镜头|镜头保持稳定|不要晃动','Keep the camera still.'],
 ['轻微手持|镜头轻微晃动|轻微手持晃动|镜头微晃','Allow a faint handheld drift.'],
 ['不要走动|不要走路|不要迈步','Stay in place.'],
 ['不要转身|不转身','Keep the same body orientation.'],
 ['不要推镜|不要推进|不要拉近','Keep the camera distance unchanged.']
].flatMap(([keys,value])=>keys.split('|').map(k=>[k,value] as const)))
export const motionWarning='标准生成无法完整转换这段要求，原文已保留。请用逗号分开常见动作（如自然呼吸，镜头固定），改用英文或切换高级生成。'
export function localMotion(value:string){
 if(!/\p{Script=Han}/u.test(value))return value
 const result:string[]=[]
 for(const part of value.split(/[，,。；;、\n]+/)){
  const key=part.trim()
  if(!key)continue
  const phrase=motions.get(key)
  if(!phrase)return null
  result.push(phrase)
 }
 return result.join(' ')
}
