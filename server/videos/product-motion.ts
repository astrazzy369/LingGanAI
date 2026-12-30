import {generatedStrategy} from '../image-analyses/product'
import type {D1Database} from '@cloudflare/workers-types'
import {parseSubject,type Subject} from '../../src/shared/shot-settings'
import {isScene,strategyFeature,type Strategy} from '../../src/shared/product-creation'
import {PromptRepository} from '../prompts/repository'
import {parseStrategy} from '../prompts/product-strategy'
import {AuthError} from '../auth/errors'
import {h3Variable} from '../prompts/h3'

// Match by generated asset, never by the active draft or the first batch member.
export async function productMotion(db:D1Database,user:string,source:string,manual?:Subject,defaultVersion?:string){
 let subject=manual,versionId:string|undefined
 if(!subject){
  const row=await generatedStrategy(db,user,source)
  if(!row?.choice&&!row?.subject)return
  const [parent,child='']=row.subject?.split(' / ')??[]
  const {category,item}=row.choice?JSON.parse(row.choice):{category:parent,item:child}
  subject=parseSubject({category,item})
  versionId=row.version
 }
 if(subject.category==='通用商品'&&!subject.item)return
 const version=await new PromptRepository(db).version(strategyFeature,versionId??defaultVersion)
 const rules=parseStrategy(version.body)
 if(!rules.catalog[subject.category]?.enabled)throw new AuthError(400,'INVALID_PRODUCT_STRATEGY','该商品类目已停用，请重新选择')
 return {subject,version:version.id,directive:liveProtection(rules,subject)}
}

export function liveProtection(rules:Strategy,subject:Subject){
 if(isScene(subject)||subject.category==='通用商品'&&!subject.item)return ''
 const emphasis=[rules.protection[subject.category],subject.category!=='其他商品'&&rules.protection[subject.item]].filter(Boolean).join('。')
 return h3Variable('direction','以起始图为准固定款式、形状、件数与组成，只做指定的小动作。注意以下细节 '+emphasis)
}
