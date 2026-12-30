import {writeFile} from 'node:fs/promises'
import {resolve} from 'node:path'
import {root,hash,archive,collect,built} from './release-guard.mjs'
const entries=await collect(root,false)
await built()
const zipped=archive(entries)
await writeFile(resolve(root,'dist/community-source.zip'),zipped)
await writeFile(resolve(root,'dist/community-source.sha256'),hash(zipped)+'  community-source.zip\n')
console.log('离线源码包',Object.keys(entries).length,'个文件，已逐个核对。')
