import { SelectionError } from '../../services/xhs-selection/auth'
export function parseProviderTime(value:string,timeZone='Asia/Shanghai'){
  const invalid=()=>new SelectionError('COMMENT_INVALID_TIME',502,'评论任务可查询时间无效')
  if(typeof value!=='string'||value.length>50)throw invalid()
  if(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)){
    const date=Date.parse(value.slice(0,10)+'T00:00:00Z'),at=Date.parse(value)
    if(!Number.isFinite(date)||new Date(date).toISOString().slice(0,10)!==value.slice(0,10)||Number(value.slice(11,13))>23||Number(value.slice(14,16))>59||Number(value.slice(17,19))>59||!Number.isFinite(at))throw invalid()
    return at
  }
  const match=/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2}):(\d{2})$/.exec(value)
  if(!match)throw invalid()
  const [year,month,day,hour,minute,second]=match.slice(1).map(Number),base=Date.UTC(year,month-1,day,hour,minute,second)
  const formatter=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'})
  const parts=(at:number)=>Object.fromEntries(formatter.formatToParts(new Date(at)).filter(x=>x.type!=='literal').map(x=>[x.type,Number(x.value)]))
  const rendered=parts(base),offset=Date.UTC(rendered.year,rendered.month-1,rendered.day,rendered.hour,rendered.minute,rendered.second)-base,at=base-offset,check=parts(at)
  if([check.year,check.month,check.day,check.hour,check.minute,check.second].join(',')!==[year,month,day,hour,minute,second].join(','))throw invalid()
  return at
}
export function normalizeComment(row:Record<string,unknown>,opusId:string){
  if(typeof row.noteId!=='string'||row.noteId.toLowerCase()!==opusId.toLowerCase())throw new SelectionError('COMMENT_NOTE_MISMATCH',502,'评论结果不属于预期笔记，未保存本次结果')
  if(typeof row.commentId!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(row.commentId)||typeof row.content!=='string'||!row.content.trim())return null
  const count=(value:unknown)=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:null
  return {external_comment_id:row.commentId,content:row.content.trim().slice(0,4000),source_created_at:typeof row.createTime==='string'&&row.createTime.length<=50?row.createTime:null,like_count:count(row.likeNum),reply_count:count(row.subCommentCount)}
}
