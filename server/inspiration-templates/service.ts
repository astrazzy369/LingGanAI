import {enqueueDisplay} from '../assets/auto-preview'
import {categories as productCategories} from '../../src/shared/product-creation'
import {databaseNowMs} from '../http/sql-time'
import type {D1PreparedStatement} from '@cloudflare/workers-types'
import type {Env} from '../../src/worker/env'
import {validSessionSql} from '../auth/repository'
import {inlineCover,readPicture,previewResponse} from '../assets/preview'
import {AssetService} from '../assets/service'
import {BusinessRepository} from '../business/repository'
import {keys,string,version} from '../business/schema'
import {AuthError} from '../auth/errors'
import {type TemplateRow,type Media,type Origin,missing,conflict,invalid,integer,templateInput} from './schema'
import {assertSession,copyPublicMedia,queueMediaCleanup} from './storage'
type CardState={favorite:number|null;viewed_at:number|null}
type Note=Awaited<ReturnType<InspirationTemplates['personal']>>
type Source={origin:'public';template:TemplateRow;media:Media[]}|{origin:'personal';note:Pick<Note,'id'|'name'|'kind'|'data'|'createdAt'|'version'>;entry:string|null}
type PageRow=CardState & {category_name:string|null} & (
 {origin:'public'} & TemplateRow |
 {origin:'personal';id:string;name:string;platform:string;created_at:number;version:number;data_json:string;entry:string|null}
)
export class InspirationTemplates {
 constructor(readonly env:Env,readonly userId:string,readonly sessionId:string,readonly admin=false){}
 get db(){return this.env.DB}
 async audited(statement:D1PreparedStatement,action:string,id:string,metadata:Record<string,unknown>){const now=Date.now(),result=await this.db.batch([statement,this.db.prepare('INSERT INTO admin_audit_logs(id,admin_user_id,action,target_id,metadata_json,created_at,expires_at) SELECT ?,?,?,?,?,?,? WHERE changes()=1').bind(crypto.randomUUID(),this.userId,action,id,JSON.stringify(metadata),now,now+180*86400000)]);return result[0]!}
 guard(){return validSessionSql(this.admin)}
 args(){return [this.sessionId,this.userId,Date.now()] as const}
 async row(id:string,admin=this.admin){const r=await this.db.prepare("SELECT * FROM inspiration_templates WHERE id=? AND status"+(admin?"!='deleted'":"='published'")).bind(id).first<TemplateRow>();if(!r)throw missing();return r}
 async canAddTitles(){
  return !!await this.db.prepare('SELECT 1 FROM template_maintainers WHERE user_id=? AND enabled=1').bind(this.userId).first()
 }
 async categories(){const rows=await this.db.prepare('SELECT id,name,sort_order AS sortOrder,enabled,version FROM inspiration_categories'+(this.admin?'':' WHERE enabled=1')+' ORDER BY sort_order,id').all<any>();return {items:rows.results.map(r=>({...r,enabled:Boolean(r.enabled)}))}}
 async categorySave(input:Record<string,unknown>,id?:string){keys(input,['name','sortOrder','enabled','expectedVersion']);const old=id?await this.db.prepare('SELECT * FROM inspiration_categories WHERE id=?').bind(id).first<any>():null;if(id&&!old)throw missing();const name=string(input.name??old?.name,100,true),sort=integer(input.sortOrder,old?.sort_order??0),enabled=input.enabled??Boolean(old?.enabled??true);if(!id||!old||name!==old.name||!Object.hasOwn(productCategories,name))throw invalid('请使用统一商品类目，不能新增或重命名一级类目')
  if(typeof enabled!=='boolean')throw invalid();const now=Date.now();const statement=this.db.prepare('UPDATE inspiration_categories SET name=?,sort_order=?,enabled=?,version=version+1,updated_at=? WHERE id=? AND version=? AND '+this.guard()).bind(name,sort,+enabled,now,id,version(input.expectedVersion),...this.args());const result=await this.audited(statement,'inspiration_category_updated',id,{enabled,sortOrder:sort});if(result.meta.changes!==1){await assertSession(this.env,this.userId,this.sessionId,true);throw conflict()}return (await this.categories()).items.find(c=>c.id===id)}
 async personal(id:string){const p=await new BusinessRepository(this.db,this.userId).get('inspiration-posts',id);if(p.deletedAt)throw missing();return p}
 async card(id:string,origin:Origin,detail=false,admin=this.admin):Promise<any>{
  const state=await this.db.prepare('SELECT favorite,viewed_at FROM inspiration_user_state WHERE user_id=? AND origin=? AND template_id=?').bind(this.userId,origin,id).first<CardState>()
  let source:Source
  if(origin==='personal'){
   const note=await this.personal(id)
   const imported=await this.db.prepare('SELECT entry FROM inspiration_imports WHERE user_id=? AND post_id=?').bind(this.userId,id).first<{entry:string}>()
   source={origin,note,entry:imported?.entry??null}
  }else{
   const template=await this.row(id,admin)
   source={origin,template,media:JSON.parse(template.media_json)}
  }
  const categoryId=source.origin==='personal'?source.note.data.category:source.template.category_id
  const category=categoryId?await this.db.prepare('SELECT name FROM inspiration_categories WHERE id=?').bind(categoryId).first<{name:string}>():null
  return (await this.cards([{source,state,categoryName:category?.name??null}],detail,admin))[0]
 }
 private async cards(rows:{source:Source;state:CardState|null;categoryName:string|null}[],detail:boolean,admin:boolean,withCovers=false,coverOnly=false){
  const ids=rows.flatMap(({source})=>source.origin==='personal'?(source.note.data.assetIds as string[]??[]):[])
  // Public lists need just the first available cover. Detail, administration
  // and task creation still check every original independently.
  const media=rows.flatMap(({source})=>source.origin==='public'?
   (coverOnly?[source.media]:source.media.map(file=>[file])):[])
  const present=new Set<Media>()
  // One bounded pool per request. Keep results in catalog order even if HEAD finishes out of order.
  let next=0
  const check=async()=>{
   while(next<media.length){
    for(const image of media[next++]!){
     if(await this.env.MEDIA.head(image.key)){present.add(image);break}
    }
   }
  }
  const [availableIds]=await Promise.all([
   new AssetService(this.env,this.userId).availablePictures(ids),
   Promise.all(Array.from({length:Math.min(6,media.length)},check))
  ])
  const cards=rows.map(({source,state,categoryName})=>{
   const {origin}=source
   let base:any,images:{index:number;url:string|null;available:boolean}[]
   if(source.origin==='personal'){
    const p=source.note,id=p.id,entry=source.entry
    const ids=p.data.assetIds as string[]??[],external=p.data.imageUrls as string[]??[]
    images=ids.map((assetId,index)=>{
     const available=availableIds.has(assetId)
     return {index,url:available?'/api/v1/assets/'+encodeURIComponent(assetId)+'/download?inline=1':null,available}
    })
    base={id,origin,...(entry!==null?{importEntry:entry,importedAt:p.createdAt,isPublic:false,...(detail?{author:p.data.author??''}:{})}:{}),name:p.name,platform:p.kind,categoryId:p.data.category??null,tags:[],imageCount:Math.max(ids.length,external.length),version:p.version,favorite:state?.favorite===null||state?.favorite===undefined?Boolean(p.data.favorite):Boolean(state.favorite),viewedAt:state?.viewed_at??null,canFullNote:p.kind==='xiaohongshu'&&Boolean(String(p.data.body??'').trim())&&images.length>0&&external.length<=ids.length&&images.every(i=>i.available),title:p.data.title??'',body:p.data.body??'',topics:p.data.topics??[],sourceUrl:p.data.sourceUrl??'',featured:false,sortOrder:0,createdAt:p.createdAt}
   }else{
    const r=source.template,id=r.id,media=source.media
    images=media.map((image,index)=>{
     const available=present.has(image)
     return {index,url:available?'/api/v1/'+(admin?'admin/':'')+'inspiration-templates/'+id+'/images/'+index+'?version='+r.version:null,available}
    })
    base={id,origin,name:r.name,platform:r.platform,categoryId:r.category_id,tags:JSON.parse(r.tags_json),imageCount:media.length,version:r.version,favorite:Boolean(state?.favorite),viewedAt:state?.viewed_at??null,canFullNote:r.platform==='xiaohongshu'&&Boolean(r.body.trim())&&images.length>0&&(coverOnly?images[0]!.available:images.every(i=>i.available)),title:r.title,body:r.body,topics:JSON.parse(r.topics_json),sourceUrl:r.source_url,featured:Boolean(r.featured),sortOrder:r.sort_order,createdAt:r.created_at,...(!admin?{owned:r.created_by===this.userId}:{}),...(admin?{status:r.status,sourceAssetIds:JSON.parse(r.source_asset_ids_json),assetIds:JSON.parse(r.source_asset_ids_json)}:{})}
   }
   return {...base,categoryName,imageUrl:images.find(i=>i.available)?.url??null,available:images.some(i=>i.available),...(detail||admin?{images}:{})}
  })
  if(withCovers){
   const sources=new Map<number,string>()
   await Promise.all(rows.slice(0,5).map(async({source},index)=>{
    const card=cards[index]
    if(!card.available)return
    if(source.origin==='public'){
     const file=source.media.find(m=>present.has(m))
     if(file)card.previewData=await inlineCover(this.env,file.key,file.size).catch(()=>undefined)
    }else{
     const first=(source.note.data.assetIds as string[]??[]).find(id=>availableIds.has(id))
     const file=first&&availableIds.get(first)
     if(file&&file.content_type.startsWith('image/')){
      const [object,data]=await Promise.all([
       this.env.MEDIA.head(file.object_key).catch(()=>null),
       inlineCover(this.env,file.object_key,file.file_size).catch(()=>undefined)
      ])
      if(data&&object?.size===file.file_size){card.previewData=data;sources.set(index,file.id)}
     }
    }
   }))
   // Revalidate after asynchronous storage reads. Never return a stale private cover.
   const checks=cards.slice(0,5).flatMap((c,i)=>c.previewData?[[c.origin,c.id,c.version,sources.get(i)]]:[])
   if(checks.length){
    const valid=await this.db.prepare(`SELECT count(*) AS n FROM json_each(?) j
     WHERE (json_extract(j.value,'$[0]')='public' AND EXISTS(
      SELECT 1 FROM inspiration_templates t WHERE t.id=json_extract(j.value,'$[1]') AND t.version=json_extract(j.value,'$[2]') AND t.status='published'))
     OR (json_extract(j.value,'$[0]')='personal' AND EXISTS(
      SELECT 1 FROM inspiration_posts p WHERE p.user_id=? AND p.id=json_extract(j.value,'$[1]') AND p.version=json_extract(j.value,'$[2]') AND p.deleted_at IS NULL
       AND EXISTS (SELECT 1 FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id
        WHERE a.id=json_extract(j.value,'$[3]') AND a.user_id=p.user_id AND a.status='active' AND g.status='active' AND min(a.expires_at,g.expires_at)>?)))`)
     .bind(JSON.stringify(checks),this.userId,Date.now()).first<number>('n')
    if(valid!==checks.length)for(const c of cards)delete c.previewData
   }
  }
  return cards
 }
 async collection(url:URL){
  const p=url.searchParams,tab=p.get('tab')??'featured',platform=p.get('platform')??'',category=p.get('categoryId')??'',q=p.get('q')??'',sort=p.get('sort')??'recommended',limit=integer(Number(p.get('limit')??20),20,1,50),offset=integer(Number(p.get('offset')??0),0,0,100000),publicOnly=p.get('publicOnly')==='1'
  if(!['featured','favorites','recent','imported'].includes(tab)||platform&&!['xiaohongshu','instagram','pinterest'].includes(platform)||!['recommended','newest','oldest'].includes(sort)||q.length>200)throw invalid()
  const status=p.get('status')??'';if(this.admin&&status&&!['draft','published'].includes(status))throw invalid()
  const args:unknown[]=[this.userId]
  const publicStatus=this.admin?"t.status!='deleted'":"t.status='published'"
  let union=`SELECT t.id,'public' AS origin,t.name,t.platform,t.category_id,t.tags_json,t.title,t.body,t.created_at,t.sort_order,t.featured,COALESCE(s.favorite,0) AS favorite,s.viewed_at FROM inspiration_templates t LEFT JOIN inspiration_user_state s ON s.user_id=? AND s.origin='public' AND s.template_id=t.id WHERE ${publicStatus}`
  if(tab==='imported')union+=' AND 0'
  if(this.admin&&status){union+=' AND t.status=?';args.push(status)}
  if(publicOnly)union+=' AND t.featured=1'
  if(!this.admin&&!publicOnly){union+=` UNION ALL SELECT p.id,'personal' AS origin,p.name,p.kind AS platform,json_extract(p.data_json,'$.category') AS category_id,'[]' AS tags_json,COALESCE(json_extract(p.data_json,'$.title'),'') AS title,COALESCE(json_extract(p.data_json,'$.body'),'') AS body,p.created_at,0 AS sort_order,0 AS featured,COALESCE(s.favorite,json_extract(p.data_json,'$.favorite'),0) AS favorite,s.viewed_at FROM inspiration_posts p LEFT JOIN inspiration_user_state s ON s.user_id=p.user_id AND s.origin='personal' AND s.template_id=p.id WHERE p.user_id=? AND p.deleted_at IS NULL`
   if(tab==='imported')union+=' AND EXISTS(SELECT 1 FROM inspiration_imports i WHERE i.post_id=p.id AND i.user_id=p.user_id)'
   if(tab==='featured')union+=' AND NOT EXISTS(SELECT 1 FROM inspiration_imports i WHERE i.post_id=p.id AND i.user_id=p.user_id) AND NOT EXISTS(SELECT 1 FROM inspiration_template_uses u WHERE u.source_id=p.id AND u.user_id=p.user_id)'
   args.push(this.userId)}
  let where='1';if(platform){where+=' AND platform=?';args.push(platform)}if(category){where+=' AND category_id=?';args.push(category)}if(q){where+=" AND INSTR(LOWER(name||' '||tags_json||' '||title||' '||body),LOWER(?))>0";args.push(q)}if(tab==='favorites')where+=' AND favorite=1';if(tab==='recent')where+=' AND viewed_at IS NOT NULL'
  const sql=`WITH catalog AS (${union}) SELECT * FROM catalog AS page WHERE ${where}`
  // Stable per shuffle across pages. Interleave categories before slicing the result.
  const shuffle=p.get('shuffle')==='1'&&tab==='featured'&&!category&&sort==='recommended'&&!this.admin
  const seed=shuffle?Number(await this.db.prepare('SELECT seed FROM gallery_order WHERE id=1').first('seed')):0
  const key=`substr(page.id,${1+seed%32})||page.id COLLATE BINARY ${seed%2?'DESC':'ASC'},page.id`
  const ranked=shuffle?`SELECT page.*,row_number() OVER(PARTITION BY category_id ORDER BY ${key}) AS round_no FROM (${sql}) page`:sql
  const order=shuffle?'page.round_no,'+key:tab==='recent'?'page.viewed_at DESC,page.id':sort==='oldest'?'page.created_at ASC,page.id':sort==='newest'?'page.created_at DESC,page.id':'page.featured DESC,page.sort_order,page.created_at DESC,page.id'
  const count=await this.db.prepare(`SELECT COUNT(*) AS total FROM (${sql})`).bind(...args).first<{total:number}>()
  // Project full fields only after filtering & pagination. No per-card D1 round trips.
  const rows=await this.db.prepare(`WITH page AS (SELECT * FROM (${ranked}) page ORDER BY ${order} LIMIT ? OFFSET ?)
   SELECT page.*,c.name AS category_name,t.media_json,t.source_asset_ids_json,t.topics_json,
    t.source_url,t.status,t.created_by,coalesce(t.version,p.version) AS version,p.data_json,i.entry
   FROM page
   LEFT JOIN inspiration_categories c ON c.id=page.category_id
   LEFT JOIN inspiration_templates t ON page.origin='public' AND t.id=page.id AND ${publicStatus}
   LEFT JOIN inspiration_posts p ON page.origin='personal' AND p.id=page.id AND p.user_id=? AND p.deleted_at IS NULL
   LEFT JOIN inspiration_imports i ON i.post_id=p.id AND i.user_id=p.user_id
   ORDER BY ${order}`)
   .bind(...args,limit,offset,this.userId).all<PageRow>()
  const items=await this.cards(rows.results.map(r=>{
   const source:Source=r.origin==='public'
    ? {origin:r.origin,template:r,media:JSON.parse(r.media_json)}
    : {origin:r.origin,entry:r.entry,note:{id:r.id,name:r.name,kind:r.platform,version:r.version,createdAt:r.created_at,data:JSON.parse(r.data_json)}}
   return {source,state:r,categoryName:r.category_name}
  }),false,this.admin,!this.admin&&offset===0&&p.get("covers")==="1",!this.admin)
  const importedCount=this.admin||publicOnly?undefined:await this.db.prepare('SELECT COUNT(*) AS n FROM inspiration_imports i JOIN inspiration_posts p ON p.id=i.post_id AND p.user_id=i.user_id WHERE i.user_id=? AND p.deleted_at IS NULL').bind(this.userId).first<number>('n')
  return {items,importedCount,nextOffset:(count?.total??0)>offset+limit?offset+limit:null,total:count?.total??0}
 }
 async classify(id:string,input:Record<string,unknown>){
  keys(input,['expectedVersion','categoryId'])
  const expected=version(input.expectedVersion)
  const category=input.categoryId===null?null:string(input.categoryId,100,true)
  const result=await this.db.prepare(`UPDATE inspiration_posts
   SET data_json=json_patch(data_json,json_object('category',?)),updated_at=?,version=version+1
   WHERE id=? AND user_id=? AND deleted_at IS NULL AND version=?
    AND EXISTS(SELECT 1 FROM inspiration_imports WHERE post_id=? AND user_id=?)
    AND (? IS NULL OR EXISTS(SELECT 1 FROM inspiration_categories WHERE id=? AND enabled=1))
    AND ${this.guard()}`)
   .bind(category,Date.now(),id,this.userId,expected,id,this.userId,category,category,...this.args()).run()
  if(result.meta.changes!==1){
   await assertSession(this.env,this.userId,this.sessionId)
   const note=await this.personal(id)
   if(note.version!==expected)throw conflict()
   throw invalid('请选择可用的笔记和类目')
  }
  return {categoryId:category,version:expected+1}
 }
 async state(id:string,origin:Origin,kind:'favorite'|'view',favorite?:boolean){await this.card(id,origin);const now=Date.now(),column=kind==='favorite'?'favorite':'viewed_at',value=kind==='favorite'?+favorite!:now;const r=await this.db.prepare(`INSERT INTO inspiration_user_state(user_id,origin,template_id,${column},updated_at${kind==='favorite'?',favorite_at':''}) SELECT ?,?,?,?,?${kind==='favorite'?',?':''} WHERE ${this.guard()} AND ${origin==='public'?"EXISTS(SELECT 1 FROM inspiration_templates WHERE id=? AND status='published')":"EXISTS(SELECT 1 FROM inspiration_posts WHERE id=? AND user_id=? AND deleted_at IS NULL)"} ON CONFLICT(user_id,origin,template_id) DO UPDATE SET ${column}=excluded.${column},updated_at=excluded.updated_at${kind==='favorite'?',favorite_at=CASE WHEN excluded.favorite=0 THEN NULL ELSE COALESCE(inspiration_user_state.favorite_at,excluded.favorite_at) END':''}`).bind(this.userId,origin,id,value,now,...(kind==='favorite'?[favorite?now:null]:[]),...this.args(),id,...(origin==='personal'?[this.userId]:[])).run();if(r.meta.changes!==1){await assertSession(this.env,this.userId,this.sessionId);throw missing()}return kind==='favorite'?{favorite}:{viewedAt:now}}
 async publishImport(input:Record<string,unknown>){
  if(!this.admin)throw new AuthError(403,'FORBIDDEN','仅管理员可批量上架')
  keys(input,['postId','expectedVersion','categoryId','indexes'])
  const postId=string(input.postId,100,true),expected=version(input.expectedVersion)
  const p=await this.personal(postId)
  if(p.version!==expected)throw conflict()
  if(!await this.db.prepare('SELECT 1 FROM inspiration_imports WHERE post_id=? AND user_id=?').bind(postId,this.userId).first())throw missing()
  const ids=p.data.assetIds as string[]??[],indexes=input.indexes
  if(!Array.isArray(indexes)||!indexes.length||indexes.length>9||indexes.some((n,i)=>!Number.isSafeInteger(n)||n<0||n>=ids.length||(i>0&&n<=indexes[i-1])))throw invalid('请按原顺序选择 1 至 9 张有效原图')
  const assetIds=indexes.map(i=>ids[i])
  if(await this.existingImport(assetIds))return {duplicate:true}
  const card=await this.save({title:p.data.title||p.name,body:p.data.body??'',topics:p.data.topics??[],tags:[],platform:p.kind,categoryId:input.categoryId,assetIds},undefined,true,{postId,expected})
  return {id:card.id,duplicate:false}
 }
 private existingImport(ids:string[]){
  return this.db.prepare("SELECT 1 FROM inspiration_templates WHERE created_by=? AND status='published' AND source_asset_ids_json=?").bind(this.userId,JSON.stringify(ids)).first()
 }
 async save(input:Record<string,unknown>,id?:string,fromGallery=false,source?:{postId:string;expected:number}){
  if(!this.admin)throw new AuthError(403,'FORBIDDEN','仅管理员可发布或编辑精选模板')
  const old=id?await this.row(id,!fromGallery):undefined
  if(fromGallery){
   if(old&&old.status!=='published')throw missing()
   keys(input,['platform','categoryId','title','body','tags','topics','assetIds','expectedVersion'])
   const title=string(input.title,Infinity,true)
   if(!old||input.assetIds!==undefined){
    const ids=input.assetIds
    if(!Array.isArray(ids)||ids.length<1||ids.length>9||new Set(ids.map(i=>string(i,100,true))).size!==ids.length)throw invalid('请选择 1 至 9 张不同的图片')
   }
   input={...input,title,name:Array.from(title).slice(0,100).join(''),status:'published'}
  }
  const data=templateInput(input,old);id??=crypto.randomUUID()
  if(fromGallery&&!data.categoryId)throw invalid('请选择风格类目')
  // Recheck the administrator role at commit, after any asynchronous media copies.
  const ownedEdit=fromGallery&&!!old
  let publishGuard=validSessionSql(true)+(ownedEdit?" AND status='published'":'')
  const publishArgs=[...this.args()]
  // The source can change while public media are copied. Check again atomically at insert.
  if(source){
   publishGuard+=` AND EXISTS(SELECT 1 FROM inspiration_posts p JOIN inspiration_imports i ON i.post_id=p.id AND i.user_id=p.user_id WHERE p.id=? AND p.user_id=? AND p.version=? AND p.deleted_at IS NULL)
    AND NOT EXISTS(SELECT 1 FROM inspiration_templates WHERE created_by=? AND status='published' AND source_asset_ids_json=?)`
   publishArgs.push(source.postId,this.userId,source.expected,this.userId,JSON.stringify(data.assetIds))
  }
  if(data.categoryId&&data.categoryId!==old?.category_id&&!await this.db.prepare('SELECT 1 FROM inspiration_categories WHERE id=? AND enabled=1').bind(data.categoryId).first())throw invalid('分类不存在或已停用')
  const oldMedia=JSON.parse(old?.media_json??'[]') as Media[],same=Boolean(old)&&JSON.stringify(data.assetIds)===old!.source_asset_ids_json&&oldMedia.length===data.assetIds.length
  let media=oldMedia,created:Media[]=[]
  // Drafts also snapshot files so they remain editable after private upload retention expires.
  if(!same){created=await copyPublicMedia(this.env,this.userId,id,data.assetIds);media=created}
  try{
   for(const m of media)if(!await this.env.MEDIA.head(m.key))throw new AuthError(410,'ASSET_UNAVAILABLE','模板文件缺失，请重新上传')
   const now=Date.now(),values=[data.name,data.platform,data.categoryId,JSON.stringify(data.tags),JSON.stringify(data.assetIds),JSON.stringify(media),+data.featured,data.sortOrder,data.status,data.title,data.body,JSON.stringify(data.topics),data.sourceUrl]
   const sourceGuard=same?'1':`NOT EXISTS(SELECT 1 FROM json_each(?) ref WHERE NOT EXISTS(SELECT 1 FROM assets a JOIN asset_groups g ON g.id=a.asset_group_id AND g.user_id=a.user_id WHERE a.id=ref.value AND a.user_id=? AND a.status='active' AND g.status='active' AND a.expires_at>MAX(?,${databaseNowMs}) AND g.expires_at>MAX(?,${databaseNowMs})))`,sourceArgs=same?[]:[JSON.stringify(data.assetIds),this.userId,now,now]
   const statement=old?this.db.prepare(`UPDATE inspiration_templates SET name=?,platform=?,category_id=?,tags_json=?,source_asset_ids_json=?,media_json=?,featured=?,sort_order=?,status=?,title=?,body=?,topics_json=?,source_url=?,version=version+1,updated_at=? WHERE id=? AND version=? AND status!='deleted' AND ${publishGuard} AND ${sourceGuard}`).bind(...values,now,id,version(input.expectedVersion),...publishArgs,...sourceArgs):this.db.prepare(`INSERT INTO inspiration_templates(name,platform,category_id,tags_json,source_asset_ids_json,media_json,featured,sort_order,status,title,body,topics_json,source_url,id,created_by,created_at,updated_at) SELECT ${Array(17).fill('?').join(',')} WHERE ${publishGuard} AND ${sourceGuard}`).bind(...values,id,this.userId,now,now,...publishArgs,...sourceArgs)
   const result=await this.audited(statement,old?'inspiration_template_updated':'inspiration_template_created',id,{status:data.status,featured:data.featured,imageCount:media.length})
   if(result.meta.changes!==1){await assertSession(this.env,this.userId,this.sessionId,this.admin);if(source&&await this.existingImport(data.assetIds))throw new AuthError(409,'DUPLICATE_IMPORT','相同图片已上架');if(!same){const sourceAssets=new AssetService(this.env,this.userId);for(const assetId of data.assetIds)if(!sourceAssets.public(await sourceAssets.row(assetId)).available)throw new AuthError(410,'ASSET_UNAVAILABLE','原始上传已过期，请重新上传')}throw conflict()}
   for(const m of media)await this.db.prepare("UPDATE inspiration_template_media SET status='active',updated_at=? WHERE object_key=? AND EXISTS(SELECT 1 FROM inspiration_templates t,json_each(t.media_json) m WHERE t.status!='deleted' AND json_extract(m.value,'$.key')=inspiration_template_media.object_key)").bind(now,m.key).run()
   if(!same)await queueMediaCleanup(this.env,[...oldMedia,...created])
   if(data.status==='published')await enqueueDisplay(this.env,'template',id)
   return this.card(id,'public',true,!fromGallery)
  }catch(error){await queueMediaCleanup(this.env,created);throw error}
 }
 async remove(id:string,expected:number){
  if(!this.admin)throw new AuthError(403,'FORBIDDEN','仅管理员可删除精选模板')
  const row=await this.row(id)
  const statement=this.db.prepare("UPDATE inspiration_templates SET status='deleted',version=version+1,updated_at=? WHERE id=? AND version=? AND status!='deleted' AND "+validSessionSql(true)).bind(Date.now(),id,expected,...this.args())
  const r=await this.audited(statement,'inspiration_template_deleted',id,{version:expected+1,actor:'admin'})
  if(r.meta.changes!==1){
   await assertSession(this.env,this.userId,this.sessionId,this.admin)
   throw conflict()
  }
  await queueMediaCleanup(this.env,JSON.parse(row.media_json))
  return {deleted:true,version:expected+1}
 }
 async image(id:string,index:number,expected:number,small=false,known:string|null=null){const row=await this.row(id,this.admin);if(row.version!==expected)throw conflict();const media=(JSON.parse(row.media_json) as Media[])[index];if(!media)throw missing();const {object,preview}=await readPicture(this.env,media.key,media.contentType,media.size,small,known);if(!object)throw missing();try{const latest=await this.row(id,this.admin);if(latest.version!==expected)throw conflict();await assertSession(this.env,this.userId,this.sessionId,this.admin)}catch(e){await object.body.cancel().catch(()=>{});throw e}return previewResponse(new Response(object.body as unknown as BodyInit,{headers:{'Content-Type':preview?object.httpMetadata!.contentType!:media.contentType,'Content-Length':String(object.size),'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Content-Security-Policy':"default-src 'none'; sandbox"}}),preview?object.etag:undefined,known)}
}

