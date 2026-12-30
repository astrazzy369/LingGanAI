import type {LiveSettings} from '../../src/shared/live-settings'
import {basicMotion} from './community-motion'

export type OutfitSettings = Pick<LiveSettings,'motionType'|'motionAmplitude'>
export function outfitMotion(settings:OutfitSettings, english:boolean, _legacy=false) {
  return basicMotion(settings.motionType, settings.motionAmplitude, english)
}
