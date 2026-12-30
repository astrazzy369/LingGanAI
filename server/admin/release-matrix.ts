import type {Env} from '../../src/worker/env'
import release from '../../src/shared/release.json'
async function signature(values:string[]){
 const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(values.join('\n')))
 return [...new Uint8Array(hash)].slice(0,6).map(b=>b.toString(16).padStart(2,'0')).join('')
}
export async function releaseMatrix(env:Env){
 const db=env.DB
 const [safe,active,skills,flags,canvas]=await Promise.all([
  db.prepare("SELECT json_object('at',updated_at,'blocked',json_extract(value_json,'$.blocked'),'runtime',json_extract(value_json,'$.runtime')) AS value_json FROM system_settings WHERE key='ops.security.v1'").first<string>('value_json').catch(()=>null),
  db.prepare("SELECT id||':'||active_version_id item FROM prompt_templates WHERE active_version_id IS NOT NULL ORDER BY id").all<{item:string}>(),
  db.prepare("SELECT s.active,r.enabled,v.name,v.spec FROM skill_state s JOIN skill_releases r ON r.id=s.active JOIN json_each(r.manifest) j JOIN skill_versions v ON v.id=j.value ORDER BY v.name").all<{active:string;enabled:number;name:string;spec:string}>(),
  db.prepare('SELECT r.manifest FROM skill_releases r JOIN skill_state s ON s.active=r.id').first<string>('manifest'),
  db.prepare("SELECT r.id||'|'||r.enabled||'|'||r.manifest||'|'||COALESCE((SELECT group_concat(spec,char(10)) FROM (SELECT v.spec FROM json_each(r.manifest) j JOIN canvas_skill_versions v ON v.id=j.value ORDER BY v.name)),'') value FROM canvas_skill_state s JOIN canvas_skill_releases r ON r.id=s.active WHERE s.id=1").first<string>('value')
 ])
 const specs=skills.results.map(v=>({...v,config:JSON.parse(v.spec)}))
 const manifest=JSON.parse(flags||'{}')
 const fingerprint=(...stages:string[])=>signature(specs.filter(({config})=>stages.length?stages.some(s=>config.stages.includes(s)):config.group==='类目').map(v=>v.name+':'+v.spec))
 const current='local'
 const rows=[{version:release.version,stage:current,env:current,skillRelease:specs[0]?.active,
   canvasSkills:canvas?await signature([canvas]):null,
   skillEngine:await signature([specs[0]?.enabled+'|'+JSON.stringify(manifest)]),
   picture:await fingerprint('image','redo'),planner:await fingerprint('observe','plan'),
   motion:await fingerprint('video'),writing:await fingerprint('copy','title'),categories:await fingerprint(),
   templates:active.results.length,prompts:await signature(active.results.map(r=>r.item))}]
 return {security:safe?JSON.parse(safe):null,rows,current,warning:'',progress:'',hosting:'local',history:release.history,build:null,checked:null,
  lanes:{creation:!!env.STUDIO_QUEUE,capture:!!env.CAPTURE_QUEUE,video:!!env.VIDEO_QUEUE,executor:!!env.JOB_EXECUTORS}}
}
