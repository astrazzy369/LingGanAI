import {createCanvas,loadImage} from '@napi-rs/canvas'
import {check,designs} from './core.mjs'

// All positions including the editor's layer offsets are in export pixels.
const templates=[
 // image / heading / copy / eyebrow
 [[0,0,750,696],[45,776,660,102],[45,899,660,82],[45,718,660,36]],
 [[254,125,496,700],[34,234,205,241],[34,502,193,304],[34,50,675,40]],
 [[50,197,650,650],[45,72,660,108],[45,869,660,106],[45,25,660,34]],
 [[119,199,512,580],[35,78,680,108],[50,823,650,139],[35,26,680,35]],
 [[0,0,750,711],[66,734,618,108],[66,854,618,91],[66,682,618,36]],
 [[214,35,322,413],[50,537,650,99],[50,666,650,293],[50,476,650,38]],
 [[0,0,750,720],[45,783,660,105],[45,896,660,90],[45,736,660,36]]
]
const themes=[['#183e34','#f7f5ed','#ab8a55'],['#663d44','#fff4f2','#b67579'],['#613d2d','#fbf2e5','#a16b42'],['#233b54','#f1f6fb','#788da5']]
export function normalizeLayers(layers={}){
 const result={}
 for(const [i,key] of ['photo','decoration','eyebrow','title','body','price'].entries()){
   const v=layers?.[key]||{}
   const limit=(n,min,max,def)=>{if(n==null)return def;check(Number.isFinite(n)&&n>=min&&n<=max,'图层参数超出范围');return n}
   result[key]={x:limit(v.x,-750,750,0),y:limit(v.y,-1000,1000,0),scale:limit(v.scale,.5,2,1),opacity:limit(v.opacity,0,1,1),order:limit(v.order,0,20,i),hidden:!!v.hidden,locked:!!v.locked}
 }
 return result
}
export async function detailCanvas(file,t,c,i){
 const design=designs.indexOf(t.template)
 check(design>=0,'未知详情版式')
 const [picture,title,body,brow]=templates[design]
 const canvas=createCanvas(750,1000),g=canvas.getContext('2d')
 const [deep,paper,gold]=themes[c.style]
 const bg=t.dark?deep:paper,ink=t.dark?paper:deep
 const font=(size,bold=false)=>{g.font=(bold?'bold ':'')+size+'px "Microsoft YaHei","Malgun Gothic","Yu Gothic",sans-serif'}
 const rect=(color,...r)=>{g.fillStyle=color;g.fillRect(...r)}
 rect(bg,0,0,750,1000)
 function typeset(str,box,size,minSize,heavy=false,color=ink,align=t.align){
   const [x,y,w,h]=box
   if(!str)return
   for(let s=size;s>=minSize;s--){
     font(s,heavy)
     const lines=[]
     for(const block of str.split('\n')){
       let row=''
       for(const ch of block){
         if(g.measureText(row+ch).width>w){
           if(/[，。；、！？）》：]/.test(ch)&&row.length>1){lines.push(row.slice(0,-1));row=row.slice(-1)}
           else{lines.push(row);row=''}
         }
         row+=ch
       }
       lines.push(row)
     }
     const step=s*1.28
     if(step*lines.length>h)continue
     g.fillStyle=color;g.textBaseline='middle';g.textAlign=align
     lines.forEach((line,j)=>g.fillText(line,align==='center'?x+w/2:x,y+(h-step*lines.length)/2+(j+.5)*step))
     return
   }
   check(false,'文字超出安全区，请缩短内容或更换版式')
 }
 const a=await loadImage(file)
 const paint={
   photo:()=>{
     const [x,y,w,h]=picture
     const factor=(design===4||design===2||design===0?Math.max:Math.min)(w/a.width,h/a.height)*t.zoom
     g.beginPath();g.rect(x,y,w,h);g.clip()
     g.drawImage(a,x+(w-a.width*factor)/2+(t.pan||0),y+(h-a.height*factor)/2+t.offset-(design===4||design===0?Math.max(0,Math.min(60,(a.height*factor-h)/2)):0),a.width*factor,a.height*factor)
   },
   decoration:()=>{
     if(design===4){g.globalAlpha*=.95;rect(bg,34,649,682,324)}
     if(design===1){
       rect(gold,35,158,86,3)
       rect(gold,35,885,680,1)
       typeset('Nº   '+String(i+1).padStart(2,'0'),[35,904,166,53],27,15,false,gold,'left')
     }
     if(design===2){g.strokeStyle=gold;g.lineWidth=2;g.strokeRect(40,187,670,670)}
     if(design===3){
       for(const x of [90,660]){
         rect(gold,x,210,1,560)
         for(let j=0;j<=20;j++)rect(gold,x,210+28*j,j%5===0?22:8,1)
       }
     }
     if(design===0)rect(gold,334,769,82,2)
   },
   eyebrow:()=>typeset(t.eyebrow,brow,19,13,false,ink),
   title:()=>typeset(t.title,title,t.size,21,true),
   body:()=>{
     if(design!==5)return typeset(t.body,body,design===1?22:24,15)
     const rows=t.body.split(/[·；;\n]/).map(s=>s.trim()).filter(Boolean)
     if(!rows.length)return
     check(rows.length<=6,'参数表最多六行，建议拆到下一屏')
     const step=Math.min(78,body[3]/rows.length)
     rows.forEach((s,j)=>{
       const y=body[1]+j*step
       rect(gold,50,y,650,1)
       const match=s.match(/^(.{1,12}?)[：:\s]+(.+)$/)
       if(match){
         typeset(match[1],[60,y,220,step],22,14,true,ink,'left')
         typeset(match[2],[285,y,403,step],22,14,false,ink,'left')
       }else typeset(s,[60,y,628,step],22,14,false,ink,'left')
     })
   },
   price:()=>{
     if(!t.price)return
     rect(bg,470,34,244,58)
     typeset('¥ '+t.price,[480,36,224,54],26,14,true)
   }
 }
 const boxes={photo:picture,decoration:[0,0,750,1000],title,body,eyebrow:brow,price:[470,34,244,58]}
 const layers=normalizeLayers(t.layers)
 for(const [key,l] of Object.entries(layers).sort((a,b)=>a[1].order-b[1].order)){
   if(l.hidden||key==='price'&&!t.price)continue
   const [x,y,w,h]=boxes[key], cx=x+w/2,cy=y+h/2
   if(key!=='photo'&&key!=='decoration'){
     check(cx+l.x-w*l.scale/2>=0&&cx+l.x+w*l.scale/2<=750&&cy+l.y-h*l.scale/2>=0&&cy+l.y+h*l.scale/2<=1000,'文字图层越过画面边缘，请调整位置或缩放')
   }
   g.save();g.globalAlpha=l.opacity;g.translate(cx+l.x,cy+l.y);g.scale(l.scale,l.scale);g.translate(-cx,-cy)
   paint[key]();g.restore()
 }
 return canvas
}
