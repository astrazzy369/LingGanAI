import {readFile,readdir,lstat} from 'node:fs/promises'
import {createHash} from 'node:crypto'
import {resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {zipSync,unzipSync} from 'fflate'
import sharp from 'sharp'
import files from './release-files.json' with {type:'json'}
import gallery from './gallery-media.json' with {type:'json'}
import screenshots from './readme-media.json' with {type:'json'}
import {homePhotos} from './home-photos.mjs'

export const root=fileURLToPath(new URL('../',import.meta.url))
export const hash=data=>createHash('sha256').update(data).digest('hex')
const photos=new Map(homePhotos.map(p=>['media/home-photos/'+p.filename,p.sha256]))
const media=new Map([...photos,...gallery.map(p=>['media/gallery/'+p.file,p.sha256]),...Object.entries(screenshots).map(([f,h])=>['docs/screenshots/'+f,h])])
const allowed=new Set(files)
// Upstream notices contain public attribution addresses. Only these exact
// reviewed bytes may carry them. Every other sensitive pattern still applies.
const notices='licenses/third-party/NOTICES.md'
const reviewed={
 [notices]:'27de38ab885d0664c1ab51bc00317e16bcc2a849444b0bc5c7f139bf9a762798',
 'licenses/CC-BY-4.0.txt':'9ba9550ad48438d0836ddab3da480b3b69ffa0aac7b7878b5a0039e7ab429411'
}
const skipped=/^(?:\.git|\.local|\.wrangler|\.tmp|\.cache|\.state|\.data[^/]*|backups|coverage|output|dist|node_modules|commerce-lab\/(?:dist-workflows|node_modules))$/
const secretPatterns=[
 /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----(?:\s|\\[rn])*[A-Za-z0-9+/]{10,}/,
 /\b(?:sk-|gh[pousr]_|github_pat_|xox[baprs]-|AIza|glpat-|xai-|sk_live_)[\w-]{16,}/,
 /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/,
 /\bBearer\s+[A-Za-z0-9._~+/=-]{22,}/i,
 /\beyJ[\w-]{10,}\.eyJ[\w-]{8,}\.[\w-]{12,}/,
 /(?:https?|postgres(?:ql)?|mysql|redis|mongodb(?:\+srv)?):\/\/[^\s/:]+:[^\s/@]+@/i,
 /(?:api[_-]?key|access[_-]?token|password|secret|private[_-]?key|client[_-]?secret|authToken)["']?\s*[:=]\s*["'][\w+/=-]{16,}["']/i,
 /[?&](?:x-amz-signature|signature|access_token|api_key)=[\w+/=-]{12,}/i,
 /(?:[A-Z]:[\\/]+Users[\\/]+|\/(?:home|Users)\/)[\w.-]+[\\/]/,
 /(?:^|\s)INSERT\s+INTO\s+["\x60]?(?:users|sessions|provider_credentials|skill_versions|canvas_skill_versions|gallery_templates)\b[^;]{0,340}\bVALUES\s*\(\s*['"][\w-]{18,}/i,
]
export function scan(name,data){
 if(data.includes(0))throw Error('检测到未许可的二进制文件 '+name)
 const text=new TextDecoder('utf-8',{fatal:true}).decode(data)
 for(const [index,pattern] of secretPatterns.entries())if(pattern.test(text))throw Error('敏感内容检查 '+(index+1)+' 未通过 '+name)
 if(name===notices&&hash(data)===reviewed[notices])return
 for(const [,domain] of text.matchAll(/[\w+.-]+@([a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,})\b/gi)){
  if(!/^(?:example\.(?:com|org|net)|(?:[\w-]+\.)*(?:invalid|test))$/i.test(domain))throw Error('疑似个人邮箱 '+name)
 }
}
export function safePath(key){
 if(!allowed.has(key)||key.includes('\\')||key.includes(':')||key.split('/').some(p=>!p||p==='.'||p==='..')||
  (!media.has(key)&&!['licenses/CC-BY-4.0.txt','scripts/windows/Desktop.cs','scripts/windows/Setup.cs'].includes(key)&&!(/^(?:LICENSE|Dockerfile|\.gitignore|\.gitattributes|\.dockerignore)$|\.(?:ts|mts|js|mjs|json|vue|css|svg|html|sql|py|ps1|md|cmd|bat|yaml|yml)$/.test(key)))||
  (key.endsWith('.sql')&&!['migrations/0001_schema.sql','migrations/0002_defaults.sql','server/providers/community-limits.sql'].includes(key)))
  throw Error('文件不在发布范围内，请人工核对清单')
}
export async function validate(name,data){
 safePath(name)
 if(data.length>3_000_000)throw Error('文件过大 '+name)
 if(Object.hasOwn(reviewed,name)&&hash(data)!==reviewed[name])throw Error('许可正文已变化，请重新核对来源')
 if(!media.has(name))return scan(name,data)
 if(hash(data)!==media.get(name))throw Error('媒体文件摘要不符 '+name)
 const m=await sharp(data).metadata()
 if(m.format!==(photos.has(name)?'jpeg':name.endsWith('.gif')?'gif':'webp')||m.exif||m.xmp||m.iptc||m.comments?.length)throw Error('图片格式或元数据异常 '+name)
}
export async function collect(dir=root,strict=true){
 if(allowed.size!==files.length||new Set(files.map(k=>k.toLowerCase())).size!==files.length||photos.size!==4||gallery.length!==12||media.size!==26)throw Error('发布清单重复或不完整')
 const entries=Object.create(null)
 async function visit(prefix){
  for(const e of await readdir(resolve(dir,prefix),{withFileTypes:true})){
   const k=prefix?prefix+'/'+e.name:e.name
   if(skipped.test(k)&&e.isDirectory())continue
   if(!strict&&!prefix&&!allowed.has(k)&&!files.some(f=>f.startsWith(k+'/')))continue
   const file=resolve(dir,k),st=await lstat(file)
   if(st.isSymbolicLink())throw Error('不允许链接文件')
   if(st.isDirectory()){await visit(k);continue}
   safePath(k)
   if(!st.isFile()||st.size>3_000_000||st.nlink!==1)throw Error('文件类型或体积异常 '+k)
   const data=await readFile(file)
   await validate(k,data)
   entries[k]=data
  }
 }
 await visit('')
 for(const k of [...files,...media.keys()])if(!entries[k])throw Error('缺少必要文件 '+k)
 return entries
}
export async function built(){
 const entries={}
 async function visit(k){
  const p=resolve(root,k),stat=await lstat(p)
  if(stat.isSymbolicLink())throw Error('构建目录不能使用链接')
  if(stat.isDirectory()){for(const n of await readdir(p))await visit(k+'/'+n);return}
  if(!stat.isFile())throw Error('异常构建文件')
  const data=await readFile(p)
  if(!/^dist\/client\/(?:.*\/)?(?:linggan-(192|512)\.png|c2pa_bg-[\w-]+\.wasm)$/.test(k))scan(k,data)
  entries[k]=data
 }
 await visit('dist/worker.mjs')
 await visit('dist/client')
 return entries
}
export function archive(entries){
 const filesByName=Object.fromEntries(files.map(k=>[k,entries[k]]))
 const zipped=zipSync(filesByName,{level:6,mtime:new Date(2020,0,1)})
 const copy=unzipSync(zipped)
 if(Object.keys(copy).length!==files.length)throw Error('归档文件数异常')
 for(const f of files)if(hash(copy[f])!==hash(entries[f]))throw Error('打包验证失败 '+f)
 return zipped
}
export function digest(entries){
 const h=createHash('sha256')
 for(const k of Object.keys(entries).sort())h.update(k+'\0'+hash(entries[k])+'\n')
 return h.digest('hex')
}
