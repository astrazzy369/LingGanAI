import type {GalleryDoc} from '../../shared/gallery'
export function convertBoard(item:{title:string;doc:GalleryDoc},adapt?:boolean):{board:{id:string;nodes:{type:string;id:string;x:number;y:number}[]};assets:{ref:string;file:string}[];examples:Record<string,string>;issues:string[];nodeIssues:Record<string,string>;hints:Record<string,string>;blocked:string[]}
