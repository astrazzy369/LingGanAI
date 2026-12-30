import {execFileSync} from 'node:child_process'
import {existsSync} from 'node:fs'
import {resolve} from 'node:path'
import {safePath,scan,validate} from './release-guard.mjs'

const binary=/\.(?:jpe?g|webp|png|gif|wasm|mp[34]|ogg|webm|mov|zip|ico|woff2?)$/i
export function indexBytes(path,bytes){
 if(binary.test(path)||bytes.includes(0))return bytes
 // Validate UTF-8 before normalizing CRLF. Never replace invalid bytes silently.
 new TextDecoder('utf-8',{fatal:true}).decode(bytes)
 return Buffer.from(bytes.toString('utf8').replaceAll('\r\n','\n'))
}
const split=b=>b.toString('utf8').split('\0').filter(Boolean)
export async function verifyIndex(dir,entries,strict=false){
 if(!existsSync(resolve(dir,'.git'))){
  if(strict)throw Error('请在已初始化并暂存文件的独立社区版仓库中进行公开检查')
  return null
 }
 const git=(args,input)=>execFileSync('git',['--no-replace-objects',...args],{
  cwd:dir,input,maxBuffer:64*1024*1024,stdio:['pipe','pipe','pipe'],windowsHide:true,
  env:{...process.env,GIT_NO_LAZY_FETCH:'1'}
 })
 const ls=(...args)=>split(git(['ls-files','-z',...args]))
 const names=new Set(ls('--cached','--others','--exclude-standard'))
 for(const k of names)safePath(k)
 for(const k of Object.keys(entries))if(!names.has(k))throw Error('Git 遗漏文件 '+k)
 const checked=new Set()
 function parse(record,history){
  const tab=record.indexOf('\t'),k=record.slice(tab+1)
  if(tab<1)throw Error('Git 路径格式异常')
  safePath(k)
  const [mode,b,c]=record.slice(0,tab).split(' ')
  if(!/^100(644|755)$/.test(mode)||(history?b!=='blob':c!=='0'))throw Error('Git 包含链接、子模块或冲突')
  return [k,history?c:b]
 }
 // Batch to avoid starting a separate process for every source file on Windows.
 async function inspect(rows,history){
  for(let i=0;i<rows.length;i+=16){
   const group=rows.slice(i,i+16)
   const data=git(['cat-file','--batch'],group.map(r=>r[1]+'\n').join(''))
   let pos=0
   for(const [path,oid] of group){
    const end=data.indexOf(10,pos)
    const [actual,type,size]=data.subarray(pos,end).toString().split(' ')
    if(end<pos||actual!==oid||type!=='blob'||!/^\d+$/.test(size)||+size>3_000_000)throw Error('Git 对象异常')
    const raw=data.subarray(end+1,end+1+Number(size))
    pos=end+2+Number(size)
    if(data[pos-1]!==10)throw Error('Git 对象不完整')
    if(history)await validate(path,raw)
    else if(!Object.hasOwn(entries,path)||!indexBytes(path,entries[path]).equals(indexBytes(path,raw)))throw Error('Git 暂存内容与工作区不一致 '+path)
    checked.add(oid+'\0'+path)
   }
  }
 }
 const staged=ls('--stage').map(row=>parse(row,false))
 if(strict&&staged.length!==names.size)throw Error('候选文件尚未全部纳入索引')
 await inspect(staged,false)
 let commits=0
 if(strict){
  if(git(['rev-parse','--is-shallow-repository']).toString().trim()!=='false')throw Error('公开检查需要完整的本地版本历史')
  const revisions=git(['rev-list','--all']).toString().trim().split('\n').filter(Boolean)
  for(const rev of revisions){
   scan('Git 提交说明',git(['show','-s','--format=%B',rev]))
   const tree=split(git(['ls-tree','-rz',rev])).map(row=>parse(row,true))
   await inspect(tree.filter(([k,oid])=>!checked.has(oid+'\0'+k)),true)
   commits++
  }
 }
 return {files:names.size,staged:staged.length,commits}
}
