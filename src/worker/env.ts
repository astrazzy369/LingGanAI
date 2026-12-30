import type {Env as SelectionEnv} from './selection-env'
import type { D1Database, R2Bucket,Queue,DurableObjectNamespace } from '@cloudflare/workers-types'

export interface Env extends SelectionEnv {
  COMMUNITY_OFFLINE?: string
  COMMUNITY_VERIFICATION?: {fetch(request:Request):Promise<Response>}
  COMMUNITY_LOCAL_API_ORIGINS?: string
  OPENAI_CONTENT_PROVENANCE_API_KEY?: string
  GOOGLE_VERIFY_PROJECT_ID?: string
  GOOGLE_VERIFY_SERVICE_ACCOUNT?: string
  XHS_LOCAL_SCHEDULER_TOKEN?: string
  XHS_RANKING_QUEUE_NAME?: string
  XHS_COMMENTS_QUEUE_NAME?: string
  HK_TRAFFIC?:import('../../server/admin/traffic').Traffic
  ASSETS: { fetch(request: Request): Promise<Response> }
  DB: D1Database
  MEDIA: R2Bucket
  wakeDisplays?:()=>void
  CF_VERSION_METADATA?: {id:string;timestamp:string}
  localExecutorId?:string
  JOB_EXECUTORS?: DurableObjectNamespace
  STUDIO_QUEUE?: Queue<{jobId:string}>
  CAPTURE_QUEUE?: Queue<{jobId:string}>
  autoWash?: {user:string;job:string;session:string;choice:import('../shared/photo-wash').WashChoice;success:number;failed:number}
  promptPins?: Record<string,string>
  VIDEO_QUEUE_NAME?: string
  VIDEO_QUEUE?: Queue<{jobId:string}>
  MEDIA_PROCESSOR?: {fetch(request:Request):Promise<Response>}
  COMMERCE_RUNTIME?: 'legacy'|'integrated'
  COMMERCE_VOICE_ENABLED?:string
  COMMERCE_TOKEN?: string
  COMMERCE_URL?: string
  MEDIA_HEALTH_PROBE?: boolean
  MEDIA_PROCESSOR_URL?: string
  MEDIA_PROCESSOR_TOKEN?: string
  PUBLIC_DOWNLOAD_ORIGIN?: string
  LOCAL_SHORTCUT_ORIGIN?: string
  LIVE_SHORTCUT_TTL_SECONDS?: string
  LIVE_SHORTCUT_ICLOUD_URL?: string
  LIVE_SINGLE_SHORTCUT_ICLOUD_URL?: string
  LIVE_BATCH_SHORTCUT_ICLOUD_URL?: string
  PHOTOSYNC_LOCAL_TEST_MEDIA_JOB_ID?: string
  CF_ACCOUNT_ID?: string
  CF_ANALYTICS_TOKEN?: string
  CF_WORKER_SCRIPT?: string
  CF_D1_DATABASE_ID?: string
  CF_R2_BUCKET_NAME?: string
  CF_USAGE_QUEUE_IDS?: string
  CF_QUEUE_ID?: string
  CF_CONTAINER_APPLICATION_ID?: string
  LOCAL_ADMIN_PASSWORD_ONLY?: string
  APP_ENV: 'local' | 'staging' | 'production'
  SESSION_PEPPER: string
  MFA_ENCRYPTION_KEY: string
  PROVIDER_ENCRYPTION_KEYS?: string
  PROVIDER_KEY_VERSION?: string
  AUTH_ORIGINS?: string
  RESEND_API_KEY?: string
  MAIL_POLICY?: import('../shared/mail-service').MailConfig
  EMAIL_MODE?: 'console' | 'cloudflare' | 'resend' | 'tencent' | 'disabled'
  EMAIL_FROM?: string
  EMAIL_DOMAIN_VERIFIED?: string
  SES_BUDGET?: () => {used:number;ceiling:number;enabled:boolean;reported:number;outside:number;remaining:number;safe:number;ok:number;stale:boolean;failed:number;cert:null|{at:number;valid:boolean;items:{name:string;expires:number}[]}}
  EMAIL?: { send(message: { from: string; to: string; subject: string; text: string; html: string }): Promise<{ messageId: string }> }
}
