import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {once} from 'node:events'
import {randomUUID} from 'node:crypto'
import {createMediaServer} from '../media/server.ts'
import {validateLivePhotoPair} from '../media/pair-format.ts'
import {validateMotionCover,validateMotionVideo} from '../media/motion-format.ts'

test('本地 FFmpeg 测试图案通过真实媒体服务输出 Apple 配对及 Android 视频',async t=>{
 const token=randomUUID(),server=createMediaServer({token})
 server.listen(0,'127.0.0.1')
 await once(server,'listening')
 t.after(()=>server.close())
 const base='http://127.0.0.1:'+server.address().port
 assert.equal((await (await fetch(base+'/health')).json()).ok,true)
 const clip=spawnSync('ffmpeg',['-hide_banner','-loglevel','error','-nostdin','-f','lavfi','-i','testsrc2=size=480x640:rate=24:duration=3','-c:v','libx264','-threads','2','-pix_fmt','yuv420p','-movflags','frag_keyframe+empty_moov','-f','mp4','pipe:1'],{windowsHide:true,maxBuffer:8*1024*1024})
 assert.equal(clip.status,0,clip.stderr?.toString()||'请安装 FFmpeg')
 for(const path of ['/process','/process/android']){
  const pairId=randomUUID()
  const r=await fetch(base+path,{method:'POST',headers:{'Content-Type':'video/mp4','X-Pair-Id':pairId,Authorization:'Bearer '+token},body:clip.stdout})
  const data=await r.json()
  assert.equal(r.status,200,JSON.stringify(data.error))
  const cover=Buffer.from(data.coverB64,'base64')
  if(path==='/process')validateLivePhotoPair(cover,Buffer.from(data.movB64,'base64'),pairId,data.stillTime)
  else{validateMotionCover(cover);assert.equal(validateMotionVideo(Buffer.from(data.mp4B64,'base64')).width,480)}
 }
})
