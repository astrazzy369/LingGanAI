export type Precision = 'exact' | 'approximate' | 'lower_bound' | 'unknown'
export interface Metric { raw: string | null; value: number | null; precision: Precision }
export const metricKeys = ['like', 'comment', 'collected', 'share', 'interactive', 'add_like', 'add_comment', 'add_collected', 'add_share', 'add_interactive'] as const
export type MetricKey = typeof metricKeys[number]
export type Metrics = Record<MetricKey, Metric>
export interface Note {
  id: string; external_note_id: string | null; title: string; description: string; cover_url: string | null;
  note_url: string; author_name: string; author_avatar_url: string | null; author_profile_url: string | null;
  fans: Metric; public_time: string | null; sample: boolean
}
export interface RankedNote extends Note { category: string; rank_date: string; rank_position: number; metrics: Metrics; captured_at: number; saved_id?: string | null }
export interface Snapshot { note:Note|null; rank_date: string; category: string; rank_position: number; metrics: Metrics; captured_at: number }
export interface Summary {
  latestDate: string | null; selectedDate:string; dates: string[]; categories: string[]; syncedCategories: number; enabledCategories: number;
  noteCount: number; newCount: number; addedInteraction: number | null; updatedAt: number | null; sample: boolean; complete: boolean
}
export interface SchedulerInfo {
  mainCron:string;compensationCron:string;timeZone:string;maximumRetries:number;backoffSeconds:number;queueConfigured:boolean;
  latestRun:{business_date:string;rank_date:string;phase:string;status:string;planned_count:number;enqueued_count:number;updated_at:number}|null;
  jobCounts:Record<string,number>;pendingDeliveries:number;alertsToday:number;circuitCode:string|null
}
export interface CommentRuntimeInfo {
  enabled:boolean;queueConfigured:boolean;maxSubmitsPerDay:number;maxUnitsPerDay:number;defaultDataNum:number;maxDataNum:number;submitsToday:number;unitsToday:number;pollsToday:number;maxPollsPerDay:number;maximumPollsPerTask:number;pollIntervalSeconds:number;submitCron:string;pollCron:string;jobCounts:Record<string,number>;nextPollAt:number|null
}
export interface RuntimeInfo {schedules?:import('./redfox-schedules').RedfoxSchedules;stage:string;dataMode:'sample'|'live';keyConfigured:boolean;liveTestEnabled:boolean;syncEnabled:boolean;lastSuccess:{rank_date:string;category:string;finished_at:number;result_count:number}|null;commentConnected:boolean;callsToday:number;attemptsToday:number;maxCallsPerDay:number;scheduler?:SchedulerInfo;comments?:CommentRuntimeInfo}
export type CommentStatus = 'not_requested' | 'queued' | 'submitted' | 'waiting_visible' | 'processing' | 'completed' | 'partial' | 'failed' | 'submitting' | 'polling' | 'deferred_budget_limit' | 'uncertain' | 'blocked_circuit' | 'expired'
export interface Comment { id: string; content: string; source_created_at: string | null; like_count: number | null; reply_count: number | null; fetched_at: number }
export interface CommentTask {id:string;rank_date:string;status:CommentStatus;visible_after_time:number|null;submitted_at:number|null;next_poll_at:number|null;completed_at:number|null;requested_count:number;received_count:number;error_code:string|null;error_message_safe:string|null}
export interface AnalysisEvidence {source:'title'|'description'|'comment';excerpt:string;commentId?:string;index?:number}
export interface ProductHint {name:string;category:string;kind:'product'|'category';evidence:AnalysisEvidence[]}
export interface ProductExtractionResult {method:'rules';version:string;keywords:string[];products:ProductHint[];facets:{sellingPoints:AnalysisEvidence[];prices:AnalysisEvidence[];questions:AnalysisEvidence[];painPoints:AnalysisEvidence[];scenarios:AnalysisEvidence[];alternatives:AnalysisEvidence[]};limitations:string[]}
export interface CommentSignal {commentId?:string;index:number;excerpt:string;intent:'positive'|'negative'|'uncertain'|'none';labels:string[];reason:string}
export interface PurchaseIntentAnalysis {method:'rules';version:string;purchaseIntent:number;negativeIntent:number;uncertainIntent:number;priceQuestions:number;questions:number;sampleCount:number;inputCount:number;duplicateCount:number;matches:CommentSignal[];limitations:string[]}
export interface PotentialDimension {key:string;label:string;weight:number;points:number|null;estimated:boolean;input:string;rule:string;reason:string}
export interface PotentialScore {method:'rules';version:string;total:number|null;observedPoints:number;coverageWeight:number;estimated:boolean;grade:string;dimensions:PotentialDimension[];disclaimer:string}
export interface SelectionAnalysis {method:'rules';version:string;note:RankedNote;contentAvailable:boolean;products:ProductExtractionResult;comments:PurchaseIntentAnalysis;commentContext:{taskId:string|null;status:string;rankDate:string|null;fetchedAt:number|null};history:{availableDays:number;appearedDays:number;fromDate:string;throughDate:string};score:PotentialScore;limitations:string[]}
export interface CommentData {note:Note;task:CommentTask|null;tasks:CommentTask[];comments:Comment[];analysis:PurchaseIntentAnalysis}
export type CandidateStatus = 'researching' | 'sourcing' | 'validated' | 'abandoned'
export interface Candidate { id: string; product_name: string; category: string; status: CandidateStatus; price_range: string; supplier_notes: string; note: string; note_ids: string[]; hidden_source_count?:number; created_at: number; updated_at: number }
export interface SavedNote { id: string; note_id: string; folder_name: string; note: string; title: string; description: string; cover_url: string | null; author_name: string; sample: boolean; created_at: number }
export interface Trends {
  selectedDate:string;selectedCategory:string;dates:string[];enabledCategories:string[];opportunities:SelectionAnalysis[];scan:{scannedRecords:number;totalRecords:number;truncated:boolean};
  days: { rank_date: string; count: number; categories: number; added: number | null }[];
  categories: { category: string; count: number }[]; keywords: { word: string; count: number; days: number }[];
  lowFan: RankedNote[]; growing: RankedNote[]; enoughHistory: boolean; method: 'rules'; sample: boolean
}
