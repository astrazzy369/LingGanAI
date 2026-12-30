// The templates editor and the local bootstrap share these bilingual defaults.
export const motionOptions = {
  subtle: {
    gentle: ['延续画面中可见的细小动作，随即放松。静物保持原位。', 'Any motion already visible slows to rest. Objects on a surface stay in place.'],
    moderate: ['沿当前动作方向自然移动一点，再停稳。没有动作时只保留手持感。', 'A small continuation of the initial gesture eases to a stop. If there is no gesture, only the handheld framing drifts slightly.']
  },
  camera: {
    gentle: ['主体保持原位，镜头缓慢向侧面挪动一点。', 'The subject holds its position as the camera drifts very slowly to one side.'],
    moderate: ['主体不动，观察点以缓速向侧面移动，逐渐停下。', 'The camera makes a short, slow lateral move past the stationary subject and gradually comes to rest.']
  },
  product: {
    gentle: ['近乎静止地展示物件，保留现有表面质感。', 'A nearly still view shows the original surface texture of the object.'],
    moderate: ['缓慢靠近一点展示物件细节，始终保留可见轮廓。', 'A slow, short push toward the object reveals surface detail while keeping its visible outline in frame.']
  }
} as const

export function basicMotion(type:string | undefined, amplitude:string | undefined, english:boolean) {
  const mode = type === 'camera' || type === 'product' ? type : 'subtle'
  return motionOptions[mode][amplitude === 'moderate' ? 'moderate' : 'gentle'][english ? 1 : 0]
}

// Expose all six combinations in the photography editor without copying six
// identical strings into every category in the source tree.
export function withLiveProfiles<T extends {profiles: Record<string,object>}>(photo:T) {
  const motion = Object.fromEntries(Object.entries(motionOptions).flatMap(([action,levels])=>
    Object.entries(levels).map(([strength,[zh,en]])=>[action+'-'+strength,{zh,en}])
  ))
  const profiles = Object.fromEntries(Object.entries(photo.profiles).map(([key,values])=>[
    key, {...values, motion:structuredClone(motion),liveZh:'',liveEn:''}
  ]))
  return {...photo,profiles}
}
