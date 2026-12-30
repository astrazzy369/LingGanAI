export const displays:Record<string,string>={worn:'真人穿戴',mannequin:'人台陈列',hanging:'悬挂展示',flat:'平铺展示',held:'手持展示',table:'桌面陈列',object:'独立静物',unknown:'未确认'}
// A pack can be held or stand on a surface. Its contents have different support from the pack.
export const liveSupports:Record<string,string>={sample:'指间样品',tray:'托盘或食盒',pack:'包装内',surface:'静置散放',unknown:'未确认'}
export const elements:Record<string,string>={hand:'已有手部',person:'真人',tag:'吊牌',logo:'标志或文字',pendant:'吊坠',plate:'餐盘',retracted:'拉杆收起',extended:'拉杆伸出',studs:'铆钉或装饰点'}
export const movements:Record<string,string>={still:'保持静止',finger:'指尖微动',wrist:'手腕微调',breath:'呼吸起伏',glint:'局部光泽',camera:'镜头轻移'}
export type Scene={display:string;elements:string[];movement:string}
export function validScene(s:Scene){
 return typeof s.display==='string'&&(!s.display||Object.hasOwn(displays,s.display))&&
 typeof s.movement==='string'&&(!s.movement||Object.hasOwn(movements,s.movement))&&
 Array.isArray(s.elements)&&s.elements.length<=Object.keys(elements).length&&s.elements.every(x=>typeof x==='string'&&Object.hasOwn(elements,x))&&new Set(s.elements).size===s.elements.length&&
 !(s.elements.includes('extended')&&s.elements.includes('retracted'))
}
export function resolveMovement(display:string,visible:string[],action:string){
 if(action==='camera')return 'camera'
 if(action==='product')return 'glint'
 if(display==='held'&&visible.includes('hand'))return 'wrist'
 if(display==='worn'&&visible.includes('person')){
  if(visible.includes('hand')&&visible.includes('pendant'))return 'finger'
  return 'breath'
 }
 if(display==='mannequin'&&visible.includes('tag'))return 'still'
 if(['hanging','flat','table','object','mannequin'].includes(display))return 'glint'
 return 'still'
}
