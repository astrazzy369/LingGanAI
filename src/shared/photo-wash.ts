export interface WashChoice{model:string;expectedPoints:number;location?:NonNullable<WashSettings['location']>;clearCredentials?:boolean}
// Reserved by the media service. Names such as IMG_0001.jpg can also be user uploads.
export const washOutputPrefix = 'wash-output-'
export const isWashedImage = (assetId:string) => assetId.startsWith(washOutputPrefix)
export interface WashSettings{model:string;timeMode:'current'|'original'|'custom';capturedAt:string;interval:'seconds'|'minutes';location:{lat:number;lng:number;address:string;crs?:'wgs84'|'gcj02'|'bd09'}|null;gpsMode:'preserve'|'clear';simulateDetails:boolean;webp:'skip'|'convert';clearCredentials:boolean}
export const washModels=['iPhone 16 Pro','iPhone 16 Pro Max','iPhone 16','iPhone 16 Plus','iPhone 16e','iPhone 15','iPhone 15 Plus','iPhone 15 Pro','iPhone 15 Pro Max','iPhone 17','iPhone 17e','iPhone 17 Pro','iPhone 17 Pro Max','iPhone Air','iPhone 18 Pro','iPhone 18 Pro Max','iPhone Duo']
export const defaultWashSettings:WashSettings={model:'',timeMode:'current',capturedAt:'',interval:'seconds',location:null,gpsMode:'preserve',simulateDetails:false,webp:'skip',clearCredentials:false}
export function beijingWashTime(ms:number){return new Date(ms+8*3600000).toISOString().slice(0,19).replace(/-/g,':').replace('T',' ')}
export function parseWashSettings(value:unknown):WashSettings{
 if(!value||typeof value!=='object'||Array.isArray(value))throw Error('洗图参数不正确')
 const s=structuredClone(value) as WashSettings
 if(s.timeMode==='custom'&&typeof s.capturedAt==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(s.capturedAt))s.capturedAt+=':00'
 if(Object.keys(s).some(k=>!Object.hasOwn(defaultWashSettings,k))||typeof s.model!=='string'||s.model!==''&&!washModels.includes(s.model)||!['current','original','custom'].includes(s.timeMode)||!['seconds','minutes'].includes(s.interval)||!['skip','convert'].includes(s.webp)||!['clear','preserve'].includes(s.gpsMode)||typeof s.simulateDetails!=='boolean'||typeof s.clearCredentials!=='boolean'||typeof s.capturedAt!=='string'||s.capturedAt.length>30)throw Error('洗图参数不正确')
 if(s.timeMode==='custom'){
  const stamp=Date.parse(s.capturedAt+'+08:00')
  if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(s.capturedAt)||!Number.isFinite(stamp)||beijingWashTime(stamp)!==s.capturedAt.replace(/-/g,':').replace('T',' '))throw Error('请输入有效的北京时间，精确到秒')
 }
 if(s.location!==null){const l=s.location;if(!l||typeof l!=='object'||Object.keys(l).some(k=>!['lat','lng','address','crs'].includes(k))||!Number.isFinite(l.lat)||!Number.isFinite(l.lng)||Math.abs(l.lat)>90||Math.abs(l.lng)>180||typeof l.address!=='string'||l.address.length>500||/[\r\n\0]/.test(l.address)||l.crs!==undefined&&!['wgs84','gcj02','bd09'].includes(l.crs))throw Error('地点或经纬度不正确')}
 return structuredClone(s)
}
export interface WashItem{charged?:number;sourceId:string;name:string;time:string;filename:string;status:'pending'|'success'|'skipped'|'failed';outputId?:string;message?:string;converted?:boolean;pixelHash?:string;capturedAt?:string}
export interface WashBatch{id:string;status:'ready'|'running'|'done';version:number;settings:WashSettings;items:WashItem[];createdAt:number;updatedAt:number;leaseUntil:number}
