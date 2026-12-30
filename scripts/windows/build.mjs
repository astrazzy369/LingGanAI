import {execFileSync} from 'node:child_process'
import {resolve} from 'node:path'
import {mkdir, writeFile, readFile} from 'node:fs/promises'
import {archive,collect,hash} from '../release-guard.mjs'
import sharp from 'sharp'
if(process.platform!=='win32'||process.arch!=='x64')throw Error('需要 Windows x64 和 .NET Framework 4.8')
const files=await collect(),source=archive(files)
const version=JSON.parse(files['package.json']).version
if(version!=='0.5.0'||!Buffer.from(source).equals(await readFile('dist/community-source.zip')))throw Error('请先构建并核对 V0.5.0 源码包')
const out='output/windows',name='LingGanAI-Community-Setup-'+version+'-x64.exe'
await mkdir(out,{recursive:true})
const png=await sharp(files['src/client/linggan-mark.svg']).resize(256,256).png().toBuffer()
const ico=Buffer.alloc(22)
ico[2]=ico[4]=ico[10]=1
ico[12]=32
ico.writeUInt32LE(png.length,14)
ico[18]=22
await writeFile(out+'/mark.ico',Buffer.concat([ico,png]))
execFileSync(resolve(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),[
 '/nologo','/target:winexe','/platform:x64','/optimize+','/codepage:65001','/warnaserror+',
 '/reference:System.IO.Compression.dll,System.IO.Compression.FileSystem.dll,System.Web.Extensions.dll,System.Net.Http.dll',
 '/resource:dist/community-source.zip,Source','/win32icon:'+out+'/mark.ico','/out:'+out+'/'+name,
 'scripts/windows/Setup.cs','scripts/windows/Desktop.cs'
].map(value=>value.replaceAll('/','\\').replace(/^\\/,'/')),{stdio:'inherit'})
const data=await readFile(out+'/'+name)
const checksum=hash(data)+'  '+name+'\n'
await writeFile(out+'/SHA256SUMS.txt',checksum)
console.log(checksum,'嵌入源码',hash(source))
