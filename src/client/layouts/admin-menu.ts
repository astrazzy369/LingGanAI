import {computed} from 'vue'
import {useRoute,type RouteLocationNormalizedLoaded} from 'vue-router'

export interface AdminLink { label:string;path:string;tab?:string;keywords:string }
function link(label:string,path:string,keywords='',tab?:string):AdminLink{return {label,path,keywords,tab}}
export const overview=link('管理总览','dashboard','首页 数据看板')
export const adminGroups=[
 {name:'用户与权限',icon:'M16 21v-2a5 5 0 0 0-5-5H7a5 5 0 0 0-5 5v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M17 4a4 4 0 0 1 0 7m1 4q4 1 4 6',items:[
  link('用户管理','users','账号 权限 维护员 到期 安全 UID 登录锁定 解除密码限制 解锁'),
  link('邀请码','invites','注册 使用明细')
 ]},
 {name:'内容运营',icon:'M5 3h12a2 2 0 0 1 2 2v16H5a2 2 0 0 1-2-2V5q0-2 2-2ZM7 8h8M7 12h6M7 16h4',items:[
  link('使用教程','help','帮助中心 教程编辑 截图'),
  link('首页公告','announcements','通知 发布 公告中心 更新日志 首页弹窗'),
  link('画布 Skill','canvas-skills','画布 节点 规则 管理 版本 回退'),
  link('探索画廊','gallery','模板 视频'),
  link('灵感模板','inspiration-templates','模版 上传 分类 候选池 收藏'),
  link('热门标题','hot-titles','标题库 收藏')
 ]},
 {name:'模型与创作',icon:'m12 2 10 5-10 5L2 7Z M2 12l10 5 10-5M2 17l10 5 10-5',items:[
  link('供应商与模型绑定','provider-keys','API Key 密钥 OpenAI'),
  link('模型库与用途','models','模型管理 分类 识别 目录','directory'),
  link('创作模型限制','models','限定 可用范围 白名单 用途','access'),
  link('Skill 技能库','skills','技能 规则 冲突 版本 导入 导出 调用统计'),
  link('提示词引擎','prompts','Prompt 图片 文案 商品类目 Live 图 MiniMax 视频'),
  link('文案字数与预算','prompts','文案生成配置 字数 Token 限制','copy'),
  link('候选模型登记','prompts','人工核实 模型 ID 补充','catalog'),
  link('时长与超时','settings','Live 图 时长 任务截止 笔记采集 批量解析 超时 高清原图','runtime'),
  link('模型连接状态','models','缓存 凭据','status')
 ]},
 {name:'系统与运维',icon:'M2 12h5l3-8 4 16 3-8h5',items:[
  link('RedFox 自动同步','settings','选品雷达 评论采集 提交 回查 API Key 热点','redfox'),
  link('任务记录','tasks','创作 失败 任务管理 快照'),
  link('系统监控','monitoring','用量 预警 费用 告警 安全防护 消费熔断 定时维护 任务恢复 系统健康'),
  link('并发与任务调度','concurrency','供应商并发管理 用户并发 UID 并行 限速 排队 视频 图片 识图 文本 RedFox'),
  link('选品雷达运行状态','radar-status','RedFox 榜单 调度 评论预算'),
  link('日志中心','logs','审计 登录'),
  link('邮件服务','mail','SMTP 邮箱 验证码 腾讯云 SES 发信额度 源站证书 HTTPS DNS 令牌 续期'),
  link('存储策略','storage','文件清理 过期'),
  link('下载与快捷指令','settings','iPhone 安装 快捷指令','shortcuts'),
  link('安全与依赖管理','settings','漏洞 公告 依赖 复核 扫描','dependencies'),
  link('系统设置','settings','注册 访问限制 上传 下载次数','general')
 ]},

]
export const adminLinks=[overview,...adminGroups.flatMap(group=>group.items)]
export const adminUrl=(item:AdminLink)=>'/admin/'+item.path+(item.tab?'?tab='+item.tab:'')
// Routes with several panels share a single navigation item and local tabs.
export const workspaces=[...new Set(adminLinks.map(item=>item.path))].map(path=>{
 const pages=adminLinks.filter(item=>item.path===path)
 const home=pages.find(p=>p.tab==='general')??pages[0]!
 const name=({settings:'站点设置',models:'模型管理',prompts:'提示词配置'} as Record<string,string>)[path]??home.label
 return {name,pages,home}
})
export const workspaceFor=(page:AdminLink)=>workspaces.find(w=>w.pages.includes(page))
export function currentAdminLink(route:Pick<RouteLocationNormalizedLoaded,'path'|'query'>){
 const candidates=adminLinks.filter(item=>route.path.replace(/\/$/,'')==='/admin/'+item.path)
 const fallback=route.path.endsWith('/settings')?'general':'directory'
 return candidates.find(item=>item.tab===route.query.tab)??candidates.find(item=>item.tab===fallback)??candidates[0]??overview
}
export function useAdminPanel(){
 const route=useRoute()
 return computed(()=>currentAdminLink(route))
}
