type Pool='network'|'imageDownload'|'videoDownload'|'poll'
type Host={lgResource?:<T>(lane:Pool,fn:()=>Promise<T>)=>Promise<T>,lgMonitor?:()=>{host:number;reason:string;at?:number;cpu:number;mem:number;rss:number;limit:number;running:number;ready:number;avg:number;pools:{lane:string;n:number}[]}}
export function resource<T>(lane:Pool,fn:()=>Promise<T>){
 const run=(globalThis as Host).lgResource
 return run?run(lane,fn):fn()
}
export function monitor(){return (globalThis as Host).lgMonitor?.()}
