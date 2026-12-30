<script setup lang="ts">
defineProps<{ title: string; description: string }>()
</script>
<template><main class="auth-shell"><RouterLink class="brand" to="/"><span class="brand-mark" />灵感AI</RouterLink><section class="glass-panel auth-card"><p class="eyebrow">灵感AI 社区版</p><h1>{{ title }}</h1><p>{{ description }}</p><slot /><nav aria-label="账户导航">
 <RouterLink to="/login">用户登录</RouterLink><RouterLink to="/admin/login">管理员登录</RouterLink>
 <RouterLink to="/register">注册</RouterLink><RouterLink to="/forgot-password">找回密码</RouterLink>
 </nav><RouterLink class="subtle-link" to="/">返回本机首页</RouterLink></section></main></template>
