export interface LiveCut {startMs:number;endMs:number;speed:number}
export function cutFrames(cut:LiveCut,duration:number){
 const {startMs,endMs,speed}=cut
 if(!Number.isInteger(startMs)||!Number.isInteger(endMs)||startMs<0||endMs>Math.round(duration*1000)||endMs<=startMs||
    !Number.isFinite(speed)||speed<0.5||speed>2||Math.abs(speed*100-Math.round(speed*100))>1e-6)return 0
 const seconds=(endMs-startMs)/1000/speed
 return seconds>=1&&seconds<=12?Math.round(seconds*24):0
}

// Cover frames belong to the 24 fps delivered clip, not the original timeline.
export const coverTimeSeconds=(frame:number)=>Math.ceil(frame*1000/24)/1000
export function coverFrameAt(cut:LiveCut,ms:number,frames:number){
 return Math.max(0,Math.min(frames-1,Math.round((ms-cut.startMs)*24/(1000*cut.speed))))
}
export function coverSourceMs(cut:LiveCut,frame:number){
 return Math.min(cut.endMs-1,cut.startMs+frame*1000*cut.speed/24)
}
