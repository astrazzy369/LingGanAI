// Match the pixel budget of the observed 1086 × 1448 reference, with exact
// preset aspect ratios and edges divisible by 16. Preserve custom canvas sizes.
const presets=new Map([
 ['1024x1024','1248x1248'],['768x1024','1104x1472'],['1024x768','1472x1104'],
 ['576x1024','864x1536'],['1024x576','1536x864']
])
export function officialImageOptions(model:string,size:string){
 if(!/^gpt-image-2(?:[.-]|$)/i.test(model))return {size}
 return {size:presets.get(size)??size,quality:'high',output_format:'png'}
}
