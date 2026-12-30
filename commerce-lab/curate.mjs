// Local operator provisioning only. No browser route can grant roles.
import {DatabaseSync} from 'node:sqlite'
import {fileURLToPath} from 'node:url'
const [, ,code,role]=process.argv
if(!/^[a-f0-9]{24}$/.test(code)||!['editor','member','guest'].includes(role))throw Error('用法 node curate.mjs 工作区编号 editor|member|guest')
const db=new DatabaseSync(fileURLToPath(new URL('./.state/workflows-v9/lab.sqlite',import.meta.url)),{open:true})
db.prepare('INSERT OR REPLACE INTO gallery_roles VALUES(?,?)').run(code,role)
db.close()
console.log('已更新该工作区的画廊权限，重新打开技能市场生效。')
