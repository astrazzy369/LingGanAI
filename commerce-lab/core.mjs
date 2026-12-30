export const types = ['image','detail','poster','note','live','movie']
export const labels = { image:'商品主图', detail:'商品详情页', poster:'宣传海报', note:'小红书笔记', live:'Live 实况图', movie:'宣传视频' }
export const unit = ['张','屏','张','篇','张','条']
export const roles = ['正面','场景','细节','佩戴','包装','搭配','特写','侧面','背面']
export const scenes = ['冬季上新','日常种草','活动促销']
export const colors = ['森林绿','玫瑰粉','暖杏色','雾霾蓝']
export const shots=['纯色主图','氛围场景','局部特写','使用场景','静物陈列','侧光质感','俯拍平铺','斜向构图','窗边自然光']
export const designs=['封面','图文分栏','细节','比例','场景','参数表','经典']
export const sizes={'3:4':'1152x1536','1:1':'1536x1536','4:3':'1536x1152','9:16':'864x1536','16:9':'1536x864'}
export const defaults = () => ({
  name:'珍珠项链', sku:'A-01', facts:'单珠吊坠直径 8 mm · 链长 42 cm', price:'',
  engine:'local',strategy:'sheet',shots:[],quality:'hd',autoCheck:false,design:'smart',scene:0, style:0, ratio:'3:4', mode:'sample', counts:[5,6,2,1,3,1],
  sources:[], mapping:[], liveSlots:[1,2,3], seconds:3, confirmed:false
})
export const ids = c => types.flatMap((t,i)=>Array.from({length:c.counts[i]},(_,j)=>t+'-'+(j+1)))
export const kind = id=>id.split('-')[0]
export const index = id=>Number(id.split('-')[1])
export const active=(p,id)=>p.slots[id]?.versions[p.slots[id].current]
export function check(ok,message='参数不正确',code=400) {
  if(!ok) throw Object.assign(new Error(message),{code})
}
export function validate(c,draft=false) {
  check(c && [c.name,c.sku,c.price,c.facts].every(s=>typeof s==='string'&&s.length<=160))
  check(draft || c.name.trim() && c.sku.trim(),'请填写商品名称和款号')
  check(['3:4','1:1','9:16','4:3'].includes(c.ratio)&&[1,2,3].includes(c.seconds))
  check(typeof c.confirmed==='boolean'&&Number.isInteger(c.style)&&Number.isInteger(c.scene))
  check(colors[c.style]&&scenes[c.scene]&&['sample','full'].includes(c.mode))
  check(Array.isArray(c.sources)&&c.sources.length<=9&&Array.isArray(c.mapping)&&c.mapping.length<=9)
  check(c.mapping.every(i=>i==null||Number.isInteger(i)&&i>=0&&i<c.sources.length),'实拍与位置不匹配')
  check(Array.isArray(c.counts)&&c.counts.length===6&&c.counts.every((n,i)=>Number.isInteger(n)&&n>=0&&n<=[9,9,2,1,9,1][i]))
  check(['smart','classic',undefined].includes(c.design)&&['hd','standard',undefined].includes(c.quality))
  check(c.autoCheck===undefined||typeof c.autoCheck==='boolean')
  check(c.shots===undefined||Array.isArray(c.shots)&&c.shots.length<=9&&c.shots.every(x=>x==null||shots.includes(x)))
  if(c.identity)check(['category','appearance','material','highlights','protect'].every(k=>typeof c.identity[k]==='string'&&c.identity[k].length<=160),'商品特征不完整')
  check(Array.isArray(c.liveSlots)&&c.liveSlots.length<=9)
}
export const projectIds=p=>[...ids(p.config),...Object.keys(p.branches||{})]
export const derived=id=>['detail','poster','live','movie'].includes(kind(id))
export const movements=['缓慢推进','缓慢拉远','向左平移','向右平移','定格']
export const videoSizes=['480p','704p','720p','768p','928p','1080p','1088p','1440p','2160p']
export const transitions=['直切','淡入淡出']
export const sourceLimit=p=>p.config.counts[0]||p.config.sources.length
export function checkPhotos(p,list,length){
 check(Array.isArray(list)&&list.length===length&&length>0&&length<=9,'请为每个位置连接一张底图')
 for(const n of list){
   check(Number.isInteger(n)&&n>=1&&n<=sourceLimit(p),'请选择本项目的可用图片')
   if(p.config.counts[0]){
     const v=active(p,'image-'+n)
     check(v?.file&&v.decision!=='rejected','关联主图未完成或已排除')
   }
 }
}
export function renderedPhotos(p,id){
 const v=active(p,id)
 return v?.photos||p.branches?.[id]?.step?.photos||inputs(p,id).map(index)
}
export const proposed=(p,id)=>p.wiring?.[id]??renderedPhotos(p,id)
export function defaultClips(p,id){
 const v=active(p,id)
 return renderedPhotos(p,id).map((photo,i)=>({
   photo,seconds:v?.durations?.[i]??[2,3,3,2][i]??3,
   move:v?.clips?.[i]?.move??movements[0],caption:v?.clips?.[i]?.caption??'',emphasis:v?.clips?.[i]?.emphasis??'',narration:v?.clips?.[i]?.narration??'',
   transition:v?.clips?.[i]?.transition??transitions[0],...(v?.clips?.[i]?.ai?{ai:{...v.clips[i].ai}}:{})
 }))
}
export const speakers={melo:'AI 女声 · 自然',soft:'瑶瑶女声 · 温柔种草',explain:'康康男声 · 专业讲解',promo:'慧慧女声 · 促销口播'}
export const aspects=['3:4','9:16','1:1','16:9']
export const frameSize=(w,a='3:4')=>a==='1:1'?[w,w]:a==='16:9'?[w*16/9,w]:[w,a==='9:16'?w*16/9:w*4/3]
export const fonts=['Microsoft YaHei','SimSun','KaiTi','Arial']
export const blankBrand=()=>({name:'',logo:'',color:'#be2441',font:fonts[0],intro:'',outro:'',slogan:''})
export function validateBrand(b){
 check(b&&[b.name,b.intro,b.outro,b.slogan].every(x=>typeof x==='string'&&x.length<=36)&&fonts.includes(b.font)&&/^#[0-9a-f]{6}$/i.test(b.color)&&typeof b.logo==='string'&&(!b.logo||/^[0-9a-f-]{36}\.logo\.png$/.test(b.logo)),'请检查品牌资料')
}
export const dialogueLanguages=['普通话','粤语','英语','日语','韩语']
export const dialogueTones=['自然分享','亲切讲解','轻快活泼','沉稳专业']
export function dialogueFields(v){
 const {dialogue='',language='普通话',tone='自然分享'}=v
 check(typeof dialogue==='string'&&[...dialogue].length<=60&&dialogueLanguages.includes(language)&&dialogueTones.includes(tone),'请核对台词、语言和语气')
 return dialogue.trim()?{dialogue,language,tone}:{}
}
export function dialoguePrompt(v){
 const {dialogue,language,tone}=dialogueFields(v)
 return dialogue?'\n生成同步原声。用'+language+'、'+tone+'的口吻，准确说出以下台词：'+JSON.stringify(dialogue.trim())+'。可见的说话人需要对口型，无人镜头使用旁白。省略配乐和字幕，不加新角色。':''
}
export const naturalAudio='\nInclude synchronized natural scene audio and subtle action sounds. Do not add background music or unsolicited speech.'
export const soundtrack=()=>({soundMode:'original',originalGain:100,width:540,aspect:'3:4',speaker:'melo',captionStyle:'classic',size:25,position:'bottom',outline:2,animation:'none',accent:'#ffda6c',font:fonts[0],voice:false,speed:100,voiceGain:90,music:'off',musicGain:28,duck:true})
export const musicTitles={off:'关闭',morning:'朝露 · 轻快木琴',velvet:'丝绒 · 慢拍琴声',pulse:'漫步 · 律动节拍',upload:'我的音乐'}
export const movieEdit=(p,id)=>({clips:defaultClips(p,id),coverIndex:active(p,id).coverIndex??0,mix:{...soundtrack(),...active(p,id).mix}})
export function validateMovie(p,edit){
 if(edit?.mix!==undefined){
   const a=edit.mix
   check(a&&[540,810,1080,1440].includes(a.width)&&typeof a.voice==='boolean'&&typeof a.duck==='boolean','请选择有效导出尺寸和声音设置')
   check([a.voiceGain,a.musicGain].every(x=>Number.isInteger(x)&&x>=0&&x<=100)&&Number.isInteger(a.speed)&&a.speed>=80&&a.speed<=130,'请检查音量或语速')
      const s={...soundtrack(),...a}
   check(['original','silent','upload'].includes(s.soundMode)&&Number.isInteger(s.originalGain)&&s.originalGain>=0&&s.originalGain<=100,'请检查原声音量')
   if(s.soundMode==='upload')check(typeof a.voiceTrack==='string'&&/^[a-f0-9]{64}$/.test(a.voiceTrack),'请先上传配音')
   check(aspects.includes(s.aspect)&&typeof s.speaker==='string'&&Object.hasOwn(speakers,s.speaker),'音色或画幅不可用')
   check(fonts.includes(s.font)&&['classic','bold','clean'].includes(s.captionStyle)&&['bottom','middle','top'].includes(s.position)&&['none','rise','fade'].includes(s.animation)&&/^#[a-f0-9]{6}$/i.test(s.accent),'字幕样式无效')
   check(Number.isInteger(s.size)&&s.size>=16&&s.size<=40&&Number.isInteger(s.outline)&&s.outline>=0&&s.outline<=5,'请检查字幕大小')
   if(s.brand)validateBrand(s.brand)
   check(typeof a.music==='string'&&Object.hasOwn(musicTitles,a.music),'请选择有效音乐')
   if(a.music==='upload')check(typeof a.track==='string'&&/^[a-f0-9]{64}$/.test(a.track),'请先导入音乐')
 }
 const clips=edit?.clips
 check(Array.isArray(clips)&&clips.length>=1&&clips.length<=9,'宣传片支持 1 到 9 个镜头')
 checkPhotos(p,clips.map(c=>c?.photo),clips.length)
 check(Number.isInteger(edit.coverIndex)&&edit.coverIndex>=0&&edit.coverIndex<clips.length,'请选择封面镜头')
 for(const clip of clips){
   check(Number.isInteger(clip.seconds)&&clip.seconds>=1&&clip.seconds<=5,'每镜 1 到 5 秒')
   if(clip.ai!=null){
     const a=clip.ai
     dialogueFields(a)
     check((['wenxi','wuxi'].includes(a.model)||typeof a.model==='string'&&/^[a-f0-9]{64}$/.test(a.model))&&typeof a.resolution==='string'&&/^[1-9]\d{2,3}p$/.test(a.resolution),'请选择支持的模型和分辨率')
     check(a.seconds==null||Number.isInteger(a.seconds)&&a.seconds>=1&&a.seconds<=600,'请核对源片时长')
     check(typeof a.direction==='string'&&a.direction.length<=120&&Number.isInteger(a.take)&&a.take>=1&&a.take<=999,'请核对镜头动作与候选编号')
     check(Number.isInteger(a.offset)&&a.offset>=0&&a.offset+clip.seconds<=(a.seconds??5),'截取范围应在源片内')
   }
   check(movements.includes(clip.move)&&transitions.includes(clip.transition),'运镜或转场不可用')
   check(clip.emphasis===undefined||typeof clip.emphasis==='string'&&clip.emphasis.length<=30,'高亮词最多 30 字')
   check(clip.narration===undefined||typeof clip.narration==='string'&&clip.narration.length<=60,'每镜旁白最多 60 字')
   check(typeof clip.caption==='string'&&[...clip.caption].length<=30,'字幕最多 30 字')
 }
}
export function plan(p, scope, target, edit) {
  const c=p.config
  validate(c)
  check(c.confirmed,'请先核对商品资料和图片使用权')
  const [n,,, ,l]=c.counts
  const all=projectIds(p)
  check(all.length,'至少选择一类成品')
  if(!c.sources.length&&c.name!=='珍珠项链')check(!all.some(k=>kind(k)!=='note'),'请先上传该商品的实拍图')
  const needsSource=c.counts.some((x,i)=>x&&![0,3].includes(i))
  if(needsSource&&!n) check(c.sources.length,'没有主图，请上传实拍作为底图')
  check(l===0||(c.liveSlots.length===l&&new Set(c.liveSlots).size===l&&c.liveSlots.every(i=>Number.isInteger(i)&&i>0&&i<=(n||c.sources.length))),'请为每张 Live 指定不同来源')
  if(scope==='relink'){
    check(Array.isArray(edit)&&edit.length&&new Set(edit).size===edit.length,'请勾选需要更新的成品')
    for(const id of edit){
      check(all.includes(id)&&derived(id)&&active(p,id),'可更新已有的图文版面、实况样片和视频')
      checkPhotos(p,proposed(p,id),renderedPhotos(p,id).length)
    }
    return {scope,list:edit,edit,estimate:{fen:0},total:{fen:0,points:0}}
  }
  if(scope==='design'){
    const list=all.filter(id=>kind(id)==='detail'&&active(p,id))
    check(list.length,'请先完成详情页')
    return {scope,list,estimate:{fen:0},total:{fen:0,points:0}}
  }
  check(['sample','rest','full','redo','edit','sync','resume'].includes(scope))
  let list=all.filter(id=>!active(p,id)&&!p.branches?.[id]?.step)
  if(scope==='sample'){
    check(n&&!active(p,'image-1'),'当前无需再制作样稿')
    list=['image-1']
  }else if(scope==='redo'||scope==='edit'||scope==='sync'){
    check(all.includes(target)&&active(p,target),'找不到原成品')
    if(p.branches?.[target])check(scope!=='redo','副本请使用本地编辑或更新底图')
    if(scope==='sync'){
      check(derived(target),'请选择关联成品')
      checkPhotos(p,proposed(p,target),renderedPhotos(p,target).length)
    }
    if(scope==='edit'&&kind(target)==='movie'&&edit?.clips)validateMovie(p,edit)
    if(scope==='edit'&&p.wiring?.[target])check(false,'请先在画布确认或还原底图变更')
    if(scope==='edit')check(kind(target)!=='image'&&edit&&typeof edit==='object')
    list=[target]
  }else if(scope==='rest')check(active(p,'image-1'),'请先确认样稿')
  check(list.length,'这些位置已经完成，无需重复制作')
  const price=items=>{
    const count=k=>items.filter(x=>kind(x)===k).length
    const copy=Number(items.some(x=>['note','poster','detail'].includes(kind(x)))&&(!p.copyReady||scope==='redo'&&kind(target)==='note'))
    return {images:count('image'),copy,live:count('live'),fen:count('image')*20+count('live')*50+5*copy,points:6*copy}
  }
  const estimate=(scope==='edit'||scope==='sync'&&kind(target)!=='live')?price([]):price(list)
  return {scope,list,target,edit,estimate,total:scope==='sample'?price(all):estimate}
}
export function inputs(p,id,photo=active(p,id)?.layout?.photo) {
  const {counts,liveSlots,sources}=p.config
  const n=counts[0]||sources.length, i=index(id)-1
  let a=({image:[],detail:[[2,1,3,4,2,5][i]||i+1],poster:[2],note:[],live:[liveSlots[i]],movie:[1,2,3,5]})[kind(id)]
  if(kind(id)==='detail'&&photo!=null){check(Number.isInteger(photo)&&photo>0&&photo<=n,'详情图位无效');a=[photo]}
  if(kind(id)!=='detail'&&active(p,id)?.photos)a=active(p,id).photos
  return a.map(k=>Math.min(k,n)).map(k=>counts[0]?'image-'+k:'source-'+k)
}
export function stale(p,id) {
  return !!p.wiring?.[id]||Object.entries(active(p,id)?.refs||{}).some(([key,file])=>active(p,key)?.file!==file)
}
export const yuan=fen=>'¥ '+(fen/100).toFixed(2)
export const titleOf=id=>id==='analyze'?'商品智能分析':kind(id)==='inspect'?'主图 '+index(id)+' 一致性检查':labels[kind(id)]+' '+(index(id)>100?'副本 '+(index(id)-100):String(index(id)).padStart(2,'0'))
export const asText=v=>[v.title,v.body,v.tags].join('\n\n')
