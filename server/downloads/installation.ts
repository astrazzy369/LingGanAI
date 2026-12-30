import type {Env} from '../../src/worker/env'
import {iCloudShortcutUrl,parseShortcutInstallUrls,type ShortcutInstallUrls} from '../../src/shared/shortcut-installation'
export async function shortcutInstallation(env:Env):Promise<{value:ShortcutInstallUrls;version:number;source:'database'|'environment'|'invalid'}>{
 const row=await env.DB.prepare("SELECT value_json,version FROM system_settings WHERE key='shortcut_install_urls'").first<{value_json:string;version:number}>()
 if(row){try{return {value:parseShortcutInstallUrls(JSON.parse(row.value_json)),version:row.version,source:'database'}}catch{return {value:{single:'',batch:''},version:row.version,source:'invalid'}}}
 // The legacy link has always represented the single shortcut. Never reuse it
 // for a batch download whose runtime calls a different shortcut name.
 const single=iCloudShortcutUrl(env.LIVE_SINGLE_SHORTCUT_ICLOUD_URL??env.LIVE_SHORTCUT_ICLOUD_URL)??'',batch=iCloudShortcutUrl(env.LIVE_BATCH_SHORTCUT_ICLOUD_URL)??''
 return {value:{single,batch:batch===single?'':batch},version:0,source:'environment'}
}
