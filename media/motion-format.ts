/** Bounded Android Motion Photo 1.0 profile. Format evidence only:
 * https://developer.android.com/media/platform/motion-photo-format
 * Pure Uint8Array code shared by Node and the Worker; no XML entities or DTDs.
 * This validates our two-item JPEG/MP4 profile, not proprietary phone features.
 */
import {readAtoms,type Atom} from './pair-format'
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true,ignoreBOM:false})
const XMP='http://ns.adobe.com/xap/1.0/\0',RDF='http://www.w3.org/1999/02/22-rdf-syntax-ns#',CAM='http://ns.google.com/photos/1.0/camera/',CON='http://ns.google.com/photos/1.0/container/',ITEM=CON+'item/'
export const MAX_MOTION_COVER_SIDE=1280
const key=(ns:string,name:string)=>ns+'|'+name
function check(ok:unknown,message:string):asserts ok {if(!ok)throw new Error('Invalid Motion Photo: '+message)}
function cat(...parts:Uint8Array[]){const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let p=0;for(const part of parts){out.set(part,p);p+=part.length}return out}
function view(b:Uint8Array){return new DataView(b.buffer,b.byteOffset,b.byteLength)}
function ascii(b:Uint8Array,p:number,n:number){return String.fromCharCode(...b.subarray(p,p+n))}
function jpegInfo(b:Uint8Array,maxSide=MAX_MOTION_COVER_SIDE){
 check(b instanceof Uint8Array&&b.length>=4&&b[0]===255&&b[1]===216,'JPEG SOI')
 let p=2,scan=false,sof=false,sos=false;const xmp:string[]=[]
 while(p<b.length){
  if(scan){while(p<b.length&&b[p]!==255)p++;check(p<b.length,'truncated JPEG scan');if(b[p+1]===0){p+=2;continue}if(b[p+1]!>=208&&b[p+1]!<=215){p+=2;continue}scan=false}
  check(b[p]===255,'JPEG marker');while(b[p]===255)p++;check(p<b.length,'JPEG marker');const marker=b[p++]!
  if(marker===217){check(sof&&sos,'JPEG image data');return {length:p,xmp}}
  check(marker!==0&&marker!==216&&!(marker>=208&&marker<=215)&&marker!==1,'JPEG marker order')
  check([192,193,194,196,204,219,221,218,254].includes(marker)||(marker>=224&&marker<=239),'supported JPEG marker')
  check(p+2<=b.length,'JPEG segment header');const size=view(b).getUint16(p),end=p+size;check(size>=2&&end<=b.length,'JPEG segment bounds')
  if([192,193,194].includes(marker)){check(!sof&&size>=11,'JPEG frame');sof=true;const h=view(b).getUint16(p+3),w=view(b).getUint16(p+5),components=b[p+7]!;check(h>0&&w>0&&Math.max(h,w)<=maxSide&&size===8+3*components&&components>=1&&components<=4,'JPEG dimensions')}
  if(marker===225&&ascii(b,p+2,XMP.length)===XMP)xmp.push(dec.decode(b.subarray(p+2+XMP.length,end)))
  if(marker===218){check(sof&&size>=6&&size===6+2*b[p+2]!,'JPEG scan header');sos=true;scan=true}
  p=end
 }
 throw new Error('Invalid Motion Photo: missing JPEG EOI')
}
export function validateMotionCover(cover:Uint8Array):void {check(cover.length<=2*1024*1024,'cover size');const j=jpegInfo(cover);check(j.length===cover.length&&j.xmp.length===0,'plain JPEG boundary/XMP')}
export function validateStillJpeg(cover:Uint8Array,maxSide:number):void{check(jpegInfo(cover,maxSide).length===cover.length,'JPEG boundary')}

/** Complete box boundaries and video sample chunk containment, before any
 * untrusted native response can be persisted or combined inside the Worker. */
export function validateMotionVideo(mp4:Uint8Array):{width:number;height:number;duration:number;fps:24;codec:'h264'} {
 check(mp4 instanceof Uint8Array&&mp4.length>=32&&mp4.length<=16*1024*1024,'MP4 size')
 const atoms=readAtoms(mp4),v=view(mp4)
 function one(items:Atom[],type:string){const a=items.filter(x=>x.type===type);check(a.length===1,'one '+type);return a[0]!}
 function kids(a:Atom){return readAtoms(mp4,a.data,a.end)}
 function get(a:Atom,...types:string[]){for(const t of types)a=one(kids(a),t);return a}
 function uint(p:number,end:number){check(p+4<=end,'MP4 integer');return v.getUint32(p)}
 const ftyp=one(atoms,'ftyp'),moov=one(atoms,'moov'),mdat=one(atoms,'mdat')
 check(ftyp===atoms[0]&&ftyp.end-ftyp.data>=8&&(ftyp.end-ftyp.data)%4===0&&['isom','iso2','mp41','mp42'].includes(ascii(mp4,ftyp.data,4)),'standard MP4 header')
 check(atoms.every(a=>['ftyp','moov','mdat','free'].includes(a.type))&&mdat.end>mdat.data,'MP4 top-level boxes')
 check(atoms.filter(a=>a.type==='free').length<=1&&atoms.filter(a=>a.type==='free').every(a=>a.end<=mdat.start)&&(atoms.at(-1)===moov||atoms.at(-1)===mdat),'MP4 extra tail')
 const tracks=kids(moov).filter(a=>a.type==='trak');check(tracks.length===1,'single video track')
 const track=tracks[0]!,hdlr=get(track,'mdia','hdlr');check(ascii(mp4,hdlr.data+8,4)==='vide','video handler')
 const table=get(track,'mdia','minf','stbl'),sd=get(table,'stsd');check(uint(sd.data+4,sd.end)===1,'sample description count')
 const entry=one(readAtoms(mp4,sd.data+8,sd.end),'avc1');check(entry.end-entry.data>=78&&readAtoms(mp4,entry.data+78,entry.end).some(a=>a.type==='avcC'),'H264 sample description')
 const width=v.getUint16(entry.data+24),height=v.getUint16(entry.data+26);check(width>=2&&height>=2&&width<=3840&&height<=3840&&width%2===0&&height%2===0&&width*height<=3840*2160,'video dimensions')
 const sz=get(table,'stsz'),fixed=uint(sz.data+4,sz.end),count=uint(sz.data+8,sz.end);check(count>0&&count<=400&&sz.end===sz.data+12+(fixed?0:count*4),'sample sizes')
 const chunks=kids(table).filter(a=>a.type==='stco'||a.type==='co64');check(chunks.length===1,'chunk table');const co=chunks[0]!,nc=uint(co.data+4,co.end),step=co.type==='co64'?8:4
 check(nc>0&&nc<=count&&co.end===co.data+8+nc*step,'chunk count')
 const sc=get(table,'stsc'),ns=uint(sc.data+4,sc.end);check(ns>0&&ns<=nc&&sc.end===sc.data+8+ns*12,'sample-to-chunk table')
 const rows:Array<{first:number;samples:number}>=[]
 for(let i=0;i<ns;i++){const p=sc.data+8+i*12,first=uint(p,sc.end),samples=uint(p+4,sc.end);check((i===0?first===1:first>rows[i-1]!.first)&&first<=nc&&samples>0&&samples<=count&&uint(p+8,sc.end)===1,'sample-to-chunk row');rows.push({first,samples})}
 let sample=0,row=0,lastEnd=mdat.data
 for(let i=1;i<=nc;i++){while(row+1<rows.length&&rows[row+1]!.first<=i)row++;let length=0;for(let n=0;n<rows[row]!.samples;n++){check(sample<count,'sample count');length+=fixed||uint(sz.data+12+sample*4,sz.end);sample++}
  const p=co.data+8+(i-1)*step,offset=step===8?Number(v.getBigUint64(p)):uint(p,co.end);check(Number.isSafeInteger(offset)&&length>0&&offset===lastEnd&&offset>=mdat.data&&offset+length<=mdat.end,'sample chunk bounds');lastEnd=offset+length
 }
 check(sample===count&&lastEnd===mdat.end,'complete media samples')
 const mdhd=get(track,'mdia','mdhd');check(uint(mdhd.data,mdhd.end)===0,'media header version');const scale=uint(mdhd.data+12,mdhd.end),ticks=uint(mdhd.data+16,mdhd.end)
 const stts=get(table,'stts'),nr=uint(stts.data+4,stts.end);check(nr>0&&nr<=count&&stts.end===stts.data+8+nr*8,'decode timeline');let frames=0,time=0;const decodeTimes:number[]=[]
 for(let i=0;i<nr;i++){const p=stts.data+8+i*8,n=uint(p,stts.end),delta=uint(p+4,stts.end);check(n>0&&n<=count-frames&&delta>0&&scale===24*delta,'24fps timeline');for(let j=0;j<n;j++)decodeTimes.push(time+j*delta);frames+=n;time+=n*delta}
 const duration=ticks/scale;check(frames===count&&time===ticks&&duration>=0.999&&duration<=12.001,'video duration')
 const composition=kids(table).filter(a=>a.type==='ctts'),offsets:number[]=Array(count).fill(0);check(composition.length<=1,'one composition table')
 if(composition.length){
  const box=composition[0]!,header=uint(box.data,box.end),version=header>>>24,n=uint(box.data+4,box.end);check((version===0||version===1)&&(header&0xffffff)===0&&n>0&&n<=count&&box.end===box.data+8+n*8,'composition timeline storage');let index=0
  for(let i=0;i<n;i++){const p=box.data+8+i*8,run=uint(p,box.end),offset=version===1?v.getInt32(p+4):uint(p+4,box.end);check(run>0&&run<=count-index,'composition sample count');for(let j=0;j<run;j++)offsets[index++]=offset}
  check(index===count,'complete composition samples')
 }
 const mvhd=one(kids(moov),'mvhd'),tkhd=get(track,'tkhd');check(mvhd.end-mvhd.data>=100&&uint(mvhd.data,mvhd.end)===0&&tkhd.end-tkhd.data>=84&&(uint(tkhd.data,tkhd.end)>>>24)===0,'movie timeline headers')
 const movieScale=uint(mvhd.data+12,mvhd.end),movieTicks=uint(mvhd.data+16,mvhd.end);check(movieScale>0&&movieTicks>0&&Math.abs(movieTicks/movieScale-duration)<=1/movieScale+1e-6&&uint(tkhd.data+20,tkhd.end)===movieTicks,'movie duration')
 const edits=kids(track).filter(a=>a.type==='edts');check(edits.length<=1,'one edit timeline');let mediaStart=0
 if(edits.length){
  const entries=kids(edits[0]!);check(entries.length===1&&entries[0]!.type==='elst','edit list');const edit=entries[0]!
  check(edit.end===edit.data+20&&uint(edit.data,edit.end)===0&&uint(edit.data+4,edit.end)===1&&uint(edit.data+8,edit.end)===movieTicks&&uint(edit.data+16,edit.end)===65536,'supported edit timeline');mediaStart=v.getInt32(edit.data+12);check(mediaStart>=0&&mediaStart<ticks,'edit media time')
 }
 const presentation=decodeTimes.map((t,i)=>t+offsets[i]!).sort((a,b)=>a-b),frameTicks=scale/24
 check(presentation.every((t,i)=>Number.isSafeInteger(t)&&t===mediaStart+i*frameTicks),'complete presentation timeline')
 return {width,height,duration,fps:24,codec:'h264'}
}

type XmlNode={name:string;attrs:Map<string,string>;children:XmlNode[]}
/** Small, namespace-aware XML reader for the exact XMP subset we emit. Rejects
 * entities, declarations, duplicate expanded attributes and unexpected text. */
function xml(source:string):XmlNode {
 check(source.length<=60000&&!/[&\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(source)&&!source.includes('<!')&&!source.includes('<?'),'XML declarations/entities')
 let p=0,nodes=0
 const space=()=>{while(/\s/.test(source[p]??'')&&p<source.length)p++}
 const name=()=>{const match=/^[A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?/.exec(source.slice(p));check(match,'XML name');p+=match[0].length;return match[0]}
 function parse(inherited:Map<string,string>,depth:number):XmlNode {
  check(depth<12&&++nodes<32&&source[p++]==='<','XML element');const raw=name(),attrs=new Map<string,string>(),ns=new Map(inherited);let closed=false
  while(true){const before=p;space();if(source.startsWith('/>',p)){p+=2;closed=true;break}if(source[p]==='>'){p++;break}check(p>before,'XML attribute separator');const a=name();check(!attrs.has(a),'duplicate XML attribute');space();check(source[p++]==='=','XML attribute');space();const quote=source[p++];check(quote==='"'||quote==="'",'XML quote');const end=source.indexOf(quote!,p);check(end>=p&&!source.slice(p,end).includes('<'),'XML attribute value');const value=source.slice(p,end);p=end+1;attrs.set(a,value);if(a==='xmlns')ns.set('',value);else if(a.startsWith('xmlns:'))ns.set(a.slice(6),value)}
  function expand(s:string,attribute=false){const parts=s.split(':');if(parts.length===1)return key(attribute?'':(ns.get('')??''),s);check(ns.has(parts[0]!)&&parts[0]!=='xmlns','XML namespace');return key(ns.get(parts[0]!)!,parts[1]!)}
  const node:XmlNode={name:expand(raw),attrs:new Map(),children:[]}
  for(const [a,value]of attrs){if(a==='xmlns'||a.startsWith('xmlns:'))continue;const expanded=expand(a,true);check(!node.attrs.has(expanded),'duplicate expanded XML attribute');node.attrs.set(expanded,value)}
  if(!closed){while(true){space();if(source.startsWith('</',p)){p+=2;check(name()===raw,'XML closing name');space();check(source[p++]==='>','XML closing tag');break}check(source[p]==='<','XML text');node.children.push(parse(ns,depth+1))}}
  return node
 }
 space();const root=parse(new Map(),0);space();check(p===source.length,'XML trailing data');return root
}
function readXmp(source:string){
 const root=xml(source)
 function single(n:XmlNode,ns:string,name:string){check(n.children.length===1&&n.children[0]!.name===key(ns,name),'XMP '+name);return n.children[0]!}
 check(root.name===key('adobe:ns:meta/','xmpmeta')&&root.attrs.size===0,'XMP root')
 const rdf=single(root,RDF,'RDF'),description=single(rdf,RDF,'Description');check(rdf.attrs.size===0,'RDF attributes')
 check(description.attrs.size===4&&description.attrs.get(key(RDF,'about'))===''&&description.attrs.get(key(CAM,'MotionPhoto'))==='1'&&description.attrs.get(key(CAM,'MotionPhotoVersion'))==='1','Camera metadata')
 const value=description.attrs.get(key(CAM,'MotionPhotoPresentationTimestampUs'));check(value!==undefined&&/^(0|[1-9]\d*)$/.test(value),'presentation timestamp');const timestamp=Number(value);check(Number.isSafeInteger(timestamp),'presentation timestamp')
 const directory=single(description,CON,'Directory'),seq=single(directory,RDF,'Seq');check(directory.attrs.size===0&&seq.attrs.size===0&&seq.children.length===2,'ordered directory count')
 const items=seq.children.map(li=>{check(li.name===key(RDF,'li')&&li.attrs.size===1&&li.attrs.get(key(RDF,'parseType'))==='Resource','RDF item');const item=single(li,CON,'Item');check(item.children.length===0,'item content');return item.attrs})
 const first=items[0]!,second=items[1]!
 check(first.size===3&&first.get(key(ITEM,'Semantic'))==='Primary'&&first.get(key(ITEM,'Mime'))==='image/jpeg'&&first.get(key(ITEM,'Length'))==='0','primary item')
 const length=second.get(key(ITEM,'Length'));check(second.size===3&&second.get(key(ITEM,'Semantic'))==='MotionPhoto'&&second.get(key(ITEM,'Mime'))==='video/mp4'&&length!==undefined&&/^[1-9]\d*$/.test(length)&&Number.isSafeInteger(Number(length)),'video item')
 return {timestamp,length:Number(length)}
}
export function buildMotionPhoto(cover:Uint8Array,mp4:Uint8Array,presentationTimestampUs:number):Uint8Array {
 validateMotionCover(cover);const video=validateMotionVideo(mp4);check(Number.isSafeInteger(presentationTimestampUs)&&presentationTimestampUs>=0&&presentationTimestampUs<video.duration*1e6,'presentation timestamp')
 const packet=`<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="${RDF}"><rdf:Description rdf:about="" xmlns:Camera="${CAM}" xmlns:Container="${CON}" xmlns:Item="${ITEM}" Camera:MotionPhoto="1" Camera:MotionPhotoVersion="1" Camera:MotionPhotoPresentationTimestampUs="${presentationTimestampUs}"><Container:Directory><rdf:Seq><rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="Primary" Item:Mime="image/jpeg" Item:Length="0"/></rdf:li><rdf:li rdf:parseType="Resource"><Container:Item Item:Semantic="MotionPhoto" Item:Mime="video/mp4" Item:Length="${mp4.length}"/></rdf:li></rdf:Seq></Container:Directory></rdf:Description></rdf:RDF></x:xmpmeta>`
 const payload=enc.encode(XMP+packet),header=new Uint8Array(4);header[0]=255;header[1]=225;view(header).setUint16(2,payload.length+2)
 check(cover.length+payload.length+4<=2*1024*1024,'JPEG with XMP size')
 return cat(cover.subarray(0,2),header,payload,cover.subarray(2),mp4)
}
export function validateMotionPhoto(file:Uint8Array):{jpegLength:number;videoOffset:number;videoLength:number;presentationTimestampUs:number}{
 check(file instanceof Uint8Array&&file.length<=19*1024*1024,'file size');const jpeg=jpegInfo(file);check(jpeg.length<=2*1024*1024&&jpeg.xmp.length===1,'one XMP packet');const info=readXmp(jpeg.xmp[0]!)
 check(jpeg.length+info.length===file.length,'video end/offset/length');const video=validateMotionVideo(file.subarray(jpeg.length));check(info.timestamp<video.duration*1e6,'presentation timestamp outside video')
 return {jpegLength:jpeg.length,videoOffset:jpeg.length,videoLength:info.length,presentationTimestampUs:info.timestamp}
}
