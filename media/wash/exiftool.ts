import {spawn} from 'node:child_process'
import {writeFile,unlink} from 'node:fs/promises'
import {join} from 'node:path'
import {createRequire} from 'node:module'
import {randomUUID} from 'node:crypto'
export type Tags=Record<string,string|number|number[]>
export async function runExif(args:string[],dir:string,deadline=Date.now()+30000):Promise<string>{
 if(deadline<=Date.now())throw Error('照片处理超时')
 if(args.some(a=>/[\r\n\0]/.test(a)))throw Error('INVALID_EXIF_ARGUMENT')
 const file=join(dir,randomUUID()+'.args')
 await writeFile(file,['-charset','filename=utf8','-charset','exif=UTF8',...args].join('\n')+'\n',{flag:'wx'})
 try{return await new Promise((resolve,reject)=>{
  const binary=process.platform==='win32'?createRequire(import.meta.url)('exiftool-vendored.exe'):'exiftool'
  const child=spawn(binary,['-@',file],{shell:false,windowsHide:true,cwd:dir,env:{...process.env,LC_ALL:'C',LC_CTYPE:'C',LANG:'C'},stdio:['ignore','pipe','pipe']})
  let out='',bad=false,failure=false
  const timer=setTimeout(()=>{failure=true;child.kill('SIGKILL')},Math.max(1,deadline-Date.now()))
  child.stdout.on('data',chunk=>{out+=chunk;if(out.length>2*1024*1024){failure=true;child.kill('SIGKILL')}})
  child.stderr.on('data',()=>{bad=true})
  child.on('error',()=>{clearTimeout(timer);reject(Error('照片参数组件不可用'))})
  child.on('close',code=>{clearTimeout(timer);code===0&&!bad&&!failure?resolve(out):reject(Error('照片参数写入或回读失败'))})
 })}finally{await unlink(file).catch(()=>{})}
}
export async function readTags(file:string,dir:string,deadline?:number):Promise<Tags>{return JSON.parse(await runExif(['-j','-G1','-n','-a',file],dir,deadline))[0]}
export async function writeTags(file:string,tags:Tags,dir:string,deadline?:number):Promise<Tags>{
 const json=join(dir,randomUUID()+'.json');await writeFile(json,JSON.stringify([{SourceFile:file,...tags}]),{flag:'wx'})
 try{await runExif(['-n','-overwrite_original','-json='+json,'-q',file],dir,deadline);return await readTags(file,dir,deadline)}finally{await unlink(json).catch(()=>{})}
}
