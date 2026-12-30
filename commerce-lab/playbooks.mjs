import {randomUUID} from 'node:crypto'
import {check} from './core.mjs'
import {hash} from './ai/contract.mjs'

export function playbooks({db,row,sql,read,asset,roleFor}){
 db.exec(`CREATE TABLE IF NOT EXISTS playbooks(id TEXT PRIMARY KEY, owner TEXT, kind TEXT, title TEXT, category TEXT, body TEXT, cover TEXT, shared INTEGER, created INTEGER, uses INTEGER);
 CREATE TABLE IF NOT EXISTS gallery_roles(code TEXT PRIMARY KEY,role TEXT);
 CREATE TABLE IF NOT EXISTS curation(item TEXT PRIMARY KEY,featured INTEGER,audience TEXT);
 CREATE TABLE IF NOT EXISTS lineage(item TEXT PRIMARY KEY,source TEXT);
 CREATE TABLE IF NOT EXISTS bookmarks(owner TEXT, item TEXT, PRIMARY KEY(owner,item));`)
 const code=o=>hash('gallery-role:'+o).slice(0,24)
 const role=o=>roleFor?roleFor(o):row('SELECT role FROM gallery_roles WHERE code=?',code(o))?.role||'guest'
 function meta(o,id){
  const cfg=row('SELECT * FROM curation WHERE item=?',id)
  const parent=row('SELECT source FROM lineage WHERE item=?',id)
  return {featured:!!cfg?.featured,audience:cfg?.audience||'all',remix:!!parent}
 }
 const visible=(r,level)=>level==='editor'||r.audience==='all'||(r.audience==='member'&&level==='member')
 function get(o,id){
  const r=row('SELECT * FROM playbooks WHERE id=? AND (owner=? OR shared=1)',id,o)
  check(r&&visible(meta(o,id),role(o)),'内容不可见或已撤回',404)
  return r
 }
 function list(o){
  const items=db.prepare('SELECT p.*, (SELECT count(*) FROM bookmarks WHERE item=p.id) stars FROM playbooks p WHERE owner=? OR shared=1 ORDER BY created DESC').all(o)
  const level=role(o)
  const data=items.map(({owner,cover,body,...s})=>({...s,...meta(o,s.id),official:owner==='official',cover:!!cover,mine:owner===o,nodes:JSON.parse(body)})).filter(r=>visible(r,level))
  return {code:code(o),level,items:data,likes:db.prepare('SELECT item FROM bookmarks WHERE owner=?').all(o).map(x=>x.item)}
 }
 function manage(o,b){
  const {action,id,title,category}=b
  if(action==='curate'){
   check(role(o)==='editor','仅画廊维护员可操作',403)
   const {audience,featured,text}=b
   check(['all','member','editor'].includes(audience)&&typeof featured==='boolean')
   const key=id||randomUUID()
   const current=id?get(o,id):null
   if(!current||current.owner==='official'){
    check(typeof title==='string'&&title.trim()&&title.length<=48&&typeof category==='string'&&category.trim()&&category.length<=24)
    check(typeof text==='string'&&text.trim()&&text.length<=8000,'请填写技能步骤')
    const body=JSON.stringify([{id:randomUUID(),type:'skill',x:0,y:0,text,label:title,links:[]}])
    sql("INSERT INTO playbooks VALUES(?,'official','skill',?,?,?,NULL,1,?,0) ON CONFLICT(id) DO UPDATE SET title=excluded.title,category=excluded.category,body=excluded.body",key,title,category,body,Date.now())
   }else check(current.shared&&audience==='all','社区仅支持精选已共享条目')
   sql('INSERT OR REPLACE INTO curation VALUES(?,?,?)',key,Number(featured),audience)
  }else if(action==='save'){
   check(typeof title==='string'&&title.trim()&&title.length<=48&&typeof category==='string'&&category.trim()&&category.length<=24,'请填写名称与分类')
   const skill=b.kind==='skill'
   let nodes,cover=null
   if(skill){
    check(typeof b.text==='string'&&b.text.trim()&&b.text.length<=8000,'请输入技能方法')
    nodes=[{id:randomUUID(),x:0,y:0,type:'skill',label:title,text:b.text,links:[]}]
   }else{
    const p=read(o,b.board)
    check(p.revision===b.revision&&p.nodes.length>0,'画布为空或已变化，请先保存')
    nodes=p.nodes.map(n=>n.type==='photo'?{...n,file:'',label:'待替换图片'}:n.type==='paint'?{...n,strokes:[]}:n)
    if(b.cover){
     check(p.nodes.some(n=>n.type==='photo'&&n.file===b.cover)||p.results.some(r=>r.file===b.cover),'请选择本画布内的图片')
     check(/\.(jpg|png)$/.test(b.cover),'只能使用图片封面');asset(o,b.cover);cover=b.cover
    }
   }
   const key=randomUUID()
   if(b.source){
    const original=get(o,b.source)
    check(original.kind==='flow'&&original.owner!=='official'&&!skill)
    sql('INSERT INTO lineage VALUES(?,?)',key,b.source)
   }
   sql('INSERT INTO playbooks VALUES(?,?,?,?,?,?,?,0,?,0)',key,o,skill?'skill':'flow',title.trim(),category.trim(),JSON.stringify(nodes),cover,Date.now())
  }else if(action==='like'){
   if(!/^example-\d+$/.test(id))get(o,id)
   sql(b.value?'INSERT OR IGNORE INTO bookmarks VALUES(?,?)':'DELETE FROM bookmarks WHERE owner=? AND item=?',o,id)
  }else{
   const item=get(o,id)
   if(action==='use'){
    sql('UPDATE playbooks SET uses=uses+1 WHERE id=?',id)
    return {nodes:JSON.parse(item.body)}
   }
   check(item.owner===o,'只有创建者能管理')
   if(action==='remove'){
    sql('DELETE FROM bookmarks WHERE item=?',id)
    sql('DELETE FROM curation WHERE item=?',id)
    sql('DELETE FROM lineage WHERE item=?',id)
    sql('DELETE FROM playbooks WHERE id=?',id)
   }else{
    check(action==='share'&&typeof b.value==='boolean'&&(!b.value||b.confirm===true),'请确认共享范围')
    sql('UPDATE playbooks SET shared=? WHERE id=?',Number(b.value),id)
   }
  }
  return list(o)
 }
 return {list,manage,cover:(o,id)=>{const f=get(o,id).cover;check(f,'无封面',404);asset(get(o,id).owner,f);return f}}
}
