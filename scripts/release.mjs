import {verifyIndex} from './release-index.mjs'
import {readFile,writeFile,mkdir,mkdtemp,rename,lstat} from 'node:fs/promises'
import {resolve,dirname} from 'node:path'
import {root,hash,collect,built,archive,digest} from './release-guard.mjs'
const local=f=>resolve(root,f)
const text=async f=>(await readFile(local(f),'utf8')).trim()
const exists=async f=>{try{await lstat(local(f));return true}catch(e){if(e.code==='ENOENT')return false;throw e}}
const entries=await collect()
const assets=await built()
const source=digest(entries),bundle=digest(assets)
const zip=await readFile(local('dist/community-source.zip'))
if(hash(zip)!==hash(archive(entries))||await text('dist/community-source.sha256')!==hash(zip)+'  community-source.zip')throw Error('源码或压缩包有变化，请重新构建并核对')
const pkg=JSON.parse(entries['package.json']),version=pkg.version
if(JSON.parse(entries['package-lock.json']).packages[''].version!==version||!/^\d+\.\d+\.\d+$/.test(version)||['package-lock.json','src/shared/build-info.json','src/shared/release.json'].some(k=>JSON.parse(entries[k]).version!==version))throw Error('版本记录不一致')
const index=await verifyIndex(root,entries,process.argv.includes('--public'))
if(index)console.log('Git 文件检查通过',index)
else console.log('当前目录无 Git 索引，仅核对清单与磁盘文件')
console.log('本地检查通过',version,Object.keys(entries).length,'个源文件',Object.keys(assets).length,'个构建文件',source)
async function verified(name,fields){
 const path='.local/'+name+'.json'
 if(!await exists(path))return false
 const receipt=JSON.parse(await text(path))
 return receipt.source===source&&fields.every(f=>receipt[f]===true)&&(name!=='private-review'||receipt.bundle===bundle)
}
const privateOK=await verified('private-review',['passed'])
const rightsOK=await verified('rights',['code','brand','photos','dependencies'])
console.log('本机内容复核',privateOK?'通过':'待核对','素材、品牌与许可',rightsOK?'已确认':'待确认')
if(process.argv.includes('--public')&&(!privateOK||!rightsOK))throw Error('公开分发条件未满足。不会执行上传。')
if(process.argv.includes('--prepare')){
 if(!privateOK)throw Error('请先完成当前版本的本机内容复核')
 const parent=local('../linggan-community-release')
 await mkdir(parent,{recursive:true})
 if((await lstat(parent)).isSymbolicLink())throw Error('候选目录不能是链接')
 const temp=await mkdtemp(resolve(parent,'.candidate-'))
 for(const [k,bytes] of Object.entries(entries)){
  const file=resolve(temp,k)
  await mkdir(dirname(file),{recursive:true})
  await writeFile(file,bytes,{flag:'wx'})
 }
 if(digest(await collect(temp))!==source)throw Error('隔离目录复核失败')
 const output=resolve(parent,'v'+version+'-'+source.slice(0,12))
 if(await exists(output))throw Error('候选目录已存在，未覆盖')
 await rename(temp,output)
 console.log('仅本地候选目录',output)
}
