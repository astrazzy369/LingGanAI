import {uid as randomUUID,hash} from './storage.mjs'
import {check} from '../../../commerce-lab/core.mjs'
export function playbooks({row,all,sql},read,roleFor){
 const code=o=>hash('gallery-role:'+o).slice(0,24)
 const role=roleFor
 async function meta(o,id){
  const cfg=await row('SELECT * FROM commerce_curation WHERE item=?',id)
  const parent=await row('SELECT source FROM commerce_lineage WHERE item=?',id)
  return {featured:!!cfg?.featured,audience:cfg?.audience||'all',remix:!!parent}
 }
 const visible=(r,level)=>level==='editor'||r.audience==='all'||(r.audience==='member'&&level==='member')
 async function get(o,id){
  const r=await row('SELECT * FROM commerce_playbooks WHERE id=? AND (owner=? OR shared=1)',id,o)
  check(r&&visible(await meta(o,id),role(o)),'内容不可见或已撤回',404)
  return r
 }
 async function list(o){
  const level=role(o)
  const items=await all(`SELECT p.*, (SELECT count(*) FROM commerce_bookmarks WHERE item=p.id) stars,c.featured,c.audience,l.source
    FROM commerce_playbooks p LEFT JOIN commerce_curation c ON c.item=p.id LEFT JOIN commerce_lineage l ON l.item=p.id
    WHERE p.owner=? OR p.shared=1 ORDER BY p.created DESC`,o)
  const data=items.map(({owner,cover,body,source,audience,featured,...s})=>({...s,featured:!!featured,audience:audience||'all',remix:!!source,official:owner==='official',cover:!!cover,mine:owner===o,nodes:JSON.parse(body)})).filter(r=>visible(r,level))
  return {code:code(o),level,items:data,likes:(await all('SELECT item FROM commerce_bookmarks WHERE owner=?',o)).map(x=>x.item)}
 }
 async function manage(o,b){
  const {action,id,title,category}=b
  if(action==='curate'){
   check(role(o)==='editor','仅画廊维护员可操作',403)
   const {audience,featured,text}=b
   check(['all','member','editor'].includes(audience)&&typeof featured==='boolean')
   const key=id||randomUUID()
   const current=id?await get(o,id):null
   if(!current||current.owner==='official'){
    check(typeof title==='string'&&title.trim()&&title.length<=48&&typeof category==='string'&&category.trim()&&category.length<=24)
    check(typeof text==='string'&&text.trim()&&text.length<=8000,'请填写技能步骤')
    const body=JSON.stringify([{id:randomUUID(),type:'skill',x:0,y:0,text,label:title,links:[]}])
    await sql("INSERT INTO commerce_playbooks VALUES(?,'official','skill',?,?,?,NULL,1,?,0) ON CONFLICT(id) DO UPDATE SET title=excluded.title,category=excluded.category,body=excluded.body",key,title,category,body,Date.now())
   }else check(current.shared&&audience==='all','社区仅支持精选已共享条目')
   await sql('INSERT OR REPLACE INTO commerce_curation VALUES(?,?,?)',key,Number(featured),audience)
  }else if(action==='save'){
   check(typeof title==='string'&&title.trim()&&title.length<=48&&typeof category==='string'&&category.trim()&&category.length<=24,'请填写名称与分类')
   const skill=b.kind==='skill'
   let nodes,cover=null
   if(skill){
    check(typeof b.text==='string'&&b.text.trim()&&b.text.length<=8000,'请输入技能方法')
    nodes=[{id:randomUUID(),x:0,y:0,type:'skill',label:title,text:b.text,links:[]}]
   }else{
    const p=await read(o,b.board)
    check(p.revision===b.revision&&p.nodes.length>0,'画布为空或已变化，请先保存')
    check(!p.nodes.some(n=>n.media)&&!(p.gallery?.blocked??p.gallery?.issues)?.length,'请移除私人音视频素材，并使用可执行的画布发布工作流')
    // Personal route identifiers must not travel to another account.
    nodes=p.nodes.map(({route,...n})=>n.type==='photo'?{...n,file:'',label:'待替换图片'}:n.type==='paint'?{...n,strokes:[]}:n)
    if(b.cover){
     check(p.nodes.some(n=>n.type==='photo'&&n.file===b.cover)||p.results.some(r=>r.file===b.cover),'请选择本画布内的图片')
     check(/\.(jpg|png)$/.test(b.cover),'只能使用图片封面');cover=b.cover
    }
   }
   const key=randomUUID()
   if(b.source){
    const original=await get(o,b.source)
    check(original.kind==='flow'&&original.owner!=='official'&&!skill)
    await sql('INSERT INTO commerce_lineage VALUES(?,?)',key,b.source)
   }
   await sql('INSERT INTO commerce_playbooks VALUES(?,?,?,?,?,?,?,0,?,0)',key,o,skill?'skill':'flow',title.trim(),category.trim(),JSON.stringify(nodes),cover,Date.now())
  }else if(action==='like'){
   if(!/^example-\d+$/.test(id))await get(o,id)
   await sql(b.value?'INSERT OR IGNORE INTO commerce_bookmarks VALUES(?,?)':'DELETE FROM commerce_bookmarks WHERE owner=? AND item=?',o,id)
  }else{
   const item=await get(o,id)
   if(action==='use'){
    await sql('UPDATE commerce_playbooks SET uses=uses+1 WHERE id=?',id)
    return {nodes:JSON.parse(item.body)}
   }
   check(item.owner===o,'只有创建者能管理')
   if(action==='remove'){
    await sql('DELETE FROM commerce_bookmarks WHERE item=?',id)
    await sql('DELETE FROM commerce_curation WHERE item=?',id)
    await sql('DELETE FROM commerce_lineage WHERE item=?',id)
    await sql('DELETE FROM commerce_playbooks WHERE id=?',id)
   }else{
    check(action==='share'&&typeof b.value==='boolean'&&(!b.value||b.confirm===true),'请确认共享范围')
    await sql('UPDATE commerce_playbooks SET shared=? WHERE id=?',Number(b.value),id)
   }
  }
  return list(o)
 }
 return {list,manage,cover:async(o,id)=>{const r=await get(o,id);check(r.cover,'无封面',404);return r}}
}
