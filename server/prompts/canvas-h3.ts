import {compileSkills,type Release} from './skills'
import type {SkillContext} from '../../src/shared/skills'

// Canvas skills describe only what must carry over between references.
// A node's shot list, timeline and other authored fields stay intact.
export function compileCanvasReference(release:Release|null,context:SkillContext) {
  return compileSkills(release,context,[])
}

export function mergeCanvasReference(prompt:string,prefix:string) {
  if(!prefix)return prompt
  const scene=JSON.parse(prompt)
  scene.retention_analysis+=' '+prefix
  return JSON.stringify(scene)
}
