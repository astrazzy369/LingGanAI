export const creationLinks = [
  { path: '/app/images', title: '图片生成', icon: 'image' },
  { path: '/app/copywriting', title: '文案生成', icon: 'note' },
  { path: '/app/full-note', title: '整篇生成', icon: 'book' },
  { path: '/app/topics', title: '热门标题', icon: 'flame' },
]
export const canvasLinks = [
  {path:'/app/commerce',title:'无限画布',icon:'layers'},
  {path:'/app/commerce/gallery',title:'探索画廊',icon:'image'},
  {path:'/app/commerce/skills',title:'技能市场',icon:'book'},
]
export const primaryLinks = [
  { path: '/app/live', title: 'Live 图创作', icon: 'video' },
  { path: '/app/commerce', title: '灵感AI画布', icon: 'layers' },
  { path: '/app/assets', title: '灵感模板', icon: 'flame' },
  { path: '/app/tools/photo-wash', title: '批量洗图', icon: 'image' },
  { path: '/app/tools/xhs-selection', title: '选品雷达', icon: 'search' },
  { path: '/app/works', title: '我的作品', icon: 'folder' },
  { path: '/app/products', title: '产品档案', icon: 'layers' },
  { path: '/app/activities', title: '活动汇总', icon: 'calendar' },
]
export const searchableLinks = [
  { path: '/app/home', title: '工作台首页', icon: 'home' },
  { path: '/app/workspace', title: '多标签工作区', icon: 'note' },
  {path:'/app/help', title:'使用教程',icon:'book'},
  ...creationLinks, ...primaryLinks, ...canvasLinks.slice(1),
  { path: '/app/settings/models', title: 'API 与模型', icon: 'layers' },
  { path: '/app/settings/profile', title: '个人设置', icon: 'home' },
]
