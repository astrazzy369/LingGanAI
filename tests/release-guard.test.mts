import {test} from 'node:test'
import assert from 'node:assert/strict'
import {scan,safePath,validate,digest} from '../scripts/release-guard.mjs'

test('release checks reject sensitive values without logging the content',()=>{
 const value='a'.repeat(35)
 for(const s of ['sk-'+value,'ghp_'+value,'Bearer '+value,'apiKey="'+value+'"','-----BEGIN PRIVATE'+' KEY-----\n'+value,'a@'+'personal.cn','https:'+'//a:'+value+'@example.com','a\0b']){
  assert.throws(()=>scan('fixture',Buffer.from(s)),(e:Error)=>!e.message.includes(value)&&!e.message.includes(s))
 }
 scan('fixture',Buffer.from('example@community.invalid'))
})
test('only approved relative files and exact sample photos are accepted',async()=>{
 for(const k of ['.local/rights.json','../README.md','server/extra.json','media/extra.jpg','tests/.env','server\\test.ts','migrations/export.sql'])assert.throws(()=>safePath(k))
 safePath('README.md')
 for(const path of ['media/home-photos/soda.jpg','media/gallery/emerald.webp','docs/screenshots/flow.gif','docs/screenshots/gallery.webp'])
  await assert.rejects(validate(path,Buffer.from('changed')),/媒体文件摘要不符/)
 assert.notEqual(digest({x:Buffer.from('one')}),digest({x:Buffer.from('two')}))
})
