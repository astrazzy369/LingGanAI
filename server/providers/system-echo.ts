// Deterministic protection against verbatim/normalized system echoes. This cannot
// identify every paraphrase; it deliberately never compares user-supplied inputs.
const normalize=(text:string)=>text.normalize('NFKC').replace(/[\p{White_Space}\p{Cf}]/gu,'').toLowerCase()
export function containsSystemEcho(result:Record<string,unknown>,snapshot:{messages:{role:string;content:string}[];sections?:Record<string,string>}){
 const strings=(value:unknown):string[]=>typeof value==='string'?[value]:Array.isArray(value)?value.flatMap(strings):value&&typeof value==='object'?Object.values(value).flatMap(strings):[]
 const values=strings(result)
 const output=values.map(normalize).join(''),protectedParts=snapshot.messages.filter(m=>m.role==='system').map(m=>m.content)
 if(snapshot.sections?.system)protectedParts.push(snapshot.sections.system)
 for(const text of protectedParts){
  const full=normalize(text);if(full&&output.includes(full))return true
  const points=Array.from(full)
  for(let start=0;start+64<=points.length;start+=32)if(output.includes(points.slice(start,start+64).join('')))return true
  if(points.length>=64&&output.includes(points.slice(-64).join('')))return true
  for(const line of text.split(/\r?\n/)){const part=normalize(line);if(Array.from(part).length>=24&&output.includes(part))return true}
 }
 return false
}
