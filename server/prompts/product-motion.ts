import {basicMotion} from './community-motion'
import type {OutfitSettings} from './outfit'

export function productMotion(settings: OutfitSettings, english:boolean, _jewelry:boolean, _subject?:string) {
  return basicMotion(settings.motionType, settings.motionAmplitude, english)
}
