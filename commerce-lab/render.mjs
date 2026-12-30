import {dialogueFields} from './core.mjs'
import {renderInput,noteVersion} from './render-input.mjs'
import {createCanvas,loadImage} from '@napi-rs/canvas'
import {readFile, writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {compose} from './timeline.mjs'
import {derived,proposed,defaultClips,validateMovie,checkPhotos} from './core.mjs'
import {detailCanvas,normalizeLayers} from './detail.mjs'
import {kind,index,inputs,active,scenes,check,designs,sizes} from './core.mjs'
const processMedia=promisify(execFile)
const palette=[['#213d33','#94aa92'],['#9c6061','#f2c9bd'],['#956a48','#ebcfab'],['#3d5169','#a3c3ce'],['#ceb999','#fff9f0']]
const fileName=ext=>randomUUID()+'.'+ext
async function jpeg(dir,c,preview=false) {
 if(preview)return 'data:image/jpeg;base64,'+(await c.encode('jpeg',94)).toString('base64')
 const name=fileName('jpg')
 await writeFile(join(dir,name),await c.encode('jpeg',94))
 return name
}
function drawFit(ctx,img,x,y,w,h,zoom=1,dy=0) {
 const fit=Math.min(w/img.width,h/img.height)*zoom
 ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip()
 ctx.drawImage(img,x+(w-img.width*fit)/2,y+(h-img.height*fit)/2+dy,img.width*fit,img.height*fit)
 ctx.restore()
}
export async function upload(dir,data){
 check(typeof data==='string'&&/^data:image\/(jpeg|png|webp);base64,/.test(data),'请上传 JPG、PNG 或 WebP')
 const bytes=Buffer.from(data.split(',')[1],'base64')
 check(bytes.length<=8*1024*1024,'单张不能超过 8 MB')
 const img=await loadImage(bytes)
 check(img.width>0&&img.height>0&&img.width*img.height<=32000000,'图片尺寸超限')
 const s=Math.min(1,2400/Math.max(img.width,img.height))
 const c=createCanvas(Math.round(img.width*s),Math.round(img.height*s))
 const ctx=c.getContext('2d')
 ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(img,0,0,c.width,c.height)
 return jpeg(dir,c)
}
export async function product(dir,c,i,v=0) {
 const w=900,h=({'3:4':1200,'1:1':900,'9:16':1600,'4:3':675})[c.ratio]
 const canvas=createCanvas(w,h),g=canvas.getContext('2d')
 const [a,b]=palette[v?(c.style+v)%4:([4,c.style,2,1,4][i]??c.style)]
 const grad=g.createLinearGradient(0,0,w,h);grad.addColorStop(0,b);grad.addColorStop(1,a)
 g.fillStyle=grad;g.fillRect(0,0,w,h)
 g.save();g.rotate(-.48);g.filter='blur(34px)'
 for(const offset of [200,640,780]){g.fillStyle='#ffffff47';g.fillRect(-900,offset,2000,offset===640?50:245)}
 g.restore()
 if(c.sources.length){
   const f=c.sources[c.mapping[i]??(i%c.sources.length)]||c.sources[0]
   const image=await loadImage(join(dir,f))
   const m=i===0&&!v?0:Math.min(w,h)*(.04+.025*((i+v)%4))
   g.shadowBlur=40;g.shadowColor='#3f230e50';g.shadowOffsetY=18
   drawFit(g,image,m,m,w-2*m,h-2*m)
 }else{
   g.translate(w*.5,h*.59)
   const s=Math.min(w,h)/900*(i===2?1.65:i===4?.72:1)
   g.scale(s,s);g.rotate([-.07,.14,-.22,.28,0][i]||0)
   if(i===4){g.fillStyle='#354c45';g.shadowColor='#44362855';g.shadowBlur=45;g.fillRect(-430,-580,860,870);g.fillStyle='#f3ebda';g.fillRect(-408,-558,816,826)}
   g.shadowColor='#40220166';g.shadowBlur=8;g.shadowOffsetY=8;g.shadowOffsetX=5
   for(const d of [-1,1]){
     for(let k=0;k<160;k++){
       const x=d*(k*6-0.02*k*k),y=-k*3.6-k*k*.073
       g.beginPath();g.ellipse(x,y,6,3.2,d*(-.5-.017*k),0,Math.PI*2);g.lineWidth=2.4
       g.strokeStyle=k%2?'#bf8b42':'#ffedac';g.stroke()
     }
   }
   g.strokeStyle='#b7813e';g.lineWidth=7;g.beginPath();g.ellipse(0,7,13,25,0,0,Math.PI*2);g.stroke()
   g.shadowBlur=28;g.shadowOffsetY=24;g.shadowOffsetX=15
   const pearl=g.createRadialGradient(-28,71,2,0,103,86)
   ;['#ffffff','#fffbf1','#ece4d5','#d2bfa8','#f3e8db'].forEach((t,n)=>pearl.addColorStop(n/4,t))
   g.fillStyle=pearl;g.beginPath();g.ellipse(0,105,76,85,0,0,Math.PI*2);g.fill()
   g.shadowColor='transparent';g.fillStyle='#c69651';g.beginPath();g.ellipse(0,23,23,7,0,0,Math.PI*2);g.fill()
   g.fillStyle='#fffe';g.beginPath();g.ellipse(-27,66,12,9,-.45,0,Math.PI*2);g.fill()
 }
 return jpeg(dir,canvas)
}
const text=(s,n=160)=>{check(typeof s==='string'&&s.length<=n,'文字超长或格式不正确');return s}
const between=(v,min,max)=>{check(Number.isFinite(v)&&v>=min&&v<=max,'超出允许范围');return v}
async function layout(dir,file,t,square) {
 const h=square?750:1000,canvas=createCanvas(750,h),g=canvas.getContext('2d')
 g.fillStyle=t.dark?'#23392f':'#f9f5ed';g.fillRect(0,0,750,h)
 const a=await loadImage(join(dir,file))
 const base=square?495:720
 drawFit(g,a,0,0,750,base,t.zoom,t.offset)
 g.fillStyle=t.dark?'#f8ead7':'#283a33'
 g.textAlign=t.align
 const x=t.align==='left'?45:375
 g.font='18px "Microsoft YaHei"';g.fillText(t.eyebrow,x,base+52,660)
 const lines=(str,size,y,max)=>{
   g.font=size+'px "Microsoft YaHei"'
   let l='',rows=[]
   for(const ch of str){if(ch==='\n'||g.measureText(l+ch).width>660){rows.push(l);l=''}if(ch!=='\n')l+=ch}
   rows.push(l)
   check(rows.length<=max,'版面文字超出安全区，请缩短或减小字号')
   rows.forEach((s,j)=>g.fillText(s,x,y+j*(size+4)))
   return rows.length
 }
 const cnt=lines(t.title,t.size,base+112,2)
 lines(t.body,23,base+170+(cnt-1)*(t.size+4),2)
 return jpeg(dir,canvas)
}
export async function longImage(dir,files) {
 const canvas=createCanvas(750,files.length*1000)
 for(const [i,f] of files.entries())canvas.getContext('2d').drawImage(await loadImage(join(dir,f)),0,1000*i)
 return jpeg(dir,canvas)
}
async function motion(dir,files,durations) {
 const argv=['-hide_banner','-loglevel','error','-filter_complex_threads','1']
 const fps=24, filters=[]
 files.forEach((f,i)=>{
   argv.push('-i',join(dir,f))
   const n=Math.round(durations[i]*fps)
   filters.push('['+i+':v]scale=1080:1440:force_original_aspect_ratio=decrease,pad=1080:1440:(ow-iw)/2:(oh-ih)/2:color=0xf5f1eb,zoompan=z=1+0.045*on/'+n+':x=iw/2-iw/zoom/2:y=ih/2-ih/zoom/2:d='+n+':s=540x720:fps=24,setsar=1[v'+i+']')
 })
 const name=fileName('mp4')
 filters.push(files.map((_,i)=>'[v'+i+']').join('')+'concat=n='+files.length+':v=1:a=0[out]')
 await processMedia('ffmpeg',[...argv,'-filter_complex',filters.join(';'),'-map','[out]','-threads','2','-pix_fmt','yuv420p','-an','-c:v','libx264','-preset','veryfast','-movflags','+faststart',join(dir,name)],{windowsHide:true,timeout:90000})
 return name
}
export async function render(dir,p,id,plan,cloud,preview=false) {
 const {k,i,c,old,n,edit,photos,files,v,name,scene,movie,link}=renderInput(p,id,plan,cloud)
 if(k==='image'){
   if(cloud?.image){
     const img=await loadImage(cloud.image)
     check(img.width>0&&img.height>0&&img.width*img.height<=32000000,'返回图片不可用')
     v.width=img.width;v.height=img.height
     if(c.strategy==='individual'&&c.quality==='hd'){
       v.requested=sizes[c.ratio]
       const [w,h]=v.requested.split('x').map(Number)
       if(img.width<w||img.height<h||Math.abs(img.width/img.height-w/h)>.015)v.sizeWarning='返回尺寸与请求不符，已保留原尺寸'
     }
     const canvas=createCanvas(img.width,img.height)
     canvas.getContext('2d').drawImage(img,0,0)
     v.file=await jpeg(dir,canvas)
   }else v.file=await product(dir,c,i,n)
 }
 else if(k==='note'){
   return noteVersion(p,id,plan,cloud)
 }else if(k==='poster'||k==='detail'){
   const square=k==='poster'&&(old?.square??p.branches?.[id]?.square??(i===1))
   if(k==='poster')v.square=square
   const data=edit||(cloud?.layout?{...(old?.layout||{}),...cloud.layout,eyebrow:scene+'   /   '+c.sku,size:38,align:'center',zoom:1,offset:0,dark:square,...(square&&c.price?{body:'活动价 ¥ '+c.price}:{}),...(k==='detail'&&i===5&&c.facts?{body:c.facts}:{})}:old?.layout)||{title:k==='poster'?name:([name,'设计灵感','细节展示','尺寸与比例','搭配参考','商品规格'][i]||name),body:k==='poster'&&c.price?'活动价 ¥ '+c.price:c.facts,eyebrow:scene+'   /   '+c.sku,size:40,align:'center',zoom:1,offset:0,dark:!!square}
   v.layout={title:text(data.title,70),body:text(data.body),eyebrow:text(data.eyebrow,48),size:between(data.size,24,48),align:data.align==='left'?'left':'center',zoom:between(data.zoom,.7,2),offset:between(data.offset,-100,100),dark:!!data.dark}
   if(k==='detail'){
     const smart=plan.scope==='design'||(c.design==='smart'&&!old&&plan.scope!=='flow')
     const template=plan.scope==='design'?designs[i%6]:data.template||old?.layout?.template||(smart?designs[i%6]:'经典')
     const photo=photos[0]
     const layers=normalizeLayers(data.layers)
     if(smart){
       v.layout.dark=[0,2,4].includes(i%6)
       v.layout.align=i%6===1?'left':'center'
       v.layout.eyebrow=String(i+1).padStart(2,'0')+'    /    '+scene+'    ·    '+c.sku
       if(!old&&!cloud?.layout){
         const a=c.identity
         v.layout.body=([a?.highlights,a?.appearance,a?.material,c.facts,a?.highlights,c.facts][i]||data.body)
       }
     }
     const price=data.price?text(data.price,15):''
     Object.assign(v.layout,{template,photo,price,layers,pan:between(data.pan??0,-240,240)})
     v.file=await jpeg(dir,await detailCanvas(join(dir,files[0]),v.layout,c,i),preview)
   }else v.file=await layout(dir,files[0],v.layout,square)
 }else{
   if(movie){
     const clips=edit?.clips||defaultClips(p,id).map((clip,j)=>({...clip,photo:photos[j],seconds:edit?.durations?.[j]??clip.seconds}))
     const coverIndex=edit?.coverIndex??old?.coverIndex??0
     const mix=edit?.mix??old?.mix
     validateMovie(p,{clips,coverIndex,mix})
     check(clips.length===files.length,'镜头与画面数量不匹配')
     const safe=clips.map(({seconds,move,transition,photo,caption,ai,narration,emphasis})=>({seconds,move,transition,photo,caption,emphasis:emphasis??'',narration:narration??'',...(ai?{ai:{...dialogueFields(ai),model:ai.model,resolution:ai.resolution,offset:ai.offset,take:ai.take,direction:ai.direction}}:{})}))
     const media=safe.map((shot,j)=>{
       if(!shot.ai)return files[j]
       check(cloud?.videos?.[j],'缺少已确认的 AI 源片')
       return cloud.videos[j]
     })
     return {...v,...await compose(dir,p.id,media,safe,mix,preview),mix,clips:safe,durations:safe.map(v=>v.seconds),coverIndex,cover:files[coverIndex]}
   }
   const d=edit?.durations||old?.durations||[c.seconds]
   check(Array.isArray(d)&&d.length===files.length)
   v.durations=d.map(t=>between(t,1,3))
   v.file=await motion(dir,files,v.durations)
   v.cover=files[0]
 }
 return v
}
