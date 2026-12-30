import {guidance as resolveGuidance,type AdapterRules} from '../../src/shared/prompt-adapters'
import type {Overrides} from '../../src/shared/prompt-scopes'

// Community model overrides are entirely user-authored.
export const adapterRules:AdapterRules={outfitRules:{},productMotion:'',productExclusions:''}
export function guidance(overrides:Overrides,area:string,subject:string,requested:string){
 return resolveGuidance(overrides,area,subject,requested,adapterRules)
}
