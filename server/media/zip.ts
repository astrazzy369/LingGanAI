import {isLivePhotoFileName} from '../../src/shared/live-photo-files'

const encoder=new TextEncoder()
function crc32(bytes:Uint8Array){let crc=0xffffffff;for(const byte of bytes){crc^=byte;for(let i=0;i<8;i++)crc=(crc>>>1)^((crc&1)?0xedb88320:0)}return (crc^0xffffffff)>>>0}
function zipTimestamp(at:number){
 const instant=new Date(at),year=instant.getUTCFullYear()
 if(!Number.isFinite(year)||year<1980||year>2107)throw Error('INVALID_ZIP_TIMESTAMP')
 const date=((year-1980)<<9)|((instant.getUTCMonth()+1)<<5)|instant.getUTCDate()
 const time=(instant.getUTCHours()<<11)|(instant.getUTCMinutes()<<5)|Math.floor(instant.getUTCSeconds()/2)
 const unixSeconds=Math.floor(at/1000)
 // Info-ZIP's UTC modification time preserves the time zone and odd seconds.
 const extra=new Uint8Array(unixSeconds<=0x7fffffff?9:0)
 if(extra.length){
  const view=new DataView(extra.buffer)
  view.setUint16(0,0x5455,true)
  view.setUint16(2,5,true)
  view.setUint8(4,1)
  view.setUint32(5,unixSeconds,true)
 }
 return {date,time,extra}
}

export function pairedZip(files:Array<{name:string;bytes:Uint8Array}>,createdAt:number){
 const stem=files[0]?.name.slice(0,-4)
 if(files.length!==3||!isLivePhotoFileName(files[0].name,'jpg')||files[1].name!==stem+'.MOV'||![stem+'.json','README.txt'].includes(files[2].name))throw new Error('INVALID_ZIP_FILES')
 return encodeZip(files,createdAt)
}

export function filesZip(files:Array<{name:string;bytes:Uint8Array}>,createdAt:number){
 if(!files.length||files.length>100||files.some(f=>!/^IMG_\d{4}\.(jpg|png)$/.test(f.name))||new Set(files.map(f=>f.name)).size!==files.length)throw Error('INVALID_ZIP_FILES')
 return encodeZip(files,createdAt)
}
function encodeZip(files:Array<{name:string;bytes:Uint8Array}>,createdAt:number){
 const {date,time,extra}=zipTimestamp(createdAt)
 const names=files.map(f=>encoder.encode(f.name))
 const length=files.reduce((sum,file,i)=>sum+30+46+2*(names[i].length+extra.length)+file.bytes.length,22)
 const out=new Uint8Array(length),v=new DataView(out.buffer);let p=0
 const u16=(n:number)=>{v.setUint16(p,n,true);p+=2},u32=(n:number)=>{v.setUint32(p,n,true);p+=4},bytes=(b:Uint8Array)=>{out.set(b,p);p+=b.length},records:Array<{offset:number;crc:number}>=[]
 files.forEach((file,i)=>{
  const crc=crc32(file.bytes)
  records.push({offset:p,crc})
  u32(0x04034b50);u16(20);u16(0x800);u16(0);u16(time);u16(date)
  u32(crc);u32(file.bytes.length);u32(file.bytes.length);u16(names[i].length);u16(extra.length)
  bytes(names[i]);bytes(extra);bytes(file.bytes)
 })
 const central=p
 files.forEach((file,i)=>{
  u32(0x02014b50);u16(20);u16(20);u16(0x800);u16(0);u16(time);u16(date)
  u32(records[i].crc);u32(file.bytes.length);u32(file.bytes.length);u16(names[i].length);u16(extra.length)
  u16(0);u16(0);u16(0);u32(0);u32(records[i].offset)
  bytes(names[i]);bytes(extra)
 })
 const centralSize=p-central;u32(0x06054b50);u16(0);u16(0);u16(files.length);u16(files.length);u32(centralSize);u32(central);u16(0);return out
}

export function validatePairedZip(zip:Uint8Array,files:Array<{name:string;bytes:Uint8Array}>,createdAt:number){
 const view=new DataView(zip.buffer,zip.byteOffset,zip.byteLength),decoder=new TextDecoder(),check=(condition:boolean)=>{if(!condition)throw Error('INVALID_ZIP_FILES')}
 const {date,time,extra}=zipTimestamp(createdAt)
 const matchesExtra=(offset:number)=>offset+extra.length<=zip.length&&extra.every((byte,index)=>zip[offset+index]===byte)
 let position=0
 const entries:Array<{offset:number;crc:number;size:number;name:string}>=[]
 for(const file of files){
  const offset=position
  check(view.getUint32(offset,true)===0x04034b50&&view.getUint16(offset+8,true)===0&&
   view.getUint16(offset+10,true)===time&&view.getUint16(offset+12,true)===date&&view.getUint16(offset+28,true)===extra.length)
  const crc=view.getUint32(offset+14,true),size=view.getUint32(offset+18,true),length=view.getUint16(offset+26,true)
  const extraOffset=offset+30+length,dataOffset=extraOffset+extra.length
  check(matchesExtra(extraOffset))
  const name=decoder.decode(zip.subarray(offset+30,extraOffset)),content=zip.subarray(dataOffset,dataOffset+size)
  check(name===file.name&&size===file.bytes.length&&content.length===size&&view.getUint32(offset+22,true)===size&&crc===crc32(content)&&content.every((byte,index)=>byte===file.bytes[index]))
  entries.push({offset,crc,size,name});position=dataOffset+size
 }
 const central=position
 for(const item of entries){
  const length=view.getUint16(position+28,true)
  const extraOffset=position+46+length
  check(view.getUint32(position,true)===0x02014b50&&view.getUint16(position+10,true)===0&&
   view.getUint16(position+12,true)===time&&view.getUint16(position+14,true)===date&&view.getUint32(position+16,true)===item.crc&&
   view.getUint32(position+20,true)===item.size&&view.getUint32(position+24,true)===item.size&&view.getUint32(position+42,true)===item.offset&&
   view.getUint16(position+30,true)===extra.length&&view.getUint16(position+32,true)===0&&
   decoder.decode(zip.subarray(position+46,extraOffset))===item.name&&matchesExtra(extraOffset))
  position=extraOffset+extra.length
 }
 check(position+22===zip.length&&view.getUint32(position,true)===0x06054b50&&view.getUint32(position+4,true)===0&&view.getUint16(position+8,true)===files.length&&view.getUint16(position+10,true)===files.length&&view.getUint32(position+12,true)===position-central&&view.getUint32(position+16,true)===central&&view.getUint16(position+20,true)===0)
}
