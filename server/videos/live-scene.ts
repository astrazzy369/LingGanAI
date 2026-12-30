import {resolveMovement,type Scene} from '../../src/shared/live-scene'
import {h3Variable} from '../prompts/h3'

// Read only this asset's saved shot. Never pass its free text to the video model.
export function positiveScene(shot:string){
 return shot.slice(0,6000).split(/[。；，、,\n]/).filter(x=>!/(?:不|禁止|避免|不要|没有|无手|无人(?!台)|不可|请勿|切勿|不得|拒绝|移除|排除|假如|如果)/.test(x)).join('。')
}
export function classifyScene(shot:string,action:string,override=''):Scene{
 const positive=positiveScene(shot)
 const has=(r:RegExp)=>r.test(positive)
 const display=override||(has(/人台|假人|人体模型|模特架/)?'mannequin':
  has(/挂拍|悬挂|衣架|挂架/)?'hanging':has(/平铺|平放俯拍/)?'flat':
  has(/手托|手持(?:展示|商品|产品|物品)|手握(?:住)?(?:产品|商品)|盘底承托|捧着/)?'held':
  has(/真人|佩戴效果|模特穿|原人物|上身试穿|穿着展示|镜面自拍|穿搭展示/)?'worn':
  has(/桌面|台面陈列/)?'table':has(/静物|箱体保持直立|独立陈列|落地展示|独立商品/)?'object':'unknown')
 const elements:string[]=[]
 if(display==='worn')elements.push('person')
 if(display==='held'||(['worn','mannequin'].includes(display)&&has(/指尖|手指|手腕|拇指|单手展示|左手|右手/)))elements.push('hand')
 if(has(/吊牌|挂牌/))elements.push('tag')
 if(has(/品牌字|标志|徽章|刺绣字|印字|字母|logo|商标|吊牌/i))elements.push('logo')
 if(has(/吊坠|坠饰/))elements.push('pendant')
 if(has(/餐盘|盘沿|盘底/))elements.push('plate')
 if(has(/铆钉|烫钻|袋口.{0,12}装饰|裤面.{0,10}亮点/))elements.push('studs')
 if(has(/拉杆[^。]{0,10}(?:收起|收纳|缩回)|(?:收起|收纳|缩回)[^。]{0,6}拉杆/))elements.push('retracted')
 else if(has(/拉杆[^。]{0,6}(?:伸出|拉开|拉起)/))elements.push('extended')
 return {display,elements,movement:resolveMovement(display,elements,action)}
}
export interface LiveFrame{seconds:string;requirements:string;moderate:boolean;h3:boolean;multi:boolean;factory:boolean}
export function renderScene(frame:LiveFrame,rules:string[],movement:string){
 const note=h3Variable('requirements',frame.requirements)
 const cue=movement==='still'?'The frame stays steady.':movement==='camera'?'A slow handheld drift changes the viewpoint.':'The framing stays steady as existing motion settles.'
 const shot=['A continuous '+frame.seconds+'-second view of the original subject.',cue,
  frame.moderate?'Use a short movement.':'Movement is barely noticeable.',...rules,note].filter(Boolean).join(' ')
 if(!frame.h3)return (frame.multi?'@Image 1 ':'')+shot
 return 'For the target video, at 0.00 seconds into the target video, <Picture 1> (from [Shot 1]) is fully referenced.\n\nintegrated_multimodal_description: [Shot 1] '+h3Variable('direction',shot)+'\n\noverall_soundscape: N/A\n\nnon_diegetic_music: N/A'
}
