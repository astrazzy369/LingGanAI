// Compatibility exports for the creation orchestrator. The community
// implementation uses the same controls across the entire category tree.
import {isPhotoScene} from '../../src/shared/photo-scenes'
import type {SkillContext} from '../../src/shared/skills'
import type {Reshoot} from '../../src/shared/natural-reshoot'
import type {Release} from './skills'

export function standardApparel(_release:Release|null|undefined,_subject:string,policy?:string) {
  return isPhotoScene(policy)
}
export function apparelPose(_release:Release|null|undefined,_category:string) {
  // All pose defaults come from the editable photography template.
  return false
}
export function apparelContext(_release:Release|null|undefined, c:SkillContext, shot?:Reshoot) {
  if (!shot || !['images','full-note'].includes(c.module)) return
  c.strength=shot.strength
  if (shot.locked.includes('手部')) c.handLocked='yes'
  if (shot.locked.includes('姿势')||!shot.targets.includes('pose')) c.poseLocked='yes'
}
