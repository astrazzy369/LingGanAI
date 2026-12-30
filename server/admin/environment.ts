import type {Env} from '../../src/worker/env'
import {legacyCanvas} from '../commerce/mode'
import {redfoxView} from '../selection/settings'
import release from '../../src/shared/release.json'

// Aggregate only. Do not return deployment bindings, account IDs, keys or source URLs.
export async function environmentState(env:Env){
 const db=env.DB
 const hk='HK_METRICS' in env
 const [tracker,summary,redfox]=await Promise.all([
  db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").bind(hk?'hk_history':'d1_migrations').first(),
  db.prepare(`SELECT
   (SELECT COUNT(*) FROM prompt_templates WHERE active_version_id IS NOT NULL) prompts,
   (SELECT COUNT(*) FROM inspiration_templates WHERE status='published') templates,
   (SELECT COUNT(*) FROM hot_titles WHERE published=1) titles,
   (SELECT COUNT(*) FROM studio_jobs WHERE state='queued') queued,
   (SELECT COUNT(*) FROM studio_jobs WHERE state='running') running,
   EXISTS(SELECT 1 FROM active_platform) published`).first(),
  redfoxView(env)
 ])
 const migrations=tracker?await db.prepare(hk?'SELECT COUNT(*) n FROM hk_history':'SELECT COUNT(*) n FROM d1_migrations').first<number>('n'):null
 const scheduled=Object.entries(redfox.schedules).filter(([,s])=>s.enabled).map(([name])=>name)
 const maintenance=env.APP_ENV==='staging'?await db.prepare(`SELECT updated_at AS at,
   json_extract(value_json,'$.state') AS state,json_extract(value_json,'$.dueGroups') AS dueGroups
   FROM system_settings WHERE key='staging.maintenance.v1'`).first():null
 return {...summary,migrations,scheduled,maintenance,version:release.version,environment:env.APP_ENV,
  canvas:legacyCanvas(env)?'legacy':'integrated',queueBound:!!env.VIDEO_QUEUE,
  media:env.MEDIA_PROCESSOR?'binding':env.MEDIA_PROCESSOR_URL?'url':'missing',at:Date.now()}
}
