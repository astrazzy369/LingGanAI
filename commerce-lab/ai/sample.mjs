import {randomUUID} from 'node:crypto'
import {join,extname} from 'node:path'
import {readFileSync,copyFileSync,existsSync} from 'node:fs'
import {defaults,check,ids} from '../core.mjs'

// Only the bundled pearl illustration sample is offered. No access to other projects.
export function showcase(root,dir,db,o){
 const base=join(root,'../outputs/commerce-cloud-v1')
 const manifest=join(base,'sample.json')
 check(existsSync(manifest),'本机未安装示例套装')
 const config={...defaults(),engine:'cloud',strategy:'sheet',confirmed:true,mode:'full'}
 const {slots}=JSON.parse(readFileSync(manifest,'utf8'))
 const order=ids(config)
 const names=new Map()
 for(const id of order){
   const slot=slots[id],v=slot.versions[slot.current]
   slots[id]={current:0,versions:[v]}
   if(!v.file)continue
   const ext=extname(v.file)
   check(['.jpg','.mp4'].includes(ext))
   const f=randomUUID()+ext
   copyFileSync(join(base,id+ext),join(dir,f))
   db.prepare('INSERT INTO assets VALUES(?,?)').run(f,o)
   names.set(v.file,f);v.file=f
 }
 for(const id of order){
   const v=slots[id].versions[0]
   if(v.cover)v.cover=names.get(v.cover)
   for(const k of Object.keys(v.refs))v.refs[k]=names.get(v.refs[k])
 }
 return {id:randomUUID(),name:'珍珠项链 · 云端实测',verified:true,revision:0,config,slots,order,errors:{},state:'done',copyReady:true}
}
