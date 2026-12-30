import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync,writeFileSync,rmSync,mkdirSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {indexBytes,verifyIndex} from '../scripts/release-index.mjs'
import {validate} from '../scripts/release-guard.mjs'

test('Git newline conversion is text only and archived licenses are pinned',async()=>{
 const a=Buffer.from([0xfe,13,10]),b=Buffer.from([0xff,10])
 for(const ext of ['jpg','png','webp','gif','wasm'])assert.ok(!indexBytes('asset.'+ext,a).equals(indexBytes('asset.'+ext,b)))
 assert.deepEqual(indexBytes('a.md',Buffer.from('a\r\n')),Buffer.from('a\n'))
 for(const f of ['licenses/third-party/NOTICES.md','licenses/CC-BY-4.0.txt'])await assert.rejects(validate(f,Buffer.from('changed')))
})
test('publication checks require an independent index and inspect older commits',async t=>{
 const proc={...process.env}
 for(const key of Object.keys(proc))if(key.startsWith('GIT_'))delete proc[key]
 const dir=mkdtempSync(join(tmpdir(),'community-index-'))
 const git=(...args:string[])=>execFileSync('git',['-c','core.autocrlf=false','-c','user.name=Demo','-c','user.email=demo@example.test','-c','commit.gpgSign=false','-c','core.hooksPath=.no-hooks',...args],{cwd:dir,env:proc,stdio:'pipe'})
 try{
  const file='README.md',bytes=Buffer.from('Demo\n'),entries={[file]:bytes}
  assert.equal(await verifyIndex(dir,entries),null)
  await assert.rejects(verifyIndex(dir,entries,true),/独立社区版/)
  try{git('--version')}catch(e:any){if(e.code==='ENOENT'){t.skip('Git 未安装');return}throw e}
  git('init','-q')
  writeFileSync(join(dir,file),bytes)
  await assert.rejects(verifyIndex(dir,entries,true),/纳入索引/)
  git('add',file)
  assert.equal((await verifyIndex(dir,entries,true))?.staged,1)
  await assert.rejects(verifyIndex(dir,{[file]:Buffer.from('edited')},true),/不一致/)
  git('commit','-qm','first')
  assert.equal((await verifyIndex(dir,entries,true))?.commits,1)
  mkdirSync(join(dir,'docs'))
  writeFileSync(join(dir,'docs','private.txt'),'temporary')
  git('add','-f','docs/private.txt')
  git('commit','-qm','test prior history')
  git('rm','docs/private.txt')
  git('commit','-qm','restore tree')
  await assert.rejects(verifyIndex(dir,entries,true),/不在发布范围/)
 }finally{rmSync(dir,{recursive:true,force:true,maxRetries:3})}
})
