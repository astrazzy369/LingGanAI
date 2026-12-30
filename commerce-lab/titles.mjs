import {createCanvas,loadImage} from '@napi-rs/canvas'
import {join} from 'node:path'
export async function titleFrame(dir,clip,w,h,s,mark){
 const canvas=createCanvas(w,h),g=canvas.getContext('2d')
 const u=Math.min(w,h)/540,W=w/u,H=h/u
 g.scale(u,u)
 const b=s.brand
 const font=b?.font||s.font
 const color=s.accent
 if(clip.caption){
  const size=s.size+(s.captionStyle==='bold'?3:0)
  g.font='bold '+size+'px "'+font+'","Microsoft YaHei",sans-serif'
  const lines=[[]]
  const offset=clip.emphasis?clip.caption.indexOf(clip.emphasis):-1
  let pos=0,sum=0
  for(const char of clip.caption){
   const width=g.measureText(char).width
   if(sum+width>W*.86){lines.push([]);sum=0}
   lines.at(-1).push({char,width,on:offset>=0&&pos>=offset&&pos<offset+clip.emphasis.length})
   pos+=char.length;sum+=width
  }
  const line=size*1.32,box=lines.length*line
  const top=s.position==='middle'?(H-box)/2:s.position==='top'?H*.18:H*.92-box
  g.textBaseline='middle'
  if(s.captionStyle==='classic'){
   const grad=g.createLinearGradient(0,top-46,0,top+box+46)
   grad.addColorStop(0,'#10101800');grad.addColorStop(.45,'#090912a8');grad.addColorStop(1,'#09091200')
   g.save()
   const band=Math.min(W,Math.max(...lines.map(row=>row.reduce((n,c)=>n+c.width,0)))+210)
   g.beginPath();g.rect((W-band)/2,top-46,band,box+92);g.clip()
   g.fillStyle=grad;g.fillRect(0,top-46,W,box+92)
   g.globalCompositeOperation='destination-in'
   const edge=g.createLinearGradient((W-band)/2,0,(W+band)/2,0)
   edge.addColorStop(0,'transparent');edge.addColorStop(.18,'black');edge.addColorStop(.82,'black');edge.addColorStop(1,'transparent')
   g.fillStyle=edge;g.fillRect(0,top-46,W,box+92);g.restore()
  }
  for(const [i,row] of lines.entries()){
   const len=row.reduce((a,c)=>a+c.width,0)
   let x=(W-len)/2,y=top+line*(i+.5)
   if(s.captionStyle==='bold'){g.fillStyle='#141221d0';g.fillRect(x-12,y-line/2,len+24,line)}
   g.lineJoin='round';g.lineWidth=s.outline*2;g.strokeStyle='#000b'
   for(const {char,width,on} of row){
    if(s.outline)g.strokeText(char,x,y)
    g.fillStyle=on?color:'#ffffff';g.fillText(char,x,y);x+=width
   }
  }
 }
 if(b){
  const text=[b.name,mark||b.slogan].filter(Boolean)
  if(text.length||b.logo){
   const brandFont=i=>(i?'16px':'bold 21px')+' "'+font+'","Microsoft YaHei",sans-serif'
   const textWidth=Math.max(0,...text.map((t,i)=>{g.font=brandFont(i);return g.measureText(t).width}))
   const width=Math.min(428,W-36,Math.ceil(textWidth)+(b.logo?72:16)+14)
   g.fillStyle='#fffffff2';g.fillRect(18,18,width,64)
   g.fillStyle=b.color;g.fillRect(18,18,5,64)
   let x=34
   if(b.logo){
    const img=await loadImage(join(dir,b.logo)),scale=46/Math.max(img.width,img.height)
    g.drawImage(img,32,50-img.height*scale/2,img.width*scale,img.height*scale);x=90
   }
   g.textBaseline='middle'
   text.forEach((t,i)=>{
    g.font=brandFont(i)
    g.fillStyle=i?'#322936':b.color
    g.fillText(t,x,50+(i-(text.length-1)/2)*25,width-x+4)
   })
  }
 }
 return canvas.encode('png')
}