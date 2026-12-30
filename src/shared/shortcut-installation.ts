export interface ShortcutInstallUrls{single:string;batch:string}
export function iCloudShortcutUrl(value:unknown){
 if(typeof value!=='string'||value.length>300)return undefined
 const text=value.trim();if(!/^https:\/\/www\.icloud\.com\/shortcuts\/[a-f0-9]{32}\/?$/i.test(text))return undefined
 const url=new URL(text);return 'https://www.icloud.com/shortcuts/'+url.pathname.split('/')[2].toLowerCase()
}
export function parseShortcutInstallUrls(value:unknown):ShortcutInstallUrls{
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(k=>!['single','batch'].includes(k)))throw Error('请分别填写单张和批量快捷指令链接')
 const input=value as Record<string,unknown>,result:ShortcutInstallUrls={single:'',batch:''}
 for(const key of ['single','batch'] as const){if(typeof input[key]!=='string')throw Error('快捷指令链接格式不正确');if(input[key].trim()==='')continue;const url=iCloudShortcutUrl(input[key]);if(!url)throw Error('仅支持https://www.icloud.com/shortcuts/开头的32位分享链接');result[key]=url}
 if(result.single&&result.single===result.batch)throw Error('单张和批量请分别使用对应快捷指令的分享链接')
 return result
}
