import sharp from 'sharp'
import {randomUUID,createHash} from 'node:crypto'
import {convertBoard} from '../server/commerce/gallery-board.mjs'
import {seal} from '../shared/gallery-preview.ts'

import {readFile} from 'node:fs/promises'
import {homePhotos} from './home-photos.mjs'

import gallery from './gallery-media.json' with {type:'json'}

// Entries share the workflow index. Ranking is independent of graph order.
export async function prepareGalleryMedia(bucket){
 const rows=[]
 for(const [i,{title,category}] of examples.entries()){
  const {file:name,sha256,rank}=gallery[i]
  const bytes=await readFile(new URL('../media/gallery/'+name,import.meta.url))
  if(createHash('sha256').update(bytes).digest('hex')!==sha256)throw Error('画廊示例校验失败 '+name)
  const file=sha256+'.webp',variants={}
  await bucket.put('gallery/'+file,bytes,{httpMetadata:{contentType:'image/webp'}})
  // The canvas reads a lossless PNG rendition for WebP inputs (gallery-board.mjs).
  await bucket.put('gallery/'+file+'.png',await sharp(bytes).png().toBuffer(),{httpMetadata:{contentType:'image/png'}})
  for(const [kind,width] of [['thumb',320],['large',720]]){
   const image=await sharp(bytes).resize(width).webp({quality:86}).toBuffer()
   const {encrypted,ticket}=await seal(image)
   await bucket.put('gallery-preview/v1/'+ticket.id,encrypted)
   variants[kind]=ticket
  }
  rows.push({title,category,file,variants,rank,size:bytes.length,description:'AI 示例图 · '+examples[i].hint})
 }
 return rows
}

// Chinese instructions stay on the board. Video nodes also include a
// structured English reference script for the MiniMax execution path.
const examples=[
 {title:'一件珠宝，两种主视觉',category:'珠宝饰品',hint:'换入一张珠宝图，分别尝试深色和浅色背景。',shots:[
  ['深底主视觉','以深绿色哑光纸作背景，珠宝居中略倾，保留原有切面、镶嵌数目和金属颜色。'],
  ['浅底主视觉','在米白素面上从斜上方拍同一件珠宝，主体靠下，上方留白，保留原有镶嵌与佩戴结构。']]},
 {title:'从试穿到街拍',category:'服装穿搭',hint:'先确认试穿效果，再将结果作为街拍参考。',chain:true,shots:[
  ['试穿展示','让一位成年模特在试衣镜旁自然站立，展示参考服装的正面剪裁和长度，款式与颜色以参考为准。'],
  ['街拍展示','沿用试穿图的人物和穿搭，改为路边放慢脚步的侧前方抓拍，手臂自然摆动，衣服正面清楚可见。']]},
 {title:'从一句话到产品海报',category:'商品摄影',hint:'改写简报，替换产品图，再生成预留标题的海报。',brief:'面向喜欢简洁设计的顾客做一张新品海报，暖色几何纸片衬托瓶身，顶部留白。',shots:[
  ['产品海报','按照简报布置画面，保留参考商品的轮廓、标识和材质。只做画面，不添加宣传文字或虚构标识。']]},
 {title:'同款商品切换场景',category:'家居生活',hint:'两个输出都直接连接同一商品图。',shots:[
  ['书房','把图中这只杯子放在书桌一侧，背景为书架局部，杯口和手柄无遮挡，保持原色和形状。'],
  ['早餐桌','把同一只杯子放在早餐桌上，桌面旁露出一小角餐盘，略俯拍，保持杯子原色、比例与手柄。']]},
 {title:'同款外套，两种日常姿势',category:'服装穿搭',hint:'请使用单人穿搭图。两个节点可以独立生成。',shots:[
  ['停步','保留人物所穿外套的面料、衣长和扣位。人物刚在路口停步，一脚在前，双臂自然垂下。'],
  ['侧身','同一位穿着原外套的人侧身等车，空手轻触另一侧袖口，衣襟仍清楚可见。保留外套原色、扣位和长度。']]},
 {title:'桃子剖面与整果',category:'食饮生鲜',hint:'用同时拍到整果和切面的照片，可以减少对果肉的猜测。',shots:[
  ['剖面近景','近拍参考中切开的桃子，保留果肉色泽、桃核和切面纹理，盘沿仅作背景。'],
  ['整果展示','以图中完整的桃子为主体，拍出果皮绒毛和原有色差，背景为朴素的餐桌。']]},
 {title:'一双鞋的主图与细节',category:'鞋靴箱包',hint:'上传同一双鞋的清晰侧面图。',shots:[
  ['鞋款主图','浅色平面上并排展示一双参考款鞋，完整保留鞋型、配色、鞋带和鞋底厚度。'],
  ['缝线细节','靠近鞋面与鞋底衔接处拍局部，着重显示参考图中能看到的拼接和缝线，保留原有材质。']]},
 {title:'收纳用品大小对照',category:'家居生活',hint:'使用大小两款同框的照片，保留相对比例。',shots:[
  ['正面对照','将大小两个收纳筐并排放在同一平面，底部对齐，从正前方拍摄。依据参考保留尺寸差别，不添加数字。'],
  ['俯视对照','沿用两款收纳筐的大小关系，俯拍开口与边缘，两个筐之间稍留间隔，保持材质与纹理。']]},
 {title:'一瓶精华的介绍',category:'美妆护肤',hint:'先做瓶身图，随后根据实际成图写产品介绍。',shots:[
  ['精华瓶展示','单瓶精华摆在浅色台面，瓶身朝前，保留标签、瓶盖和液体可见颜色。']],
  caption:'请用一句标题和两句正文描述照片中精华瓶的外观和包装细节。不要推断成分、规格、价格或功效。'},
 {title:'项链轻摆视频',category:'珠宝饰品',hint:'上传悬挂中的项链，吊坠轻摆后停稳。',video:[
  'A hanging pendant swings a short distance to one side and gently settles. The camera holds a close view.',
  'The pendant, bail and chain hanging under tension.',
  'Keep the original stone, setting and chain attachment in view.',
  'The chain hangs from the same support. With the last of its momentum the pendant traces a shallow arc, returns a shorter distance and settles under the clasp. A small reflection travels along the rim. The framing stays still.']},
 {title:'手持贝果视频',category:'食饮生鲜',hint:'使用手中拿着贝果的照片，轻微调整手腕。',video:[
  'One hand holds a bagel close to the camera. The wrist tips slightly and rests, with a small handheld drift.',
  'The bagel and the hand already holding it.',
  'Preserve the grip, the central opening, crust and visible toppings.',
  'The wrist eases forward with a small tilt. The bagel and fingers move together as one unit, then pause. A slight shift of the handheld camera reveals a little more of the background before the view steadies.']},
 {title:'开衫自然转身视频',category:'服装穿搭',hint:'用单人半身穿搭图，让肩膀带动身体小幅转向。',video:[
  'The adult model wearing the cardigan shifts weight and turns slightly to one side, then pauses in a relaxed pose.',
  'The adult model and the cardigan in the reference.',
  'Maintain the original knit texture, neckline, buttons and visible layers.',
  'The model shifts weight onto the near foot. The shoulders turn slightly and the torso follows, keeping the front of the cardigan in view. The sleeves settle just after the turn. The handheld camera makes a small framing correction and comes to rest.']}
]
const node=(k,t,x,y,mi=-1,txt='',params={})=>({k,t,x,y,mi,txt,content:'',original:mi,w:360,h:480,settings:{params}})
export function makeDoc(i,files){
 const {title,shots=[],hint,video,chain,brief,caption}=examples[i]
 const media=[files[i]],nodes=[node('image','替换为自己的参考图',0,0,0)],edges=[]
 if(brief)nodes.push(node('text','产品简报',0,570,-1,brief))
 for(const [j,[name,prompt]] of shots.entries()){
  const source=chain?j:0
  edges.push([source,nodes.length])
  if(brief)edges.push([1,nodes.length])
  nodes.push(node('image',name,490*(source+1),chain?0:j*720,-1,prompt,{ratio:'3:4',resolution:'1K'}))
 }
 if(caption){
  edges.push([1,nodes.length])
  nodes.push(node('text','配图介绍',980,0,-1,caption))
 }
 if(video){
  const [summary,subject,retention_analysis,action]=video
  const clip=node('video',title,490,0,-1,summary,{ratio:'3:4',resolution:'480p',duration:5})
  clip.h3Script=JSON.stringify({subject_definitions:'<Picture 1> '+subject,summary,retention_analysis,
   detailed_description:'[Shot 1] '+action,overall_soundscape:'N/A',non_diegetic_music:'N/A'})
  edges.push([0,nodes.length])
  nodes.push(clip)
 }
 return {media,nodes,edges,notes:[{x:0,y:-240,text:'社区示例 · '+hint+' 请替换示意图，核对模型后手动运行。'}]}
}
export async function seedExamples(bucket){
 const rows=await prepareGalleryMedia(bucket),notes=[]
 for(const [i,{title,slug,brief,filename,sha256}] of homePhotos.entries()){
   const bytes=await readFile(new URL('../media/home-photos/'+filename,import.meta.url))
   if(createHash('sha256').update(bytes).digest('hex')!==sha256)throw Error('首页示例图片校验失败 '+filename)
   const id=randomUUID(),key='inspiration-templates/'+id+'/'+randomUUID(),contentType='image/jpeg'
   await bucket.put(key,bytes,{httpMetadata:{contentType}})
   notes.push({id,key,slug,title,brief,order:i+1,media:[{key,contentType,size:bytes.length,filename}]})
 }
 return db=>{
  const now=Date.now(),author=randomUUID()
  const run=(sql,...args)=>db.prepare(sql).run(...args)
  // A disabled attribution record cannot log in, has no secrets or privileges.
  run("INSERT INTO users(id,email,password_hash,status,created_at,updated_at,member_plan) VALUES(?,'examples@community.invalid','!','disabled',?,?,'basic')",author,now,now)
  const files=rows.map(r=>r.file)
  for(const r of rows){
   run("INSERT INTO gallery_files VALUES(?,?,'image')",r.file,r.size)
   run("INSERT INTO gallery_previews(file,state,updated,variants) VALUES(?,'ready',?,?)",r.file,now,JSON.stringify(r.variants))
  }
  rows.forEach(({file:cover,title,category,rank,description},i)=>{
   const doc=makeDoc(i,files)
   const item={id:randomUUID().replaceAll('-',''),title,category,description,cover,price:0,status:'live',featured:1,rank,revision:1,doc,updated:now,editor:author}
   const {blocked,board}=convertBoard(item)
   if(blocked.length||!board.nodes.length)throw Error(title+' '+blocked.join(','))
   run('INSERT INTO gallery_templates VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',...Object.values({...item,doc:JSON.stringify(doc)}))
   run('INSERT INTO gallery_versions VALUES(?,1,?,?,?)',item.id,JSON.stringify(item),author,now)
   for(const f of doc.media)run('INSERT INTO gallery_refs VALUES(?,?)',item.id,f)
  })
  for(const n of notes){
   run("INSERT INTO inspiration_templates(id,name,category_id,platform,media_json,featured,sort_order,status,title,body,created_by,created_at,updated_at) VALUES(?,?,?,'xiaohongshu',?,1,?,'published',?,?,?,?,?)",n.id,n.title,n.slug,JSON.stringify(n.media),n.order,n.title,n.brief,author,now,now)
   run("INSERT INTO inspiration_template_media(object_key,template_id,status,created_at,updated_at) VALUES(?,?,'active',?,?)",n.key,n.id,now,now)
  }
 }
}

