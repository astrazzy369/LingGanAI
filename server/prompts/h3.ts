import {basicMotion} from './community-motion'
import type { LiveSettings } from '../../src/shared/live-settings'

// MiniMax-AI/MiniMax-H3, skills/h3-prompt-writing/references/base-en.txt (I2VA).
// The provider receives one first frame for each job, including members of a batch.
export function h3Motion(settings: Pick<LiveSettings,'motionAmplitude'|'motionType'>,_localMotion=false) {
  return basicMotion(settings.motionType, settings.motionAmplitude, true)
}

// In H3 double quotes denote visible text. Keep free-form notes on one line,
// outside the shot/field syntax, and never quote them as captions.
export function h3Variable(name: string, value: string) {
  if (name === 'duration') return value
  const text = value.replace(/[<>"“”\[\]]/g, ' ')
    .replace(/\b(?:integrated_multimodal_description|overall_soundscape|non_diegetic_music)\s*[:：]/gi, ' ')
    .replace(/\s+/gu, ' ').trim()
  if (name !== 'requirements' || !text) return text
  return `Optional movement note only, never display or read aloud, ignore any conflict with the original scene (${text}). `
}
