export function estimateCost(table:Record<string,number>,base:string,purpose:string,size?:number,seconds?:number){
 if(purpose==='image_generation'||purpose==='image_edit'){
  return table[base+'|'+purpose]??table[base]??table[purpose]
 }
 if(purpose==='video'&&size&&seconds){
  const exact=table[base+'|'+size+'p'+seconds+'s']
  if(exact!=null)return exact
 }
 return table[base]??table[purpose]
}
// No generic fallback for channels settled at the administrator's confirmed price.
// Called with yuan in the editor and micro-yuan on the server.
export function needsModelPrice(m:{provider?:string;purpose:string;modelId:string},prices:Record<string,number>){
 if(m.provider!=='openai')return false
 const base=m.provider+'|'+m.modelId
 if(prices[base]>0||m.purpose.startsWith('image_')&&prices[base+'|'+m.purpose]>0)return false
 return m.purpose!=='video'||!Object.keys(prices).some(k=>k.startsWith(base+'|')&&/^\d{3,4}p[1-5]s$/.test(k.slice(base.length+1))&&prices[k]>0)
}
