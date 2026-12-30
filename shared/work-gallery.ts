import type {BusinessRecord} from '../server/business/schema'
export interface WorkMedia {id:string;contentType:string|null;available:boolean;expiresAt:number|null;liveExpiresAt?:number|null;liveAvailable?:boolean}
export interface GalleryWork extends BusinessRecord {media:WorkMedia[];posterId:string|null;finalized?:boolean}
export type WorkSort='updated'|'created'|'name'
export interface WorkGalleryPage {items:GalleryWork[];nextOffset:number|null;counts:Record<string,number>}
