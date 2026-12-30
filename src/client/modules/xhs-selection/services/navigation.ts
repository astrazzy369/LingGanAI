export const rankingPath='/app/tools/xhs-selection/rankings'
export const rankingSorts=[{value:'add_interactive',label:'新增互动'},{value:'like',label:'累计点赞'},{value:'comment',label:'累计评论'},{value:'collected',label:'累计收藏'},{value:'share',label:'累计分享'}] as const
export interface RankingFilters {date:string;category:string;keyword:string;sort:string;page:number}
const text=(value:unknown,max:number)=>typeof value==='string'?value.trim().slice(0,max):''
export function parseRankingQuery(query:Record<string,unknown>):RankingFilters{
  const date=text(query.date,10),parsed=new Date(date+'T00:00:00Z'),page=text(query.page,20),sort=text(query.sort,30)
  return {date:/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(parsed.getTime())&&parsed.toISOString().slice(0,10)===date?date:'',category:text(query.category,30),keyword:text(query.keyword,100),sort:rankingSorts.some(x=>x.value===sort)?sort:'add_interactive',page:/^[1-9]\d*$/.test(page)&&Number(page)<=10000?Number(page):1}
}
export function rankingQuery(filters:RankingFilters):Record<string,string>{
  return {...(filters.date?{date:filters.date}:{}),...(filters.category?{category:filters.category}:{}),...(filters.keyword?{keyword:filters.keyword}:{}),...(filters.sort!=='add_interactive'?{sort:filters.sort}:{}),...(filters.page>1?{page:String(filters.page)}:{})}
}
export function rankingReturn(value:unknown){
  if(typeof value!=='string'||!value.startsWith('/')||value.startsWith('//'))return rankingPath
  try{
    const url=new URL(value,'https://local.invalid')
    if(url.origin!=='https://local.invalid'||url.pathname!==rankingPath)return rankingPath
    const query=new URLSearchParams(rankingQuery(parseRankingQuery(Object.fromEntries(url.searchParams))))
    return rankingPath+(query.size?'?'+query:'')
  }catch{return rankingPath}
}
