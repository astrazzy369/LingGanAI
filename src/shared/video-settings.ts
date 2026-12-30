export const videoSizes=['512x512','720x1280','1280x720','480x854','854x480','768x1366','1366x768'] as const
export const videoSeconds=[1,2,3,4,5,6] as const
export const videoProfileKey=(seconds:number,size:string)=>seconds+'s_'+size
