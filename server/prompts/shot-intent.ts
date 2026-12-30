import type {Axis,Reshoot} from '../../src/shared/natural-reshoot'

// The camera may follow a new pose and setting when the matching controls
// are unlocked. Never turn a locked setting into a change target.
export function supportingCamera(shot:Reshoot) {
  return shot.goal>1 && shot.targets.includes('background') && shot.targets.includes('pose')
}

export function canAdjust(shot:Reshoot,axis:Axis) {
  if (!shot.allowed.includes(axis)) return false
  return shot.targets.includes(axis) ||
    ((axis==='angle'||axis==='framing') && supportingCamera(shot))
}

// Do not require a particular style or vocabulary. Discard a suggestion that
// clearly directs a change to an explicitly locked region.
const changes:Partial<Record<Reshoot['locked'][number],RegExp>>={
  手部:/换手|转腕|松手|抬手|握紧|改变手势|move (?:the )?hand/i,
  姿势:/转身|起身|坐下|迈步|换姿势|turn around|change pose/i,
  光影:/更换光源|改变光线|重新布光|relight/i,
  背景:/换景|换背景|更换背景|replace (?:the )?background/i,
  面部:/换脸|改变五官|face swap/i,
  发型:/换发型|改发色|change hair/i,
  穿搭:/换装|换衣|change outfit/i,
  镜头角度:/换机位|改变视角|改为俯拍|change (?:the )?angle/i,
  构图:/重构画面|换构图|改成特写|reframe/i
}
export function conflictsWithLocks(shot:Reshoot,text:string) {
  return shot.locked.some(region=>changes[region]?.test(text))
}
