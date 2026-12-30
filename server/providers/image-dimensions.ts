// Read dimensions without decompressing pixels; unknown/truncated formats fail closed.
export function imageDimensions(b:Uint8Array,type:string):{width:number;height:number}|null{
 const v=new DataView(b.buffer,b.byteOffset,b.byteLength),ok=(w:number,h:number)=>w>0&&h>0&&w<=32768&&h<=32768?{width:w,height:h}:null
 if(type==='image/png'&&b.length>=24)return ok(v.getUint32(16),v.getUint32(20))
 if(type==='image/gif'&&b.length>=10)return ok(v.getUint16(6,true),v.getUint16(8,true))
 if(type==='image/jpeg')for(let p=2;p+4<=b.length;){if(b[p++]!==255)return null;const marker=b[p++];if(marker===0xd9||marker===0xda)return null;if(marker===0x01||marker>=0xd0&&marker<=0xd7)continue;const n=v.getUint16(p);if(n<2||p+n>b.length)return null;if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker)&&n>=7)return ok(v.getUint16(p+5),v.getUint16(p+3));p+=n}
 if(type==='image/webp'&&b.length>=30){const tag=String.fromCharCode(...b.subarray(12,16));if(tag==='VP8X')return ok(1+b[24]+b[25]*256+b[26]*65536,1+b[27]+b[28]*256+b[29]*65536);if(tag==='VP8 '&&b[23]===0x9d&&b[24]===1&&b[25]===0x2a)return ok(v.getUint16(26,true)&0x3fff,v.getUint16(28,true)&0x3fff);if(tag==='VP8L'&&b[20]===0x2f){const n=v.getUint32(21,true);return ok((n&0x3fff)+1,((n>>>14)&0x3fff)+1)}}
 if(type==='image/avif'){
  let boxes=0
  const scan=(start:number,end:number,depth:number):{width:number;height:number}|null=>{
   if(depth>6)return null
   for(let p=start;p+8<=end;){if(++boxes>1000)return null;let size=v.getUint32(p),header=8;const tag=String.fromCharCode(...b.subarray(p+4,p+8));if(size===1){if(p+16>end||v.getUint32(p+8)!==0)return null;size=v.getUint32(p+12);header=16}else if(size===0)size=end-p;if(size<header||p+size>end)return null
    if(tag==='ispe'&&size>=header+12)return ok(v.getUint32(p+header+4),v.getUint32(p+header+8))
    if(['meta','iprp','ipco'].includes(tag)){const found=scan(p+header+(tag==='meta'?4:0),p+size,depth+1);if(found)return found}p+=size
   }return null
  };return scan(0,b.length,0)
 }
 return null
}
