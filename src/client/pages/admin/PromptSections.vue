<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {adapterNames,guidance,type AdapterRules} from '../../../shared/prompt-adapters'
import {categories} from '../../../shared/product-creation'
import {general,joinBody,wenxiShot,resolvedBody,scopeId,splitBody,type Overrides} from '../../../shared/prompt-scopes'
const props=defineProps<{rules:AdapterRules;feature:string;area:string;name:string;variables:string[]}>()
const body=defineModel<string>('body',{required:true})
const subject=defineModel<string>('subject',{required:true})
const overrides=defineModel<Overrides>('overrides',{required:true})
const adapter=defineModel<string>('adapter',{required:true})
const options=computed(()=>Object.keys(overrides.value['@models']??{}))
watch(options,keys=>{if(!keys.includes(adapter.value))adapter.value=keys[0]??''},{immediate:true})
const extra=computed(()=>guidance(overrides.value,props.area,subject.value,adapter.value,props.rules))
function setRule(key:string,field:string,event:Event){
 const text=(event.target as HTMLTextAreaElement).value.replace(/[\n\r]+/g,' ')
 const next={...overrides.value},parts={...next[key]}
 if(text||key==='@models')parts[field]=text
 else delete parts[field]
 if(Object.keys(parts).length)next[key]=parts
 else delete next[key]
 overrides.value=next
}
const local=ref(splitBody(body.value))
watch(body,updated=>{if(updated!==joinBody(local.value))local.value=splitBody(updated)})
const parent=computed(()=>subject.value.split(' / ')[0])
const target=computed(()=>scopeId(props.area,subject.value))
const base=computed(()=>target.value===general)
const effective=computed(()=>resolvedBody(body.value,overrides.value,props.area,subject.value))
const wenxi=computed(()=>props.feature==='live-h3'&&adapter.value==='wenxi'&&!base.value)
const shot=computed(()=>wenxi.value?wenxiShot(overrides.value,subject.value):undefined)
const editing=ref('')
watch(target,()=>{editing.value=''})
const titles:Record<string,string>={system:'系统角色与规则',user:'创作要求',generate:'图片生成',analyze:'图片分析',plan:'差异规划',motionChat:'动态描述',i2v:'图生视频'}
const label=(s:string)=>s.replace(/^full:/,'整篇 · ').replace(/^hot:/,'热门标题 · ')
function update(section:string,text:string){
 if(base.value){
  local.value[section]=text
  body.value=joinBody(local.value)
  return
 }
 const key=target.value,next={...overrides.value},parts={...next[key]}
 if(text)parts[section]=text
 else delete parts[section]
 if(Object.keys(parts).length)next[key]=parts
 else delete next[key]
 overrides.value=next
}
function reset(){
 const next={...overrides.value}
 delete next[target.value]
 overrides.value=next
}
const edited=(key:string)=>Object.values(overrides.value[scopeId(props.area,key)]??{}).some(t=>t.trim())
const input=(section:string)=>base.value&&section!=='@focus'?local.value[section]:overrides.value[target.value]?.[section]??''
</script>
<template>
<section class="visual">
 <header><h2>{{area==='full'?'整篇生成 · ':area==='hot'?'热门标题 · ':''}}{{name}}</h2><span>{{Object.keys(overrides).filter(k=>k!=='@models'&&(area==='base'?!k.includes(':'):k.startsWith(area+':'))).length}} 个已配置范围</span></header>
 <div class="filters">
  <button type="button" v-for="(_,c) in categories" :key="c" :aria-pressed="c===parent" @click="subject=c">{{c}}<i v-if="edited(c)" title="已单独配置"/></button>
 </div>
 <div v-if="categories[parent]?.length" class="filters sub">
  <button type="button" :aria-pressed="parent===subject" @click="subject=parent">全部{{parent}}</button>
  <button type="button" v-for="item in categories[parent]" :key="item" :aria-pressed="subject===parent+' / '+item" @click="subject=parent+' / '+item">{{item}}<i v-if="edited(parent+' / '+item)" title="已单独配置"/></button>
 </div>
 <div class="hint"><div><b>{{label(target)}}</b> · {{base?'未单独配置的类目会自动使用这里的内容。':'每段可单独修改。留空时沿用上级规则，最终使用通用商品。'}}</div>
  <button type="button" v-if="!base&&edited(subject)" @click="reset">全部恢复继承</button>
 </div>
 <div class="section">
  <header><strong>本环节重点 · {{subject}}</strong><span>{{extra.source===target?'本类目专属':extra.source?'沿用 '+label(extra.source):'未添加专项要求'}}</span></header>
  <textarea rows="2" maxlength="360" aria-label="类目专项要求" :value="input('@focus')" :placeholder="extra.focus||'可补充此类目的关键特征或写作方向'" @input="setRule(target,'@focus',$event)"/>
  <small>与下方基础分段一起生效。清空后沿用上级重点。类目和模型补充均为单行纯文本。</small>
 </div>
 <div class="section" v-if="options.length">
  <header><strong>模型适配 · {{name}}</strong>
   <select v-model="adapter" aria-label="预览模型适配"><option v-for="k in options" :key="k" :value="k">{{adapterNames[k]}}</option></select>
  </header>
  <textarea rows="2" maxlength="360" aria-label="模型适配要求" :value="overrides['@models'][adapter]" :placeholder="extra.rule" @input="setRule('@models',adapter,$event)"/>
  <small>适用于本模板全部类目。切换选项只影响编辑和预览，实际生成按真实模型 ID 匹配。</small>
  <small v-if="(extra.outfit || extra.product) && extra.rule!==overrides['@models'][adapter]">当前类目使用适配后的出厂规则，手动修改后以自定义规则为准。当前生效内容为 {{extra.rule}}</small>
 </div>
 <div v-if="wenxi" class="section">
  <header><strong>文戏专属分镜 · {{subject}}</strong>
   <span>{{shot?.source===subject?'本类目专属':shot?'沿用 '+shot.source:'沿用下方通用分镜'}}</span>
   <button type="button" @click="update('@wenxi',input('@wenxi')?'':shot?.text||effective.parts.i2v)">{{input('@wenxi')?'恢复继承':'单独设置'}}</button>
  </header>
  <textarea v-if="shot" aria-label="文戏专属分镜" :value="shot.text" :readonly="shot.source!==subject" :class="{inherited:shot.source!==subject}" @input="update('@wenxi',($event.target as HTMLTextAreaElement).value)" rows="11" maxlength="20000" spellcheck="false"/>
  <small>仅用于 MiniMax H3 文戏。专属分镜替代下方图生视频段，仍叠加本环节重点和模型适配。{{extra.outfit?'服装轻微动态按首帧续动，镜头运动只动相机，商品展示固定机位。':'轻微动态使用固定机位，镜头运动和商品展示保留所选模式。'}}</small>
 </div>
 <div class="section" v-for="(_,name) in local" :key="target+name">
  <header><strong>{{titles[name]??name}}{{shot?'（当前文戏使用上方专属分镜）':''}}</strong>
   <span v-if="base||input(name).trim()" class="active">{{base?'通用规则':'单独配置'}}</span>
   <span v-else>沿用 {{label(effective.sources[name])}}</span>
   <button v-if="!base" type="button" @click="update(name,input(name)?'':effective.parts[name])">{{input(name)?'恢复继承':'单独设置'}}</button>
  </header>
  <textarea :aria-label="label(target)+' '+(titles[name]??name)" :value="base||input(name)||editing===name?input(name):effective.parts[name]" @blur="editing=''" :class="{inherited:!base&&!input(name)}" @input="editing=name;update(name,($event.target as HTMLTextAreaElement).value)" :placeholder="base?'请输入通用提示词':effective.parts[name]" :rows="Math.min(15,Math.max(4,Math.ceil((input(name)||effective.parts[name]).length/65)+2))" maxlength="20000" spellcheck="false"/>
 </div>
 <details v-if="variables.length"><summary>可用变量 · 点击查看</summary><p>可将以下变量复制到创作要求中。系统角色段不能包含用户变量。</p><code v-for="v in variables" :key="v">{{'$'+'{'+v+'}'}}</code></details>
 <details v-if="base" open><summary>高级编辑 · 通用模板源码</summary><textarea v-model="body" rows="12" aria-label="提示词正文" class="code-input" maxlength="20000"/></details>
</section>
</template>
<style scoped>
.visual{display:grid;gap:12px;margin:12px 0 20px;min-width:0;color:var(--lg-text)}
.visual header,.filters,.hint{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.visual h2{font-size:17px;margin:0 auto 0 0}
.visual span{font-size:12px;color:var(--lg-muted)}
.visual button{padding:5px;border:none;background:none;font-size:13px;color:var(--lg-accent);cursor:pointer}
.visual .filters button{color:var(--lg-secondary);background:var(--lg-field);border:1px solid var(--lg-line);border-radius:8px;padding:7px 11px}
.visual .filters button[aria-pressed=true]{background:var(--lg-action);color:var(--lg-inverse);border-color:var(--lg-action)}
.visual .sub button[aria-pressed=true]{background:var(--lg-tint);color:var(--lg-accent);border-color:var(--lg-accent)}
.visual i{display:inline-block;width:5px;height:5px;margin:0 0 3px 5px;border-radius:50%;background:currentColor}
.hint{font-size:13px;line-height:1.65;padding:10px 14px;border-radius:10px;color:var(--lg-secondary);background:var(--lg-raised);justify-content:space-between}
.section{background:var(--lg-surface);border:1px solid var(--lg-line);overflow:hidden;border-radius:12px}
.section header{padding:10px 14px;background:var(--lg-surface);border-bottom:1px solid var(--lg-line);min-height:44px}
.section strong{margin-right:auto;font-size:14px}
.visual .active{color:var(--lg-accent)}
.visual textarea{display:block;box-sizing:border-box;width:100%;font-size:14px;line-height:1.75;color:var(--lg-text);background:var(--lg-field);border:0;border-radius:0;padding:12px 15px;resize:vertical}
.visual textarea.inherited{background:var(--lg-field);color:var(--lg-secondary)}
.visual textarea::placeholder{color:var(--lg-secondary);opacity:1}
.visual textarea:focus{outline:2px solid var(--lg-accent);outline-offset:-2px}
.visual details{font-size:13px;color:var(--lg-secondary)}
.visual summary{cursor:pointer}
.visual code{display:inline-block;margin:4px;padding:4px;background:var(--lg-raised);user-select:all}
</style>
