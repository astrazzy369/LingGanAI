import type {NoteSelection} from '../../shared/note-selection'
import {api} from './auth'
import type {Asset,BusinessRecord} from './business'
import type {MemberRun} from './providers'
export type TextTarget='title'|'body'|'topics'
export type EditTarget=TextTarget|'image'
export interface NoteEdit{input?:{selection?:NoteSelection};id:string;workId:string;taskId:string;taskVersion:number;target:EditTarget;slot:number|null;targetRevision:number;status:string;errorCode:string|null;createdAt:number;expiresAt:number;appliedAt:number|null;run:(MemberRun<{assetId?:string;value?:string|string[]}>&{asset:Asset|null})|null}
export interface EditSummary{isSelection?:number;id:string;target:EditTarget;slot:number|null;status:string;createdAt:number;appliedAt:number|null}
export type EditableWorkKind='note'|'image'|'copywriting'
export const editEndpoint=(kind:EditableWorkKind='note')=>kind==='image'?'/image-work-edits':kind==='copywriting'?'/copywriting-work-edits':'/full-note-edits'
export const editWork=(id:string,signal?:AbortSignal,kind:EditableWorkKind='note')=>api<BusinessRecord>(editEndpoint(kind)+'/works/'+encodeURIComponent(id),{signal})
export const getEdit=(id:string,signal?:AbortSignal,kind:EditableWorkKind='note')=>api<NoteEdit>(editEndpoint(kind)+'/'+encodeURIComponent(id),{signal})
export const editHistory=(workId:string,offset=0,signal?:AbortSignal,kind:EditableWorkKind='note')=>api<{items:EditSummary[];nextOffset:number|null}>(editEndpoint(kind)+'?'+new URLSearchParams({workId,offset:String(offset)}),{signal})
export interface NoteReference{title:string;body:string;topics:string[];assetIds:string[];productFacts:string;category:string;requirements:string}
export const noteReference=(id:string,signal?:AbortSignal,kind:EditableWorkKind='note')=>api<NoteReference>(editEndpoint(kind)+'/works/'+encodeURIComponent(id)+'/reference',{signal})
