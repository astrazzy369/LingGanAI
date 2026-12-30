import {check} from '../core.mjs'
import {existsSync} from 'node:fs'
import {writeFile,rename} from 'node:fs/promises'
import {setTimeout as sleep} from 'node:timers/promises'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'

export async function collectVideo(api,task,path,receipt,failed){
    const end=Date.now()+(api.timeout||900)*1000
    while(!existsSync(path)){
     check(Date.now()<end,'视频仍在排队，重新打开分镜可查询原任务')
     const info=await api.status(task)
     if(['failed','failure','cancelled','canceled'].includes(info.status)){failed();check(false,'视频生成失败，原任务不会自动重发')}
     if(['completed','succeeded','success'].includes(info.status)){
      receipt(info)
      const bytes=await api.download(task)
      check(bytes.subarray(4,8).toString()==='ftyp','未取到有效 MP4，可重新获取原任务')
      await writeFile(path+'.part',bytes)
      const {stdout}=await promisify(execFile)('ffprobe',['-v','error','-protocol_whitelist','file','-select_streams','v:0','-show_entries','stream=width,height,duration','-of','json',path+'.part'],{windowsHide:true,timeout:30000})
      const stream=JSON.parse(stdout).streams[0]
      check(stream?.width>0&&stream.height>0&&Number(stream.duration)>0,'视频数据不完整')
      await rename(path+'.part',path)
      break
     }
     check(['queued','submitted','not_start','pending','in_progress','processing','running'].includes(info.status),'任务状态待核对')
     await sleep(5000)
    }
}
