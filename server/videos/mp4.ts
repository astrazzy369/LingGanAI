import {AuthError} from '../auth/errors'
const invalid=()=>new AuthError(502,'INVALID_VIDEO_OUTPUT','视频容器、时长、尺寸或帧率无效，未登记成功')
interface Box{type:string;data:number;end:number}
export function inspectMp4(bytes:Uint8Array,quickTime=false,displayDimensions=false,highSource=false,canvasReference=false){
 if(bytes.length<64||bytes.length>(highSource?32:16)*1024*1024)throw invalid()
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength)
 const ascii=(offset:number,n:number)=>String.fromCharCode(...bytes.subarray(offset,offset+n))
 const u32=(p:number)=>{if(p<0||p+4>bytes.length)throw invalid();return view.getUint32(p)}
 const u64=(p:number)=>{const n=u32(p)*4294967296+u32(p+4);if(!Number.isSafeInteger(n))throw invalid();return n}
 const boxes=(start:number,end:number)=>{const out:Box[]=[];let p=start;while(p<end){if(p+8>end||out.length>10000)throw invalid();let size=u32(p),header=8;if(size===1){if(p+16>end)throw invalid();size=u64(p+8);header=16}else if(size===0)size=end-p;if(size<header||p+size>end)throw invalid();out.push({type:ascii(p+4,4),data:p+header,end:p+size});p+=size}return out}
 const child=(parent:Box,type:string)=>{const found=boxes(parent.data,parent.end).filter(b=>b.type===type);if(found.length!==1)throw invalid();return found[0]}
 const root=boxes(0,bytes.length),ftyp=root.find(b=>b.type==='ftyp'),moov=root.find(b=>b.type==='moov')
 if(root.filter(b=>b.type==='ftyp').length!==1||root.filter(b=>b.type==='moov').length!==1||root.some(b=>b.type==='moof'))throw invalid()
 if(!ftyp||ftyp.end-ftyp.data<8||!moov||!root.some(b=>b.type==='mdat'&&b.end-b.data>0))throw invalid()
 if(!['isom','iso2','iso4','iso5','iso6','mp41','mp42','avc1','dash',...(quickTime?['qt  ']:[])].some(brand=>ascii(ftyp.data,ftyp.end-ftyp.data).includes(brand)))throw invalid()
 const tracks=boxes(moov.data,moov.end).filter(b=>b.type==='trak').filter(track=>{const h=child(child(track,'mdia'),'hdlr');return h.data+12<=h.end&&ascii(h.data+8,4)==='vide'})
 if(tracks.length!==1)throw invalid();const track=tracks[0],tkhd=child(track,'tkhd'),mdia=child(track,'mdia'),mdhd=child(mdia,'mdhd'),stbl=child(child(mdia,'minf'),'stbl'),stts=child(stbl,'stts'),stsd=child(stbl,'stsd')
 if(tkhd.end-tkhd.data<84||mdhd.end-mdhd.data<24||stts.end-stts.data<8||stsd.end-stsd.data<16)throw invalid()
 const width=u32(tkhd.end-8)/65536,height=u32(tkhd.end-4)/65536,version=bytes[mdhd.data],scale=u32(mdhd.data+(version===1?20:12)),durationTicks=version===1?u64(mdhd.data+24):u32(mdhd.data+16),entries=u32(stts.data+4)
 if(![0,1].includes(version)||!scale||entries<1||entries>10000||stts.data+8+entries*8>stts.end)throw invalid()
 let samples=0,ticks=0;for(let i=0;i<entries;i++){const count=u32(stts.data+8+i*8),delta=u32(stts.data+12+i*8);if(!count||!delta)throw invalid();samples+=count;ticks+=count*delta}
 const duration=durationTicks/scale,fps=samples*scale/ticks,codec=ascii(stsd.data+12,4)
 if(!Number.isInteger(width)||!Number.isInteger(height)||width<16||height<16||width>(highSource?4096:3840)||height>(highSource?4096:3840)||width*height>(highSource?4096*2304:3840*2160)||!Number.isFinite(duration)||duration<=0||duration>(canvasReference?45:15)||fps<1||fps>60||samples<2||Math.abs(ticks/scale-duration)>0.5||!['avc1','hvc1','hev1','av01','vp09'].includes(codec))throw invalid()
 // Accept classic, self-contained sample tables. Fragmented/compact layouts require a separate parser.
 if(samples>(canvasReference?2700:1000)||u32(stsd.data+4)!==1)throw invalid()
 const descriptions=boxes(stsd.data+8,stsd.end),description=descriptions[0]
 if(descriptions.length!==1||description.type!==codec||description.end-description.data<78||view.getUint16(description.data+24)!==width||view.getUint16(description.data+26)!==height||view.getUint16(description.data+6)!==1)throw invalid()
 const configuration=boxes(description.data+78,description.end),required={avc1:'avcC',hvc1:'hvcC',hev1:'hvcC',av01:'av1C',vp09:'vpcC'}[codec]
 if(!configuration.some(b=>b.type===required&&b.end>b.data))throw invalid()
 const sizes=child(stbl,'stsz'),mapping=child(stbl,'stsc'),tables=boxes(stbl.data,stbl.end),offsetTables=tables.filter(b=>b.type==='stco'||b.type==='co64')
 if(sizes.end-sizes.data<12||mapping.end-mapping.data<8||offsetTables.length!==1||tables.some(b=>b.type==='stz2'))throw invalid()
 const fixed=u32(sizes.data+4),count=u32(sizes.data+8),offsets=offsetTables[0],stride=offsets.type==='co64'?8:4
 if(count!==samples||sizes.data+12+(fixed?0:count*4)!==sizes.end||offsets.end-offsets.data<8)throw invalid()
 const chunks=u32(offsets.data+4),maps=u32(mapping.data+4)
 if(!chunks||chunks>samples||!maps||maps>chunks||offsets.data+8+chunks*stride!==offsets.end||mapping.data+8+maps*12!==mapping.end)throw invalid()
 const runs:Array<{first:number;count:number}>=[]
 for(let i=0;i<maps;i++){const p=mapping.data+8+i*12,first=u32(p),count=u32(p+4);if(!first||first>chunks||!count||count>samples||u32(p+8)!==1||(i===0?first!==1:first<=runs[i-1].first))throw invalid();runs.push({first,count})}
 const media=root.filter(b=>b.type==='mdat'),ranges:Array<{start:number;end:number}>=[];let sample=0,run=0
 for(let chunk=1;chunk<=chunks;chunk++){
  if(run+1<runs.length&&runs[run+1].first===chunk)run++
  const start=stride===8?u64(offsets.data+8+(chunk-1)*stride):u32(offsets.data+8+(chunk-1)*stride);let end=start
  for(let n=0;n<runs[run].count;n++){if(sample>=samples)throw invalid();const size=fixed||u32(sizes.data+12+sample*4);if(!size)throw invalid();end+=size;sample++}
  if(!media.some(b=>start>=b.data&&end<=b.end))throw invalid();ranges.push({start,end})
 }
 ranges.sort((a,b)=>a.start-b.start);if(sample!==samples||ranges.some((r,i)=>i>0&&r.start<ranges[i-1].end))throw invalid()
 const matrix=tkhd.end-44
 const quarterTurn=displayDimensions&&u32(matrix)===0&&u32(matrix+16)===0&&Math.abs(view.getInt32(matrix+4))===65536&&Math.abs(view.getInt32(matrix+12))===65536
 return {width:quarterTurn?height:width,height:quarterTurn?width:height,duration:Math.round(duration*1000)/1000,fps:Math.round(fps*1000)/1000,codec}
}
