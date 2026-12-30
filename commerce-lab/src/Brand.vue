<script setup>
import {confirmAction} from '../../src/client/services/decision'
import {ref} from 'vue'
import {fonts,blankBrand} from '../core.mjs'
const props=defineProps(['mix','brands','call'])
const emit=defineEmits(['refresh'])
const busy=ref(false),message=ref(''),input=ref()
async function act(fn){
 busy.value=true;message.value=''
 try{await fn()}catch(e){message.value=e.message}finally{busy.value=false}
}
function upload(e){
 const f=e.target.files[0];e.target.value=''
 if(!f)return
 const b=props.mix.brand
 act(async()=>{
  if(f.size>4*1024*1024)throw Error('Logo 最大 4 MB')
  const data=await new Promise((ok,no)=>{const r=new FileReader();r.onload=()=>ok(r.result);r.onerror=no;r.readAsDataURL(f)})
  b.logo=(await props.call('logo',{data})).file
 })
}
async function save(remove=false){
 const brand=props.mix.brand
 if(remove&&!await confirmAction('从品牌库移除？','已保存的成片不受影响。','移除品牌','danger'))return
 act(async()=>{
  const data=await props.call('brand',remove?{remove:brand.id}:{brand})
  if(remove)delete props.mix.brand
  else props.mix.brand={...data.find(v=>v.id===brand.id)||data[0]}
  emit('refresh');message.value=remove?'已从品牌库移除':'已存入当前账号品牌库'
 })
}
</script>
<template>
<div class="stack">
 <div class="bar"><b>品牌资产 · {{brands.length}}</b><button @click="mix.brand=blankBrand()">＋ 新建品牌</button></div>
 <select aria-label="选择品牌" :disabled="busy" :value="mix.brand?.id||(mix.brand?'draft':'')" @change="e=>{if(e.target.value)mix.brand={...brands.find(v=>v.id===e.target.value)};else delete mix.brand}">
  <option value="">不使用品牌</option><option value="draft" disabled v-if="mix.brand&&!mix.brand.id">新品牌</option>
  <option v-for="b in brands" :value="b.id">{{b.name}}</option>
 </select>
 <fieldset v-if="mix.brand" class="stack" :disabled="busy">
  <div class="row"><input maxlength="36" v-model="mix.brand.name" placeholder="品牌名称" class="w"><input type="color" aria-label="品牌色" v-model="mix.brand.color">
   <select aria-label="品牌字体" v-model="mix.brand.font"><option v-for="font in fonts">{{font}}</option></select></div>
  <div class="row">
   <img v-if="mix.brand.logo" width="40" height="40" :src="'/api/v1/commerce/file/'+mix.brand.logo">
   <input hidden ref="input" type="file" accept="image/png,image/webp,image/jpeg" @change="upload">
   <button @click="input.click()">上传 Logo</button><button v-if="mix.brand.logo" @click="mix.brand.logo=''">移除</button>
   <input class="w" v-model="mix.brand.slogan" maxlength="36" placeholder="固定宣传语">
  </div>
  <input v-model="mix.brand.intro" maxlength="36" placeholder="片头文字 · 第一镜">
  <input v-model="mix.brand.outro" maxlength="36" placeholder="片尾文字 · 最后一镜">
  <div class="row"><button class="primary" @click="save()">保存到品牌库</button><button v-if="mix.brand.id" @click="save(true)">删除品牌</button></div>
  <small>品牌色用于标识和字幕高亮。片头、片尾在首尾镜头叠加展示，不增加时长。已保存版本保留原设置。</small>
 </fieldset>
 <small>{{message}}</small>
</div>
</template>
<style scoped>
input[type=color]{width:54px;height:36px;flex:none;padding:3px}
img{object-fit:contain}.row input:not([type=color]){flex:1}
</style>