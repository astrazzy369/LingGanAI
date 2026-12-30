import {derive} from './gallery.mjs'
import {canvasMedia} from './commerce.mjs'
import {renderPreview} from './preview'
import {washImage} from './wash/process'
import {SkipPhoto} from './wash/types'
import {createServer,type Server} from 'node:http'
import {timingSafeEqual} from 'node:crypto'
import {pathToFileURL} from 'node:url'
import {MAX_INPUT_BYTES,MAX_SOURCE_BYTES,MAX_RESPONSE_BYTES,MediaError,remuxLiveSource,processVideo,processAndroidVideo,stillInputs} from './engine'
import {validatePairId} from './pair-format'

export function createMediaServer(options:{token:string}):Server {
 if(typeof options.token!=='string'||options.token.length<32)throw new Error('MEDIA_PROCESSOR_TOKEN must contain at least 32 characters')
 const authorized=Buffer.from('Bearer '+options.token);let busy=false,previews=0
 const server=createServer(async(req,res)=>{
  const send=(status:number,body:unknown)=>{if(res.destroyed)return;const json=JSON.stringify(body);res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Length':Buffer.byteLength(json)});res.end(json)}
  if(req.method==='GET'&&req.url==='/health'){send(200,{ok:true,version:1,busy});return}
  const auth=Buffer.from(req.headers.authorization??'')
  if(auth.length!==authorized.length||!timingSafeEqual(auth,authorized)){send(401,{error:'UNAUTHORIZED'});req.resume();return}
  const timeoutMs=Number(req.headers['x-process-timeout-ms']??0)
  if(!Number.isSafeInteger(timeoutMs)||timeoutMs<0||timeoutMs>7200000){send(400,{error:'INVALID_TIMEOUT'});return}
  if(req.method==='POST'&&req.url==='/process/gallery'){
   if(busy){req.resume();send(503,{error:'MEDIA_BUSY'});return}
   busy=true
   const timer=setTimeout(()=>req.destroy(),30000)
   try{
    const chunks:Buffer[]=[]
    let size=0
    for await(const chunk of req){
     size+=chunk.length
     if(size>64*1024*1024){send(413,{error:'GALLERY_SIZE'});return}
     chunks.push(chunk)
    }
    clearTimeout(timer)
    const result=await derive(Buffer.concat(chunks),String(req.headers['x-gallery-format']),String(req.headers['x-gallery-kind']))
    res.writeHead(200,{'Content-Type':'application/octet-stream','Content-Length':result.length,'Cache-Control':'no-store'})
    res.end(result)
   }catch{send(422,{error:'GALLERY_RENDER_FAILED'})}finally{clearTimeout(timer);busy=false}
   return
  }
  if(req.method==='POST'&&req.url==='/process/commerce'){
   if(busy){req.resume();send(503,{error:'MEDIA_BUSY'});return}
   busy=true
   try{await canvasMedia(req,res)}catch(error){
    if(!res.headersSent)send(422,{error:'CANVAS_MEDIA_FAILED',message:(error as {code?:number}).code===400?(error as Error).message:'画布媒体处理失败，请检查输入素材'})
   }finally{busy=false}
   return
  }
  const reference=req.url==='/process/live-reference'
  if(req.method==='POST'&&(req.url==='/process/preview'||reference)){
   if(previews>=2){send(503,{error:'PREVIEW_BUSY'});req.resume();return}
   previews++
   const timer=setTimeout(()=>req.destroy(),15000)
   try{
    const chunks:Buffer[]=[]
    let size=0
    for await(const chunk of req){
     size+=chunk.length
     if(size>MAX_INPUT_BYTES){send(413,{error:'PREVIEW_TOO_LARGE'});req.resume();return}
     chunks.push(chunk)
    }
    clearTimeout(timer)
    const clip=req.headers.accept==='video/mp4'
    const bytes=await renderPreview(Buffer.concat(chunks,size),req.headers['content-type']??'',clip,Number(req.headers['x-cover-ms']??0),reference?Number(req.headers['x-reference-width']):undefined,timeoutMs||undefined,Number(req.headers['x-analysis-edge']??480))
    res.writeHead(200,{'Content-Type':clip?'video/mp4':'image/jpeg','Cache-Control':'no-store','Content-Length':bytes.length})
    res.end(bytes)
   }catch{send(422,{error:'PREVIEW_FAILED'})}finally{previews--;clearTimeout(timer)}
   return
  }
  if(req.method==='POST'&&req.url==='/process/image-wash'){
   if(busy){res.setHeader('Retry-After','2');send(503,{error:'MEDIA_BUSY'});req.resume();return}
   if(req.headers['content-type']!=='application/octet-stream'){send(415,{error:'UNSUPPORTED_MEDIA_TYPE'});req.resume();return}
   busy=true;const timer=setTimeout(()=>req.destroy(),15000)
   try{
    let size=0;const chunks:Buffer[]=[]
    for await(const chunk of req){size+=chunk.length;if(size>8*1024*1024+8192){send(413,{error:'IMAGE_TOO_LARGE'});req.resume();return}chunks.push(Buffer.from(chunk))}
    clearTimeout(timer);const input=Buffer.concat(chunks);if(input.length<5)throw Error('INVALID_INPUT')
    const n=input.readUInt32BE(0);if(n>4096||n<2||4+n>=input.length)throw Error('INVALID_INPUT')
    const options=JSON.parse(input.subarray(4,4+n).toString('utf8'))
    const result=await washImage(input.subarray(4+n),options.settings,options.time,timeoutMs||undefined)
    const {bytes,...meta}=result,header=Buffer.from(JSON.stringify(meta)),prefix=Buffer.alloc(4);prefix.writeUInt32BE(header.length)
    res.writeHead(200,{'Content-Type':'application/vnd.linggan.washed-image','Cache-Control':'no-store','Content-Length':4+header.length+bytes.length});res.write(prefix);res.write(header);res.end(bytes)
   }catch(error){if(error instanceof SkipPhoto)send(200,{status:'skipped',message:error.message});else send(422,{error:'IMAGE_WASH_FAILED'})}finally{clearTimeout(timer);busy=false}
   return
  }
  const android=req.url==='/process/android',remux=req.url==='/process/live-remux'
  if(req.method!=='POST'||(req.url!=='/process'&&!android&&!remux)){send(404,{error:'NOT_FOUND'});req.resume();return}
  if(req.headers['content-type']?.split(';')[0]?.trim()!=='video/mp4'){send(415,{error:'UNSUPPORTED_MEDIA_TYPE'});req.resume();return}
  const pairId=req.headers['x-pair-id'];try{if(typeof pairId!=='string')throw new Error();validatePairId(pairId)}catch{send(400,{error:'INVALID_PAIR_ID'});req.resume();return}
  const mime=req.headers['x-cover-mime'],split=req.headers['x-video-length'],seconds=req.headers['x-video-seconds'],coverMs=req.headers['x-cover-ms']
  const videoLength=Number(split),maximum=remux||seconds!==undefined&&!mime?MAX_SOURCE_BYTES:MAX_INPUT_BYTES+(mime?8*1024*1024:0)
  if((mime!==undefined||split!==undefined)&&(typeof mime!=='string'||!Object.hasOwn(stillInputs,mime)||typeof split!=='string'||!/^\d+$/.test(split)||videoLength<32||videoLength>MAX_INPUT_BYTES)||seconds!==undefined&&!/^(?:[1-9]|1[0-2])$/.test(String(seconds))||coverMs!==undefined&&!/^\d{1,5}$/.test(String(coverMs))){send(400,{error:'INVALID_MEDIA_OPTIONS'});req.resume();return}
  const length=req.headers['content-length'];if(length!==undefined&&(!/^\d+$/.test(length)||Number(length)>maximum)){send(413,{error:'VIDEO_TOO_LARGE'});req.resume();return}
  if(busy){res.setHeader('Retry-After','2');send(503,{error:'MEDIA_BUSY'});req.resume();return}
  busy=true
  // Bound a slow upload independently from the configured native job deadline.
  const uploadTimer=setTimeout(()=>req.destroy(new Error('Upload timed out')),15000)
  try{
   let size=0;const chunks:Buffer[]=[]
   for await(const chunk of req){size+=chunk.length;if(size>maximum){send(413,{error:'VIDEO_TOO_LARGE'});req.resume();return}chunks.push(Buffer.from(chunk))}
   clearTimeout(uploadTimer)
   if(req.aborted)return
   const input=Buffer.concat(chunks,size)
   if(remux){
    const mp4=await remuxLiveSource(input,timeoutMs?Date.now()+timeoutMs:undefined)
    res.writeHead(200,{'Content-Type':'video/mp4','Cache-Control':'no-store','Content-Length':mp4.length})
    res.end(mp4);return
   }
   if(mime&&(size<=videoLength||size-videoLength>8*1024*1024)){send(400,{error:'INVALID_COVER_IMAGE'});return}
   const video=mime?input.subarray(0,videoLength):input
   const cutHeader=req.headers['x-live-cut']
   if(cutHeader!==undefined&&(typeof cutHeader!=='string'||!/^\d{1,5},\d{1,5},\d{2,3}$/.test(cutHeader)||!android||mime)){send(400,{error:'INVALID_CUT'});return}
   const [startMs,endMs,rate]=String(cutHeader).split(',').map(Number)
   const options={cameraModel:req.headers['x-camera-model']?.toString(),deadline:timeoutMs?Date.now()+timeoutMs:undefined,cut:cutHeader?{startMs,endMs,speed:rate/100}:undefined,targetSize:req.headers['x-video-size']?.toString(),seconds:seconds===undefined?undefined:Number(seconds),coverMs:coverMs===undefined?undefined:Number(coverMs),normalized:req.headers['x-normalized-video']==='1',sourceImage:typeof mime==='string'?{mime,bytes:input.subarray(videoLength)}:undefined}
   if(android){
    const result=await processAndroidVideo(video,pairId as string,options)
    if(cutHeader)res.setHeader('X-Live-Cut',cutHeader)
    if(req.headers.accept?.split(',').map(x=>x.trim()).includes('application/vnd.linggan.motion-pair')){
     const cover=Buffer.from(result.coverB64,'base64'),mp4=Buffer.from(result.mp4B64,'base64')
     if(cover.length>2*1024*1024||mp4.length>MAX_INPUT_BYTES)throw new MediaError('MEDIA_OUTPUT_SIZE','Binary output exceeds limits')
     const header=Buffer.from(JSON.stringify({version:1,pairId:result.pairId,stillTime:result.stillTime,video:result.video,coverLength:cover.length,mp4Length:mp4.length}))
     const total=4+header.length+cover.length+mp4.length
     if(header.length>4096||total>19*1024*1024)throw new MediaError('MEDIA_RESPONSE_SIZE','Android binary response exceeds limits')
     const prefix=Buffer.alloc(4);prefix.writeUInt32BE(header.length)
     res.writeHead(200,{'Content-Type':'application/vnd.linggan.motion-pair','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Length':total})
     res.write(prefix);res.write(header);res.write(cover);res.end(mp4)
    }else send(200,result)
    return
   }
   const result=await processVideo(video,pairId as string,options)
   if(Buffer.byteLength(JSON.stringify(result))>MAX_RESPONSE_BYTES)throw new MediaError('MEDIA_RESPONSE_SIZE','Response too large')
   if(req.headers.accept?.split(',').map(x=>x.trim()).includes('application/vnd.linggan.live-pair')){
    const cover=Buffer.from(result.coverB64,'base64'),mov=Buffer.from(result.movB64,'base64')
    if(cover.length>2*1024*1024||mov.length>MAX_INPUT_BYTES)throw new MediaError('MEDIA_OUTPUT_SIZE','Binary output exceeds limits')
    const header=Buffer.from(JSON.stringify({version:1,pairId:result.pairId,stillTime:result.stillTime,video:result.video,coverLength:cover.length,movLength:mov.length}))
    if(header.length>4096)throw new MediaError('MEDIA_RESPONSE_SIZE','Binary header exceeds limits')
    const prefix=Buffer.alloc(4);prefix.writeUInt32BE(header.length)
    res.writeHead(200,{'Content-Type':'application/vnd.linggan.live-pair','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Content-Length':4+header.length+cover.length+mov.length})
    res.write(prefix);res.write(header);res.write(cover);res.end(mov)
   }else send(200,result)
  }catch(error){if(error instanceof MediaError)send(error.status,{error:error.code});else send(422,{error:'INVALID_MEDIA'})}
  finally{clearTimeout(uploadTimer);busy=false}
 })
 server.requestTimeout=15000;server.headersTimeout=10000;server.keepAliveTimeout=5000;server.maxHeadersCount=32
 return server
}

export async function startMediaServer(){
 const host=process.env.MEDIA_PROCESSOR_HOST??'127.0.0.1',port=Number(process.env.MEDIA_PROCESSOR_PORT??8791)
 if(!['127.0.0.1','0.0.0.0','::1'].includes(host)||!Number.isInteger(port)||port<1||port>65535)throw new Error('Invalid media processor listen address')
 const server=createMediaServer({token:process.env.MEDIA_PROCESSOR_TOKEN??''})
 await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(port,host,()=>resolve())})
 console.log(`Native media processor listening on ${host}:${port}`)
 const stop=()=>{server.close();server.closeIdleConnections();setTimeout(()=>process.exit(0),95000).unref()}
 process.once('SIGINT',stop);process.once('SIGTERM',stop)
 return server
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)startMediaServer().catch(()=>{console.error('Native media processor failed to start');process.exitCode=1})
