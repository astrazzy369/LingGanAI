<script setup lang="ts">
import {computed,ref,watch} from 'vue'
import {useRoute} from 'vue-router'
import AccountAlerts from '../components/AccountAlerts.vue'
import {useAuthStore} from '../stores/auth'
import AdminRail from './AdminRail.vue'
import {adminGroups,currentAdminLink,workspaceFor,adminUrl} from './admin-menu'
const auth=useAuthStore(),route=useRoute(),mobile=ref(false)
const active=computed(()=>currentAdminLink(route))
const workspace=computed(()=>workspaceFor(active.value))
const group=computed(()=>adminGroups.find(g=>g.items.includes(active.value)))
watch(()=>route.fullPath,()=>{mobile.value=false})
</script>
<template>
  <div v-if="auth.user?.role==='admin'" :key="auth.identityEpoch" class="admin-shell admin-frame">
    <button v-if="mobile" class="admin-shade" aria-label="收起菜单" @click="mobile=false"/>
    <AdminRail :mobile="mobile" @close="mobile=false"/>
    <div class="admin-work">
      <header class="admin-bar">
        <button type="button" class="admin-expand" aria-label="打开导航" :aria-expanded="mobile" aria-controls="admin-rail" @click="mobile=true">
         <svg width="20" height="20" viewBox="0 0 20 20" stroke="currentColor"><path d="M2 4h16M2 10h16M2 16h16"/></svg>
        </button>
        <span class="admin-parent">{{group?.name??'管理中心'}}</span><span class="admin-parent">/</span>
        <b>{{workspace?.name??active.label}}</b>
        <div class="admin-header-tools"><RouterLink to="/app/home">返回工作台</RouterLink><AccountAlerts/><span>{{auth.user.email}}</span></div>
      </header>
      <main id="admin-content">
        <nav v-if="workspace&&workspace.pages.length>1" class="desk-tabs" aria-label="当前功能">
         <RouterLink v-for="page in workspace.pages" :key="page.label" :to="adminUrl(page)" :aria-current="active===page?'page':undefined" aria-current-value="false">{{page.label}}</RouterLink>
        </nav>
        <RouterView :key="active.tab"/>
      </main>
    </div>
  </div>
</template>
<style>
.admin-bar .admin-environment{flex:none;font-size:12px;line-height:1.6;text-decoration:none;padding:2px 9px;border-radius:6px;color:#75e2cf;background:#31b9a319}
.admin-bar .admin-environment.staging{color:#ffc572;background:#ffb34416}
.admin-bar .admin-environment.production{color:#ff8b98;background:#fd495d1a}
.desk-tabs{display:flex;gap:4px;flex-wrap:wrap;padding:5px;margin:6px 0 18px;border:1px solid var(--lg-line);background:var(--lg-surface);border-radius:14px}
.desk-tabs a{padding:10px 16px;border-radius:10px;font-size:14px;text-decoration:none;color:var(--lg-secondary);font-weight:500}
.desk-tabs a:hover{background:var(--lg-raised)}
.desk-tabs a[aria-current=page]{background:var(--lg-tint);color:var(--lg-accent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--lg-accent) 20%,transparent)}
@media(max-width:680px){.desk-tabs a{font-size:13px;padding:8px}}

body .admin-shell.admin-frame{display:grid;grid-template-columns:246px minmax(0,1fr);padding:0;align-items:start}
.admin-work{min-width:0}
.admin-bar,.admin-header-tools{display:flex;gap:14px;align-items:center;font-size:13px;color:var(--lg-muted)}
.admin-bar{padding:0 clamp(18px,3vw,48px);min-height:64px;border-bottom:1px solid var(--lg-line);background:var(--lg-surface)}
.admin-bar b{font-weight:550;color:var(--lg-text)}
.admin-header-tools{margin-left:auto;color:var(--lg-secondary)}
.bill-badge{font-size:12px;padding:6px 9px;white-space:nowrap;border:1px solid #fb986850;background:#fb986810;border-radius:9px;text-decoration:none;color:#fb9868}
@media(max-width:800px){.admin-header-tools:has(.bill-badge)>span{display:none}.admin-bar{flex-wrap:wrap}}
.admin-expand,.admin-shade{display:none}
#admin-content{max-width:1610px;min-width:0;margin:0 auto;padding:12px clamp(18px,3vw,48px) 36px;box-sizing:border-box}
#admin-content .data-heading{flex-wrap:wrap;gap:12px;margin-bottom:22px}
#admin-content .data-heading>div:first-child{margin-right:auto}
#admin-content .data-heading h1{font-size:24px;letter-spacing:.01em;line-height:1.4;margin:0 0 5px;color:var(--lg-text)}
#admin-content .data-heading .eyebrow{display:none}
@media(max-width:900px){
 body .admin-shell.admin-frame{grid-template-columns:minmax(0,1fr)}
 .admin-expand,.admin-shade{display:grid;place-items:center;border:0;background:none;color:inherit;cursor:pointer}
 .admin-expand{height:38px;width:34px}
 .admin-shade{position:fixed;inset:0;background:#0009;z-index:2000}
 .admin-bar{gap:9px;min-height:56px;padding:0 12px}
 #admin-content{padding:4px 14px 24px}
}
@media(max-width:600px){.admin-parent{display:none}}
.admin-section {
  padding:24px;
  margin-bottom:22px;
  min-width:0
}
.admin-section h2 {
  font-size:18px;
  margin:0 0 18px
}
.admin-section h3 {
  font-size:15px
}
.admin-toolbar {
  display:flex;
  gap:14px;
  align-items:end;
  flex-wrap:wrap;
  margin-bottom:20px
}
.admin-toolbar label,.admin-form label {
  display:grid;
  gap:8px;
  font-size:13px;
  color:var(--lg-secondary)
}
.admin-toolbar input,.admin-toolbar select,.admin-form input,.admin-form select,.admin-form textarea {
  padding:10px 12px;
  min-height:42px;
  border:1px solid var(--lg-line);
  border-radius:10px;
  background:color-mix(in srgb,var(--lg-field) 60%,transparent);
  font:inherit;
  color:var(--lg-secondary);
  max-width:100%;
  box-sizing:border-box
}
.admin-form {
  display:grid;
  gap:18px;
  max-width:760px
}
.admin-table-wrap {
  overflow:auto;
  max-width:100%
}
.admin-table {
  border-collapse:collapse;
  width:100%;
  font-size:13px;
  text-align:left
}
.admin-table th {
  font-weight:500;
  color:var(--lg-muted);
  background:var(--lg-raised);
  white-space:nowrap
}
.admin-table th,.admin-table td {
  padding:14px 12px;
  border-bottom:1px solid var(--lg-line);
  vertical-align:top
}
.admin-table td {
  max-width:300px;
  overflow-wrap:anywhere
}
.admin-table small {
  display:block;
  color:var(--lg-muted);
  font-size:11px;
  margin-top:5px
}
.admin-table button {
  margin:3px;
  white-space:nowrap
}
.admin-empty {
  padding:30px;
  text-align:center;
  color:var(--lg-muted);
  font-size:14px
}
.admin-pager {
  display:flex;
  align-items:center;
  justify-content:flex-end;
  gap:16px;
  margin-top:18px;
  font-size:12px
}
.admin-stats {
  display:grid;
  grid-template-columns:repeat(4,minmax(0,1fr));
  gap:16px;
  margin-bottom:22px
}
.admin-stat {
  padding:22px
}
.admin-stat span,.admin-stat small {
  display:block;
  color:var(--lg-muted);
  font-size:12px
}
.admin-stat strong {
  display:block;
  font-size:30px;
  margin:8px 0;
  font-weight:500
}
.admin-columns {
  display:grid;
  grid-template-columns:1fr 1fr;
  gap:22px
}
.admin-tag {
  display:inline-block;
  padding:5px 9px;
  border-radius:8px;
  background:var(--lg-tint);
  font-size:12px;
  white-space:nowrap
}
.admin-danger {
  color:var(--lg-danger)!important
}
.admin-bars {
  display:grid;
  gap:8px;
  max-height:550px;
  overflow:auto
}
.admin-bar-row {
  display:grid;
  grid-template-columns:80px 1fr 42px;
  gap:12px;
  align-items:center;
  font-size:11px
}
.admin-bar-track {
  height:16px;
  border-radius:5px;
  background:var(--lg-tint);
  overflow:hidden
}
.admin-bar-fill {
  height:100%;
  background:linear-gradient(90deg,var(--lg-accent-fill),var(--lg-accent-fill));
  border-radius:5px;
  min-width:0
}
.admin-help {
  font-size:12px;
  line-height:1.8;
  color:var(--lg-muted)
}
.admin-warning {
  padding:14px 18px;
  border:1px solid var(--lg-danger);
  background:var(--lg-danger-bg);
  border-radius:12px;
  color:var(--lg-danger);
  font-size:13px
}
.admin-code {
  font-family:ui-monospace,Consolas,monospace;
  font-size:11px
}
.admin-actions {
  display:flex;
  gap:10px;
  flex-wrap:wrap;
  margin-top:16px
}
.admin-shell button:focus-visible,.admin-shell a:focus-visible,.admin-shell input:focus-visible,.admin-shell select:focus-visible,.admin-shell textarea:focus-visible {
  outline:3px solid var(--lg-accent);
  outline-offset:3px
}
.admin-kv {
  display:grid;
  grid-template-columns:minmax(130px,1fr) 2fr;
  gap:12px;
  font-size:13px;
  line-height:1.8
}
.admin-kv dt {
  color:var(--lg-muted)
}
.admin-kv dd {
  margin:0;
  overflow-wrap:anywhere
}
@media(max-width:1000px) {
  .admin-stats {
    grid-template-columns:repeat(2,minmax(0,1fr))
  }
  .admin-columns {
    grid-template-columns:1fr
  }

}
@media(max-width:600px) {
  .admin-header-tools>span {
    display:none
  }
  .admin-section {
    padding:16px
  }
  .admin-stats {
    gap:10px
  }
  .admin-stat {
    padding:16px
  }
  .admin-stat strong {
    font-size:24px
  }
  .admin-shell .data-heading {
    align-items:start;
    flex-direction:column
  }
  .admin-toolbar label {
    width:100%
  }
  .admin-toolbar input,.admin-toolbar select {
    width:100%
  }
  .admin-kv {
    grid-template-columns:1fr
  }
}
</style>
