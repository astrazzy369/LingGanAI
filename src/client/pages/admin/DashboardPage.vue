<script setup lang="ts">
import {adminGroups,adminUrl} from '../../layouts/admin-menu'
</script>
<template>
 <section class="overview">
  <h1>社区版 · 本机管理</h1>
  <p>每位用户可在工作台的「API 与模型」中添加个人密钥，选择模型并设置每日调用上限。</p>
  <div class="admin-actions">
   <RouterLink class="primary" to="/app/settings/models">配置我的 API</RouterLink>
   <RouterLink class="secondary-button" to="/app/home">进入创作工作台</RouterLink>
  </div>
  <p>添加成员时，可在「邀请码」中生成一次性邀请码，让成员从本机首页进入注册。后台运行时请打开「5.检查运行环境」并输入 C 查看验证码，前台启动时请查看原终端。</p>
  <div class="cards">
   <section v-for="group in adminGroups" :key="group.name" class="admin-section">
    <h2>{{group.name}}</h2>
    <nav><RouterLink v-for="item in group.items" :key="item.label" :to="adminUrl(item)">{{item.label}} →</RouterLink></nav>
   </section>
  </div>
 </section>
</template>
<style scoped>
.overview{max-width:1200px;margin:auto}
h1{font-size:28px}
.overview p{color:var(--lg-muted);line-height:1.8}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,400px),1fr));gap:18px;margin-top:24px}
.cards section{margin:0}
h2{font-size:18px}
nav{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,154px),1fr));gap:10px}
nav a{border-radius:10px;padding:12px;font-size:14px;color:inherit;background:var(--lg-tint)}
nav a:hover{color:var(--lg-accent)}
</style>
