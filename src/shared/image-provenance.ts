export const c2paEngine='c2pa-web@0.17.3' as const
export type C2paStatus='valid_trusted'|'valid_untrusted'|'invalid'|'not_present'|'unsupported'|'error'
export interface C2paSummary{status:C2paStatus;engine:typeof c2paEngine;scope:'browser_local';validationState:'Trusted'|'Valid'|'Invalid'|'unknown';successCodes:string[];activeManifest:string;claimGenerator:string;signerOrganization:string;signerCommonName:string;signedAt:string;creationTypes:string[];actions:string[];ingredients:number;errorCodes:string[];warnings:string[];signature:'valid'|'invalid'|'unknown';contentBinding:'valid'|'invalid'|'unknown'}
export type ProviderStatus='not_run'|'running'|'completed'|'provider_unavailable'|'failed'|'unknown'
export interface ProviderResult{status:ProviderStatus;startedAt?:number;checkedAt?:number;errorCode?:string;likelihood?:string;modelVersion?:string;responseId?:string;signals?:Array<{type:'c2pa'|'synthid';outcome:string;validationState?:string;issuer?:string;model?:string;generatedAt?:string}>;c2pa?:Array<{outcome:string;creationTypes:string[];actions:string[];signerOrganization:string;signerCommonName:string;claimGenerator:string;signTime:string}>}
export type ProvenanceClassification='confirmed_provider_signal'|'high_ai_likelihood'|'possible_ai'|'no_supported_signal'|'inconclusive'|'invalid_provenance'
export interface ProvenanceReport{id:string;assetId:string;filename:string;contentType:string;sourceSha256:string;local:C2paSummary;openai:ProviderResult;google:ProviderResult;manual:{status:'not_checked'|'manual_official_check';result:'detected'|'not_detected'|'inconclusive'|null;checkedAt?:number};overall:ProvenanceClassification;version:number;createdAt:number;expiresAt:number}
const short=(v:unknown,max=240)=>typeof v==='string'?v.slice(0,max).replace(/[\x00-\x1f\x7f]/g,''):''
const list=(v:unknown,max=40)=>Array.isArray(v)?v.filter(x=>typeof x==='string').slice(0,max).map(x=>short(x,160)):[]
const object=(v:unknown):Record<string,any>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,any>:{}
export function emptyC2pa(status:C2paStatus):C2paSummary{return {status,engine:c2paEngine,scope:'browser_local',validationState:'unknown',successCodes:[],activeManifest:'',claimGenerator:'',signerOrganization:'',signerCommonName:'',signedAt:'',creationTypes:[],actions:[],ingredients:0,errorCodes:[],warnings:[],signature:'unknown',contentBinding:'unknown'}}
export function normalizeC2pa(value:unknown):C2paSummary{
 if(value===null)return emptyC2pa('not_present')
 const store=object(value),manifest=object(object(store.manifests)[store.active_manifest]),state=store.validation_state
 if(!store.active_manifest||!Object.keys(manifest).length&&!Object.hasOwn(object(store.manifests),store.active_manifest)||!['Invalid','Valid','Trusted'].includes(state))return emptyC2pa('error')
 const validation=object(object(store.validation_results).activeManifest),legacy=Array.isArray(store.validation_status)?store.validation_status:[],successCodes=[...new Set<string>((Array.isArray(validation.success)?validation.success:[]).map((v:unknown)=>short(object(v).code,160)).filter(Boolean))],warnings=[...(Array.isArray(validation.informational)?validation.informational:[]),...legacy].map((v:unknown)=>short(object(v).code,160)).filter(Boolean)
 const codes:string[]=[],stack:unknown[]=[store.validation_results];let nodes=0
 while(stack.length){if(++nodes>2000)return {...emptyC2pa('error'),errorCodes:['VALIDATION_RESULTS_TOO_COMPLEX']};const v=stack.pop();if(!v||typeof v!=='object')continue;if(Array.isArray(v)){stack.push(...v);continue}for(const [key,child] of Object.entries(v)){if(key==='failure'&&Array.isArray(child))for(const code of child.map(x=>short(object(x).code,160)).filter(Boolean))codes.push(code);else if(child&&typeof child==='object')stack.push(child)}}
 const signatureValid=successCodes.includes('claimSignature.validated'),bindingValid=successCodes.some(c=>/^assertion\.(dataHash|bmffHash|boxesHash)\.match$/.test(c)),trustOnly=codes.length>0&&codes.every(c=>['signingCredential.untrusted','timeStamp.untrusted'].includes(c)),legacyFatal=warnings.some(c=>/mismatch|malformed|revoked|outsideValidity|\.invalid/.test(c)),verifiedUntrusted=state==='Invalid'&&trustOnly&&signatureValid&&bindingValid&&!legacyFatal
 const invalid=state==='Invalid'&&!verifiedUntrusted||legacyFatal||codes.some(c=>!['signingCredential.untrusted','timeStamp.untrusted'].includes(c)),status=invalid?'invalid':state==='Trusted'&&!codes.length?'valid_trusted':'valid_untrusted',signature=object(manifest.signature_info),assertions=Array.isArray(manifest.assertions)?manifest.assertions:[],actions:string[]=[],creationTypes:string[]=[]
 for(const raw of assertions){const a=object(raw),data=object(a.data);if(/^c2pa\.actions/.test(a.label??''))for(const rawAction of Array.isArray(data.actions)?data.actions:[]){const action=object(rawAction);if(action.action)actions.push(short(action.action,160));if(action.digitalSourceType)creationTypes.push(short(action.digitalSourceType,160))}if(data.digitalSourceType)creationTypes.push(short(data.digitalSourceType,160))}
 const infos=Array.isArray(manifest.claim_generator_info)?manifest.claim_generator_info:[]
 return {...emptyC2pa(status),validationState:state,successCodes:successCodes.slice(0,40),activeManifest:short(store.active_manifest),claimGenerator:short(manifest.claim_generator)||short(object(infos[0]).name),signerOrganization:short(signature.issuer),signerCommonName:short(signature.common_name),signedAt:short(signature.time,60),creationTypes:[...new Set(creationTypes)].slice(0,40),actions:[...new Set(actions)].slice(0,40),ingredients:Math.min(1000,Array.isArray(manifest.ingredients)?manifest.ingredients.length:0),errorCodes:[...new Set(codes)].slice(0,40),warnings:[...new Set(warnings)].slice(0,40),signature:!invalid||signatureValid?'valid':codes.some(c=>/claimSignature\.(mismatch|invalid)/i.test(c))?'invalid':'unknown',contentBinding:codes.some(c=>/hash.*mismatch|binding.*invalid/i.test(c))?'invalid':!invalid||bindingValid?'valid':'unknown'}
}
export function parseLocalC2pa(value:unknown,legacy=false):C2paSummary{
 const v={...object(value)},keys=Object.keys(emptyC2pa('error'))
 if(legacy&&v.validationState===undefined){v.validationState='unknown';v.successCodes=[];if(v.status==='invalid'&&v.errorCodes?.every((c:string)=>c==='signingCredential.untrusted')){v.status='error';v.signature='unknown';v.errorCodes=['RECHECK_REQUIRED']}}
 if(Object.keys(v).length!==keys.length||Object.keys(v).some(k=>!keys.includes(k))||v.engine!==c2paEngine||v.scope!=='browser_local'||!['valid_trusted','valid_untrusted','invalid','not_present','unsupported','error'].includes(v.status)||!['valid','invalid','unknown'].includes(v.signature)||!['valid','invalid','unknown'].includes(v.contentBinding)||!Number.isInteger(v.ingredients)||v.ingredients<0||v.ingredients>1000)throw Error('本地验证摘要格式不正确')
 for(const k of ['activeManifest','claimGenerator','signerOrganization','signerCommonName','signedAt'])if(typeof v[k]!=='string'||v[k].length>240||/[\x00-\x1f\x7f]/.test(v[k]))throw Error('本地验证摘要字段不正确')
 if(!['Trusted','Valid','Invalid','unknown'].includes(v.validationState))throw Error('本地验证状态不正确')
 for(const k of ['creationTypes','actions','errorCodes','warnings','successCodes'])if(!Array.isArray(v[k])||v[k].length>40||v[k].some((s:unknown)=>typeof s!=='string'||s.length>160||/[\x00-\x1f\x7f]/.test(s)))throw Error('本地验证摘要列表不正确')
 if(v.status.startsWith('valid_')&&(v.signature!=='valid'||v.contentBinding!=='valid'))throw Error('本地验证状态不一致')
 return structuredClone(v) as C2paSummary
}
const ai=(s:string)=>['trainedAlgorithmicMedia','compositeWithTrainedAlgorithmicMedia','FULLY_GENAI_CREATION','PARTIALLY_GENAI_CREATION'].some(type=>s===type||s==='http://cv.iptc.org/newscodes/digitalsourcetype/'+type||s==='https://cv.iptc.org/newscodes/digitalsourcetype/'+type)
export function classifyProvenance(local:C2paSummary,openai?:ProviderResult,google?:ProviderResult):ProvenanceClassification{
 const signals=openai?.status==='completed'?openai.signals??[]:[],confirmed=signals.some(s=>s.outcome==='detected'&&(s.type==='synthid'||s.type==='c2pa'&&s.validationState==='trusted'))
 if(local.status==='invalid')return 'invalid_provenance'
 if(confirmed||local.status==='valid_trusted'&&local.creationTypes.some(ai))return 'confirmed_provider_signal'
 if(google?.status==='completed'&&['HIGH','VERY_HIGH'].includes(google.likelihood??''))return 'high_ai_likelihood'
 if(google?.status==='completed'&&google.likelihood==='MEDIUM'||local.creationTypes.some(ai)||signals.some(s=>s.outcome==='detected'))return 'possible_ai'
 if(['error','unsupported'].includes(local.status)||[openai,google].some(p=>p&&['failed','unknown','provider_unavailable','running'].includes(p.status)))return 'inconclusive'
 return 'no_supported_signal'
}
export const classificationLabels:Record<ProvenanceClassification,string>={confirmed_provider_signal:'已发现明确AI来源信号',high_ai_likelihood:'检测到较强AI生成特征',possible_ai:'可能包含AI生成或编辑',no_supported_signal:'未发现已运行检测支持的AI来源信号',inconclusive:'暂无法判断',invalid_provenance:'来源凭证验证失败'}
export const c2paLabels:Record<C2paStatus,string>={valid_trusted:'凭证有效且签名链受信任',valid_untrusted:'凭证有效，签名链未建立信任',invalid:'凭证验证失败',not_present:'未发现本地内嵌凭证',unsupported:'格式不支持',error:'本地检测失败'}
export const providerLabels:Record<ProviderStatus,string>={not_run:'未运行',running:'正在检测',completed:'已完成',provider_unavailable:'服务未配置或尚未开通',failed:'检测失败',unknown:'请求状态未知，请核对用量'}
export interface PendingDetectionItem{assetId:string;requestKey:string;reportId?:string;providers:Array<'openai'|'google'>}
export function parsePendingDetections(value:unknown):PendingDetectionItem[]{
 if(!Array.isArray(value)||value.length>100||value.some(v=>!v||typeof v!=='object'||Object.keys(v).some(k=>!['assetId','requestKey','reportId','providers'].includes(k))||typeof v.assetId!=='string'||!/^[A-Za-z0-9_-]{1,100}$/.test(v.assetId)||typeof v.requestKey!=='string'||!/^[a-f0-9-]{36}$/.test(v.requestKey)||v.reportId!==undefined&&(typeof v.reportId!=='string'||!/^[a-f0-9-]{36}$/.test(v.reportId))||!Array.isArray(v.providers)||v.providers.length>2||new Set(v.providers).size!==v.providers.length||v.providers.some((p:unknown)=>!['openai','google'].includes(p as string))))throw Error('未完成列表的检测方式不完整，请重新选择图片开始；已保存报告保留')
 return structuredClone(value)
}
