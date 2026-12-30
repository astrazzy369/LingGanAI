// Store millionths of a yuan. A missing price, invalid currency or finer precision
// cannot be silently booked as zero or rounded up to a cent.
export function cnyMicros(usage:unknown):number|null{
 if(!usage||typeof usage!=='object')return null
 const {amount,currency}=usage as Record<string,unknown>
 if(typeof currency!=='string'||!['CNY','RMB','¥','￥'].includes(currency.trim().toUpperCase()))return null
 if(typeof amount!=='number'&&typeof amount!=='string')return null
 const parts=/^(\d{1,7})(?:\.(\d{1,6})0*)?$/.exec(String(amount))
 return parts?Number(parts[1])*1000000+Number((parts[2]??'').padEnd(6,'0')):null
}
