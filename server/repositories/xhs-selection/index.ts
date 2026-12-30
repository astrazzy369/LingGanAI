import type { D1Database } from '@cloudflare/workers-types'
import type { RankedNote, Note, Metrics, Candidate } from '../../../shared/xhs-selection'
export type Row=Record<string,any>
export class SelectionRepository {
  constructor(public db:D1Database,public includeSample:boolean){}
  async all(sql:string,...params:unknown[]){return (await this.db.prepare(sql).bind(...params).all<Row>()).results}
  async first(sql:string,...params:unknown[]){return this.db.prepare(sql).bind(...params).first<Row>()}
  run(sql:string,...params:unknown[]){return this.db.prepare(sql).bind(...params).run()}
  get visible(){return `n.sample=${this.includeSample?1:0}`}
  get snapshotVisible(){return `${this.visible} AND s.sample=${this.includeSample?1:0}`}
  note(row:Row):Note{return {id:row.id,external_note_id:row.external_note_id,title:row.title??'',description:row.description??'',cover_url:row.cover_url,note_url:row.note_url,author_name:row.author_name??'',author_avatar_url:row.author_avatar_url,author_profile_url:row.author_profile_url,fans:{raw:row.fans_raw,value:row.fans_value,precision:row.fans_precision},public_time:row.public_time,sample:!!row.sample}}
  historical(row:Row):Row{
    const metadata=row.note_payload_json?JSON.parse(row.note_payload_json):{}
    return {...row,...metadata,...(metadata.fans?{fans_raw:metadata.fans.raw,fans_value:metadata.fans.value,fans_precision:metadata.fans.precision}:{})}
  }
  ranked(row:Row):RankedNote{const historical=row.note_payload_json?JSON.parse(row.note_payload_json):{};return {...this.note(row),...historical,category:row.category,rank_date:row.rank_date,rank_position:row.rank_position,metrics:JSON.parse(row.metrics_json) as Metrics,captured_at:row.captured_at,saved_id:row.saved_id??null}}
  snapshot(row:Row){
    const metadata=row.note_payload_json?JSON.parse(row.note_payload_json):null
    return {rank_date:row.rank_date as string,category:row.category as string,rank_position:row.rank_position as number,captured_at:row.captured_at as number,metrics:JSON.parse(row.metrics_json) as Metrics,note:metadata?.id?metadata as Note:null}
  }
  async findNote(id:string){const row=await this.first(`SELECT n.* FROM xhs_notes n WHERE n.id=? AND ${this.visible}`,id);return row?this.note(row):null}
  async dates(){return (await this.all(`SELECT rank_date FROM (SELECT s.rank_date FROM xhs_rank_snapshots s JOIN xhs_notes n ON n.id=s.note_id WHERE ${this.snapshotVisible} UNION SELECT rank_date FROM xhs_sync_jobs WHERE sample=? AND status IN ('success','sample_loaded')) ORDER BY rank_date DESC`,this.includeSample?1:0)).map(x=>x.rank_date as string)}
  async candidates(userId:string):Promise<Candidate[]> {
    const rows=await this.all('SELECT * FROM xhs_product_candidates WHERE user_id=? ORDER BY updated_at DESC',userId)
    for(const row of rows){
      row.note_ids=(await this.all('SELECT cn.note_id FROM xhs_candidate_notes cn JOIN xhs_notes n ON n.id=cn.note_id WHERE cn.candidate_id=? AND '+this.visible,row.id)).map(n=>n.note_id)
      const total=await this.first('SELECT count(*) count FROM xhs_candidate_notes WHERE candidate_id=?',row.id)
      row.hidden_source_count=(total?.count??0)-row.note_ids.length
    }
    return rows.map(({user_id,analysis_json,keywords_json,...row})=>row) as Candidate[]
  }
}
