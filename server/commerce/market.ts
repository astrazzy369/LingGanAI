import type {Env} from '../../src/worker/env'
import {defaultPolicy,isModulePolicy} from '../../shared/module-access'
import {emptyMarket,validMarket} from '../../shared/market-access'
import {AuthError} from '../auth/errors'
import {samples} from './samples.mjs'

export async function market(env:Env){
 const {results}=await env.DB.prepare("SELECT key,value_json,version FROM system_settings WHERE key IN ('membership_catalog','membership_modules')").all<{key:string;value_json:string;version:number}>()
 const row=results.find(r=>r.key==='membership_catalog'),settings=results.find(r=>r.key==='membership_modules')
 const policy=settings?JSON.parse(settings.value_json):defaultPolicy
 const value=row?JSON.parse(row.value_json):emptyMarket()
 if(!isModulePolicy(policy)||!validMarket(value))throw new AuthError(503,'MARKET_UNAVAILABLE','用户权限配置不可用')
 return {value,policy,modulesVersion:settings?.version??0,version:row?.version??0}
}
export async function adminCatalog(env:Env){
 const [settings,models,gallery,skills]=await Promise.all([market(env),
  env.DB.prepare(`SELECT DISTINCT c.provider||'|'||x.model_id AS id,x.model_id AS title,c.provider AS category
    FROM generation_mappings x JOIN generation_keys c ON c.user_id=x.user_id AND c.version=x.credential_version
    WHERE c.status!='deleted' ORDER BY category,title`).all(),
  env.DB.prepare('SELECT id,title,category,price FROM gallery_templates ORDER BY category,title').all(),
  env.DB.prepare("SELECT id,title,category FROM commerce_playbooks WHERE kind='skill' AND shared=1 ORDER BY category,title").all()])
 return {...settings,models:models.results,gallery:gallery.results,skills:[...samples.filter(s=>s.kind==='skill').map(({id,title,category})=>({id,title,category})),...skills.results]}
}