import {AuthError} from '../auth/errors'
export const analysisFields=['subject','composition','lighting','colorPalette','style','camera','visibleText','uncertainties'] as const
export function validateAnalysis(data:unknown):Record<string,string>{
 const fail=()=>new AuthError(502,'INVALID_MODEL_OUTPUT','识图结果字段或长度不正确，未保存为成功')
 if(!data||typeof data!=='object'||Array.isArray(data))throw fail()
 const raw=data as Record<string,unknown>
 if(typeof raw.subject!=='string'||!/[\p{L}\p{N}]/u.test(raw.subject))throw fail()
 if(/data\s*:\s*[^;,\s]{1,80}\s*;\s*base64\s*,/i.test(JSON.stringify(raw)))throw new AuthError(502,'UNSAFE_PROVIDER_RESPONSE','识图输出包含编码文件内容，已阻止保存')
 const result:Record<string,string>={}
 for(const field of analysisFields){
  const value=raw[field]
  const text=typeof value==='string'?value.trim():Array.isArray(value)?value.filter(x=>typeof x==='string').join('；').trim():''
  result[field]=text||(field==='visibleText'?'':'未知')
 }
 return result
}
