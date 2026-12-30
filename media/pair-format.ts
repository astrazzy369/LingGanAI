/** Original binary writers and bounded readers for the Live Photo pairing fields.
 * Format evidence (layouts only; no third-party implementation is included):
 * https://developer.apple.com/documentation/avfoundation/avcapturephotosettings/livephotomoviemetadata
 * https://developer.apple.com/library/archive/documentation/QuickTime/QTFF/Metadata/Metadata.html
 * https://exiftool.org/TagNames/Apple.html (MakerNote 0x0011)
 * https://raw.githubusercontent.com/ChasonJiang/Video2LivePhoto/main/livephoto/boxes.py
 * This intentionally writes only the pairing/marker fields, without proprietary
 * motion templates or wallpaper metadata. Photos import still requires device QA.
 * No Node APIs: this validator also runs inside the Worker trust boundary.
 */
const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true})
const text=(value:string)=>encoder.encode(value)
const str=(value:Uint8Array)=>decoder.decode(value)
function requireValue(condition:unknown,message:string):asserts condition {if(!condition)throw new Error('Invalid Live Photo: '+message)}
function view(value:Uint8Array){return new DataView(value.buffer,value.byteOffset,value.byteLength)}
function cat(...parts:Uint8Array[]){const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let offset=0;for(const part of parts){out.set(part,offset);offset+=part.length}return out}
function u32(...values:number[]){const out=new Uint8Array(values.length*4),v=view(out);values.forEach((n,i)=>v.setUint32(i*4,n));return out}
function u16(...values:number[]){const out=new Uint8Array(values.length*2),v=view(out);values.forEach((n,i)=>v.setUint16(i*2,n));return out}
const zero=(n:number)=>new Uint8Array(n)
function box(type:string|Uint8Array,...parts:Uint8Array[]){const body=cat(...parts);return cat(u32(body.length+8),typeof type==='string'?text(type):type,body)}
const full=(type:string,...parts:Uint8Array[])=>box(type,zero(4),...parts)
const matrix=u32(65536,0,0,0,65536,0,0,0,1073741824)
export const CONTENT_IDENTIFIER_KEY='com.apple.quicktime.content.identifier'
export const STILL_IMAGE_TIME_KEY='com.apple.quicktime.still-image-time'
export const PAIR_ID_PATTERN=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
export function validatePairId(pairId:string){requireValue(typeof pairId==='string'&&PAIR_ID_PATTERN.test(pairId),'pair ID must be a UUID')}

export type Atom={type:string,start:number,data:number,end:number}
/** All offsets are absolute within bytes, including descendants. */
export function readAtoms(bytes:Uint8Array,start=0,end=bytes.length):Atom[]{
 requireValue(Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&start>=0&&end<=bytes.length&&start<=end,'box bounds')
 const v=view(bytes),atoms:Atom[]=[]
 for(let offset=start;offset<end;){
  requireValue(end-offset>=8&&atoms.length<100000,'box header')
  let size=v.getUint32(offset),header=8
  if(size===1){requireValue(end-offset>=16,'extended box');const big=v.getBigUint64(offset+8);requireValue(big<=BigInt(Number.MAX_SAFE_INTEGER),'box size');size=Number(big);header=16}
  requireValue(size>=header&&size<=end-offset,'box size')
  // FourCC can contain binary key indices; Latin-1 avoids Unicode replacement.
  const type=String.fromCharCode(...bytes.subarray(offset+4,offset+8))
  atoms.push({type,start:offset,data:offset+header,end:offset+size});offset+=size
 }
 return atoms
}
function children(bytes:Uint8Array,atom:Atom){return readAtoms(bytes,atom.data,atom.end)}
function one(atoms:Atom[],type:string){const matches=atoms.filter(x=>x.type===type);requireValue(matches.length===1,`one ${type} box`);return matches[0]!}
function get(bytes:Uint8Array,atom:Atom,...types:string[]):Atom {for(const type of types)atom=one(children(bytes,atom),type);return atom}
function uint(bytes:Uint8Array,offset:number,end=bytes.length){requireValue(offset>=0&&offset+4<=end,'integer bounds');return view(bytes).getUint32(offset)}
function signed(bytes:Uint8Array,offset:number,end=bytes.length){requireValue(offset>=0&&offset+4<=end,'integer bounds');return view(bytes).getInt32(offset)}
function bytesEqual(a:Uint8Array,b:Uint8Array){return a.length===b.length&&a.every((n,i)=>n===b[i])}

export function addAppleMakerNote(jpeg:Uint8Array,pairId:string):Uint8Array {
 validatePairId(pairId);requireValue(jpeg[0]===255&&jpeg[1]===216,'JPEG SOI')
 // The MakerNote has its own endian marker and relative-offset base (byte 0).
 const note=cat(text('Apple iOS\0'),u16(1),text('MM'),u16(1),u16(17,2),u32(37,32,0),text(pairId+'\0'))
 // Append replacement directories within the original TIFF segment. Keeping
 // every existing TIFF byte at its old offset preserves pointed-to values.
 for(let offset=2;offset+4<=jpeg.length&&jpeg[offset]===255;){
  const marker=jpeg[offset+1];if(marker===218||marker===217)break
  const size=view(jpeg).getUint16(offset+2),end=offset+2+size
  requireValue(size>=2&&end<=jpeg.length,'JPEG segment')
  if(marker===225&&bytesEqual(jpeg.subarray(offset+4,offset+10),text('Exif\0\0'))){
   const source=jpeg.subarray(offset+10,end),tiff=mergeMakerNote(source,note),payload=cat(text('Exif\0\0'),tiff)
   requireValue(payload.length+2<=65535,'EXIF segment size')
   return cat(jpeg.subarray(0,offset),u16(0xffe1,payload.length+2),payload,jpeg.subarray(end))
  }
  offset=end
 }
 const tiff=cat(text('MM'),u16(42),u32(8),u16(1),u16(0x8769,4),u32(1,26,0),u16(1),u16(0x927c,7),u32(note.length,44,0),note)
 const payload=cat(text('Exif\0\0'),tiff)
 return cat(jpeg.subarray(0,2),u16(0xffe1,payload.length+2),payload,jpeg.subarray(2))
}

function mergeMakerNote(source:Uint8Array,note:Uint8Array){
 const order=str(source.subarray(0,2)),little=order==='II',input=view(source)
 requireValue(source.length>=8&&(little||order==='MM')&&input.getUint16(2,little)===42,'TIFF header')
 function readDirectory(offset:number){
  requireValue(offset>=8&&offset+2<=source.length,'TIFF directory')
  const count=input.getUint16(offset,little),next=offset+2+count*12
  requireValue(count<=128&&next+4<=source.length,'TIFF directory size')
  const entries=Array.from({length:count},(_,index)=>source.subarray(offset+2+index*12,offset+14+index*12))
  return {entries,next:input.getUint32(next,little)}
 }
 const primary=readDirectory(input.getUint32(4,little)),tag=(entry:Uint8Array)=>view(entry).getUint16(0,little),pointer=primary.entries.find(entry=>tag(entry)===0x8769)
 if(pointer)requireValue(view(pointer).getUint16(2,little)===4&&view(pointer).getUint32(4,little)===1,'EXIF directory pointer')
 const exif=pointer?readDirectory(view(pointer).getUint32(8,little)):{entries:[],next:0}
 const mainEntries=primary.entries.filter(entry=>tag(entry)!==0x8769),exifEntries=exif.entries.filter(entry=>tag(entry)!==0x927c)
 const primaryAt=source.length+(source.length%2),exifAt=primaryAt+6+(mainEntries.length+1)*12,noteAt=exifAt+6+(exifEntries.length+1)*12
 const result=new Uint8Array(noteAt+note.length),output=view(result)
 result.set(source);result.set(note,noteAt);output.setUint32(4,primaryAt,little)
 function entry(id:number,type:number,count:number,offset:number){const bytes=new Uint8Array(12),data=view(bytes);data.setUint16(0,id,little);data.setUint16(2,type,little);data.setUint32(4,count,little);data.setUint32(8,offset,little);return bytes}
 function write(at:number,entries:Uint8Array[],next:number){
  entries.sort((a,b)=>tag(a)-tag(b));output.setUint16(at,entries.length,little)
  entries.forEach((value,index)=>result.set(value,at+2+index*12));output.setUint32(at+2+entries.length*12,next,little)
 }
 write(primaryAt,[...mainEntries,entry(0x8769,4,1,exifAt)],primary.next)
 write(exifAt,[...exifEntries,entry(0x927c,7,note.length,noteAt)],exif.next)
 return result
}

function markerTrack(id:number,offset:number,scale:number,startTicks:number){
 const tkhd=box('tkhd',u32(15,0,0,id,0,startTicks+1),zero(8),zero(8),matrix,zero(8))
 const edits=full('elst',markerEdits(startTicks))
 const mdhd=full('mdhd',u32(0,0,scale,1),u16(0x55c4,0))
 const handler=full('hdlr',text('mhlrmetaappl'),u32(0,0),Uint8Array.of(19),text('Core Media Metadata'))
 // A mebx key record's type is the local numeric key ID. Its keys container
 // has neither the full-box preamble nor the count of movie-level mdta keys.
 const keyRecord=box(u32(1),box('keyd',text('mdta'+STILL_IMAGE_TIME_KEY)),box('dtyp',u32(0,65)))
 const description=box('mebx',zero(6),u16(1),box('keys',keyRecord))
 const table=box('stbl',full('stsd',u32(1),description),full('stts',u32(1,1,1)),full('stsc',u32(1,1,1,1)),full('stsz',u32(9,1)),full('stco',u32(1,offset)))
 const dinf=box('dinf',full('dref',u32(1),box('alis',u32(1))))
 const minf=box('minf',box('gmhd',full('gmin',u16(64,32768,32768,32768,0,0))),dinf,table)
 return box('trak',tkhd,box('edts',edits),box('mdia',mdhd,handler,minf))
}
function markerEdits(start:number){return start===0?u32(1,1,0,65536):u32(2,start,0xffffffff,65536,1,0,65536)}

export function addLivePhotoMetadata(mov:Uint8Array,pairId:string,stillTime:number):Uint8Array {
 validatePairId(pairId)
 const atoms=readAtoms(mov),moov=one(atoms,'moov');requireValue(atoms.at(-1)===moov,'moov must be final')
 requireValue(atoms.some(x=>x.type==='mdat'&&x.end<=moov.start),'media before moov')
 const members=children(mov,moov),mvhd=one(members,'mvhd');requireValue(mov[mvhd.data]===0,'movie header version')
 const scale=uint(mov,mvhd.data+12,mvhd.end),duration=uint(mov,mvhd.data+16,mvhd.end),startTicks=Math.round(stillTime*scale)
 requireValue(scale===24000&&startTicks>=0&&startTicks+1<duration,'marker time')
 const tracks=members.filter(x=>x.type==='trak');let maxId=0
 for(const track of tracks){const header=get(mov,track,'tkhd');requireValue(mov[header.data]===0,'track header version');maxId=Math.max(maxId,uint(mov,header.data+12,header.end))}
 const modifiedHeader=mov.slice(mvhd.start,mvhd.end);view(modifiedHeader).setUint32(modifiedHeader.length-4,maxId+2)
 const key=text(CONTENT_IDENTIFIER_KEY)
 const meta=box('meta',full('hdlr',u32(0),text('mdta'),zero(12)),full('keys',u32(1),u32(key.length+8),text('mdta'),key),box('ilst',box(u32(1),box('data',u32(1,0),text(pairId)))))
 const sample=box(u32(1),Uint8Array.of(255)),newMdat=box('mdat',sample)
 const kept=members.filter(x=>!['mvhd','meta','udta'].includes(x.type)).map(x=>mov.subarray(x.start,x.end))
 const newMoov=box('moov',modifiedHeader,...kept,markerTrack(maxId+1,moov.start+8,scale,startTicks),meta)
 // Original chunks keep their absolute offsets: only the final moov moves.
 return cat(mov.subarray(0,moov.start),newMdat,newMoov)
}

export function readAppleContentIdentifier(jpeg:Uint8Array):string {
 requireValue(jpeg.length>=4&&jpeg[0]===255&&jpeg[1]===216,'JPEG SOI');let result:string|undefined
 const v=view(jpeg)
 for(let offset=2;offset<jpeg.length;){
  requireValue(offset+4<=jpeg.length&&jpeg[offset]===255,'JPEG marker')
  const marker=jpeg[offset+1];if(marker===218||marker===217)break
  const size=v.getUint16(offset+2),end=offset+2+size;requireValue(size>=2&&end<=jpeg.length,'JPEG segment')
  if(marker===225&&bytesEqual(jpeg.subarray(offset+4,offset+10),text('Exif\0\0'))){
   requireValue(result===undefined,'duplicate EXIF');const base=offset+10
   const order=str(jpeg.subarray(base,base+2)),little=order==='II'
   requireValue(base+8<=end&&(little||order==='MM')&&v.getUint16(base+2,little)===42,'TIFF header')
   function ifdTag(at:number,tag:number){requireValue(at>=base&&at+2<=end,'IFD bounds');const count=v.getUint16(at,little);requireValue(count<=128&&at+2+count*12+4<=end,'IFD size');let found=-1;for(let i=0;i<count;i++){const e=at+2+i*12;if(v.getUint16(e,little)===tag){requireValue(found===-1,'duplicate TIFF tag');found=e}}requireValue(found!==-1,'missing TIFF tag');return found}
   const exifTag=ifdTag(base+v.getUint32(base+4,little),0x8769);requireValue(v.getUint16(exifTag+2,little)===4&&v.getUint32(exifTag+4,little)===1,'EXIF pointer')
   const maker=ifdTag(base+v.getUint32(exifTag+8,little),0x927c);requireValue(v.getUint16(maker+2,little)===7,'MakerNote type')
   const note=base+v.getUint32(maker+8,little),length=v.getUint32(maker+4,little),noteEnd=note+length
   requireValue(note>=base&&length>=32&&noteEnd<=end&&str(jpeg.subarray(note,note+10))==='Apple iOS\0'&&v.getUint16(note+10)===1&&str(jpeg.subarray(note+12,note+14))==='MM','Apple MakerNote')
   const count=v.getUint16(note+14);requireValue(count<=128&&16+count*12+4<=length,'MakerNote directory');let tag=-1
   for(let i=0;i<count;i++){const e=note+16+i*12;if(v.getUint16(e)===17){requireValue(tag===-1,'duplicate pair ID');tag=e}}
   requireValue(tag!==-1&&v.getUint16(tag+2)===2&&uint(jpeg,tag+4,noteEnd)===37,'MakerNote pair ID')
   const value=note+uint(jpeg,tag+8,noteEnd);requireValue(value>=note+16+count*12+4&&value+37<=noteEnd&&jpeg[value+36]===0,'MakerNote pair ID offset');result=str(jpeg.subarray(value,value+36))
  }
  offset=end
 }
 requireValue(result!==undefined,'missing Apple pair ID');validatePairId(result);return result
}

/** Strict validation of the format emitted by this service, including nested
 * typed metadata, sample containment and timeline alignment. Throws on failure. */
export function validateLivePhotoPair(cover:Uint8Array,mov:Uint8Array,pairId:string,stillTime:number):void {
 validatePairId(pairId);requireValue(cover.length<=8*1024*1024&&mov.length<=16*1024*1024,'output size');requireValue(readAppleContentIdentifier(cover)===pairId,'cover pair ID')
 requireValue(Number.isFinite(stillTime)&&stillTime>=0&&stillTime<6&&Math.abs(stillTime*24-Math.round(stillTime*24))<1e-6,'still frame time')
 const atoms=readAtoms(mov),moov=one(atoms,'moov'),ftyp=one(atoms,'ftyp');requireValue(moov===atoms.at(-1)&&str(mov.subarray(ftyp.data,ftyp.data+4))==='qt  ','QuickTime container')
 const members=children(mov,moov),meta=one(members,'meta'),metaChildren=children(mov,meta),keys=one(metaChildren,'keys'),handler=one(metaChildren,'hdlr')
 requireValue(uint(mov,handler.data,handler.end)===0&&str(mov.subarray(handler.data+8,handler.data+12))==='mdta','global handler')
 requireValue(uint(mov,keys.data,keys.end)===0&&uint(mov,keys.data+4,keys.end)===1,'global key count')
 const keyEntries=readAtoms(mov,keys.data+8,keys.end);requireValue(keyEntries.length===1&&keyEntries[0]!.type==='mdta'&&str(mov.subarray(keyEntries[0]!.data,keyEntries[0]!.end))===CONTENT_IDENTIFIER_KEY,'global content key')
 const item=one(children(mov,one(metaChildren,'ilst')),'\0\0\0\x01'),data=get(mov,item,'data')
 requireValue(uint(mov,data.data,data.end)===1&&uint(mov,data.data+4,data.end)===0&&str(mov.subarray(data.data+8,data.end))===pairId,'movie pair ID')
 const mvhd=one(members,'mvhd');requireValue(uint(mov,mvhd.data,mvhd.end)===0,'movie version');const scale=uint(mov,mvhd.data+12,mvhd.end),movieDuration=uint(mov,mvhd.data+16,mvhd.end)
 requireValue(scale===24000&&Math.abs(stillTime*scale-Math.round(stillTime*scale))<1e-6,'movie timescale')
 const tracks=members.filter(x=>x.type==='trak');requireValue(tracks.length===2,'track count');const ids:number[]=[];let markers=0,videos=0
 for(const track of tracks){
  const tkhd=get(mov,track,'tkhd');requireValue(mov[tkhd.data]===0,'track version');const id=uint(mov,tkhd.data+12,tkhd.end);requireValue(id>0&&!ids.includes(id),'track ID');ids.push(id)
  const hdlr=get(mov,track,'mdia','hdlr'),kind=str(mov.subarray(hdlr.data+8,hdlr.data+12)),table=get(mov,track,'mdia','minf','stbl')
  // Every stored chunk must point into a real mdat, even on the video track.
  const chunkBoxes=children(mov,table).filter(x=>x.type==='stco'||x.type==='co64');requireValue(chunkBoxes.length===1,'chunk table')
  const chunks=chunkBoxes[0]!,count=uint(mov,chunks.data+4,chunks.end),step=chunks.type==='co64'?8:4;requireValue(uint(mov,chunks.data,chunks.end)===0&&count>0&&chunks.data+8+count*step===chunks.end,'chunk count')
  for(let i=0;i<count;i++){const p=chunks.data+8+i*step;const offset=step===8?Number(view(mov).getBigUint64(p)):uint(mov,p,chunks.end);requireValue(Number.isSafeInteger(offset)&&atoms.some(x=>x.type==='mdat'&&offset>=x.data&&offset<x.end),'chunk offset')}
  if(kind==='vide'){videos++;continue}
  requireValue(kind==='meta','track handler');markers++
  const stsd=get(mov,table,'stsd');requireValue(uint(mov,stsd.data,stsd.end)===0&&uint(mov,stsd.data+4,stsd.end)===1,'metadata sample description count');const desc=one(readAtoms(mov,stsd.data+8,stsd.end),'mebx');requireValue(desc.data+8<=desc.end&&view(mov).getUint16(desc.data+6)===1,'metadata data reference')
  const localKeys=one(readAtoms(mov,desc.data+8,desc.end),'keys'),records=children(mov,localKeys);requireValue(records.length===1&&records[0]!.type==='\0\0\0\x01','metadata local key')
  const keyd=get(mov,records[0]!,'keyd'),dtyp=get(mov,records[0]!,'dtyp');requireValue(str(mov.subarray(keyd.data,keyd.end))==='mdta'+STILL_IMAGE_TIME_KEY&&dtyp.end-dtyp.data===8&&view(mov).getBigUint64(dtyp.data)===65n,'signed int8 still-time key')
  const stts=get(mov,table,'stts'),stsc=get(mov,table,'stsc'),stsz=get(mov,table,'stsz');requireValue(bytesEqual(mov.subarray(stts.data,stts.end),u32(0,1,1,1))&&bytesEqual(mov.subarray(stsc.data,stsc.end),u32(0,1,1,1,1))&&bytesEqual(mov.subarray(stsz.data,stsz.end),u32(0,9,1)),'single marker sample tables')
  requireValue(chunks.type==='stco'&&count===1,'marker chunk');const offset=uint(mov,chunks.data+8,chunks.end);requireValue(atoms.some(x=>x.type==='mdat'&&offset>=x.data&&offset+9<=x.end),'sample containment');requireValue(bytesEqual(mov.subarray(offset,offset+9),cat(u32(9,1),Uint8Array.of(255))),'signed marker sample')
  const mdhd=get(mov,track,'mdia','mdhd'),elst=get(mov,track,'edts','elst');requireValue(uint(mov,mdhd.data,mdhd.end)===0&&uint(mov,mdhd.data+12,mdhd.end)===scale&&uint(mov,mdhd.data+16,mdhd.end)===1,'marker media timing')
  const start=Math.round(stillTime*scale);requireValue(start+1<movieDuration&&uint(mov,tkhd.data+20,tkhd.end)===start+1,'marker duration')
  requireValue(bytesEqual(mov.subarray(elst.data,elst.end),cat(u32(0),markerEdits(start))),'marker edit timeline')
 }
 requireValue(videos===1&&markers===1&&uint(mov,mvhd.end-4,mvhd.end)===Math.max(...ids)+1,'track linkage')
}
