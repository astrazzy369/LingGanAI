import type { SelectionRepository,Row } from '../../repositories/xhs-selection/index'
import type { Note,SelectionAnalysis,CommentStatus } from '../../../shared/xhs-selection'
import { RuleAnalysisProvider } from './analysis'
import { scorePotential } from './potential-score'

export function historyStart(date:string){return new Date(Date.parse(date+'T00:00:00Z')-29*86400000).toISOString().slice(0,10)}
export function snapshotContent(row:Row):Note|null {
  try {const n=JSON.parse(row.note_payload_json??'{}');return n.id===row.id&&typeof n.title==='string'&&typeof n.description==='string'?n:null}catch{return null}
}
// All context reads are batched. This also prevents public analyses from reading private research records.
export async function analyzeRows(repo:SelectionRepository,rows:Row[],date:string,category=''):Promise<SelectionAnalysis[]> {
  if(!rows.length)return []
  const start=historyStart(date),ids=[...new Set(rows.map(x=>x.id))],slots=ids.map(()=>'?').join(',')
  const history=await repo.all(`SELECT s.note_id,count(DISTINCT s.rank_date) days FROM xhs_rank_snapshots s JOIN xhs_notes n ON n.id=s.note_id WHERE ${repo.snapshotVisible} AND s.rank_date BETWEEN ? AND ? AND (?='' OR s.category=?) AND s.note_id IN (${slots}) GROUP BY s.note_id`,start,date,category,category,...ids)
  const available=await repo.first(`SELECT count(DISTINCT s.rank_date) days FROM xhs_rank_snapshots s JOIN xhs_notes n ON n.id=s.note_id WHERE ${repo.snapshotVisible} AND s.rank_date BETWEEN ? AND ? AND (?='' OR s.category=?)`,start,date,category,category)
  const tasks=await repo.all(`SELECT * FROM xhs_comment_jobs WHERE sample=? AND rank_date=? AND note_id IN (${slots}) ORDER BY created_at DESC,id`,repo.includeSample?1:0,date,...ids)
  const comments=await repo.all(`SELECT j.id job_id,c.id,c.content,c.fetched_at FROM xhs_comment_jobs j JOIN xhs_notes n ON n.id=j.note_id JOIN xhs_comments c ON c.note_id=j.note_id AND (c.comment_task_id=j.id OR EXISTS(SELECT 1 FROM xhs_comment_job_comments m WHERE m.job_id=j.id AND m.comment_id=c.id)) WHERE j.sample=? AND ${repo.visible} AND j.rank_date=? AND j.note_id IN (${slots}) ORDER BY j.id,c.like_count DESC,c.id`,repo.includeSample?1:0,date,...ids)
  const provider=new RuleAnalysisProvider()
  return Promise.all(rows.map(async row=>{
    const metadata=snapshotContent(row),note=repo.ranked(row),task=tasks.find(x=>x.note_id===row.id),saved=task?comments.filter(x=>x.job_id===task.id).slice(0,200):[]
    const text={title:metadata?.title??'',description:metadata?.description??'',comments:saved.map(x=>x.content),commentIds:saved.map(x=>x.id)}
    const products=await provider.extractProducts(text),intent=await provider.analyzeComments(text)
    const availableDays=Number(available?.days??0),appearedDays=Number(history.find(x=>x.note_id===row.id)?.days??0)
    const score=scorePotential({metrics:note.metrics,fans:metadata?.fans??{raw:null,value:null,precision:'unknown'},availableHistoryDays:availableDays,appearedDays,commentTaskStatus:(task?.status??'not_requested') as CommentStatus,comments:intent})
    return {method:'rules',version:'selection-v1',note,contentAvailable:!!metadata,products,comments:intent,commentContext:{taskId:task?.id??null,status:task?.status??'not_requested',rankDate:task?.rank_date??null,fetchedAt:saved.length?Math.max(...saved.map(x=>x.fetched_at)):null},history:{availableDays,appearedDays,fromDate:start,throughDate:date},score,limitations:[...(!metadata?['该快照未保存正文与粉丝信息，商品识别及粉丝互动比缺少依据；页面当前笔记信息不参与这两项分析。']:[]),'分析使用当前已保存的同日评论结果，可能晚于榜单日期；不构成历史回测。','仅覆盖已同步榜单、规则词库与已采集评论，未识别不代表没有商品或需求。']}
  }))
}
export async function getNoteAnalysis(repo:SelectionRepository,id:string,date?:string,category='') {
  const rows=await repo.all(`SELECT n.*,s.category,s.rank_date,s.rank_position,s.metrics_json,s.note_payload_json,s.captured_at FROM xhs_rank_snapshots s JOIN xhs_notes n ON n.id=s.note_id WHERE n.id=? AND ${repo.snapshotVisible} AND (? IS NULL OR s.rank_date=?) AND (?='' OR s.category=?) ORDER BY s.rank_date DESC,json_extract(s.metrics_json,'$.add_interactive.value') DESC,s.category LIMIT 1`,id,date??null,date??null,category,category)
  return rows.length?(await analyzeRows(repo,rows,rows[0].rank_date,category))[0]:null
}
