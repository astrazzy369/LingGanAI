import type {RouteRecordRaw} from 'vue-router'
const base='/app/tools/xhs-selection'
export const selectionRoutes:RouteRecordRaw[]=[{path:base,component:()=>import('./SelectionLayout.vue'),children:[
 {path:'',redirect:base+'/rankings'},
 {path:'rankings',component:()=>import('./pages/RankingsPage.vue'),meta:{title:'选品雷达 · 爆款笔记'}},
 {path:'hotspots',component:()=>import('./pages/HotspotsPage.vue'),meta:{title:'选品雷达 · 小红书热点'}},
 {path:'notes/:noteId',component:()=>import('./pages/NotePage.vue'),meta:{title:'选品雷达 · 笔记详情'}},
 {path:'comments/:noteId?',component:()=>import('./pages/CommentsPage.vue'),meta:{title:'选品雷达 · 评论分析'}},
 {path:'trends',component:()=>import('./pages/TrendsPage.vue'),meta:{title:'选品雷达 · 商品趋势'}},
 {path:'saved',component:()=>import('./pages/SavedPage.vue'),meta:{title:'选品雷达 · 我的收藏'}},
 {path:'products',component:()=>import('./pages/CandidatesPage.vue'),meta:{title:'选品雷达 · 候选商品'}},
 {path:'status',redirect:base+'/rankings'}
]}]
