<script setup lang="ts">
import { isWashedImage } from '../../shared/photo-wash'
defineProps<{ assetId: string; compact?: boolean }>()
</script>

<template>
  <span class="wash-badge" :class="{ washed: isWashedImage(assetId), compact }">
    {{ isWashedImage(assetId) ? '已洗图' : '原图' }}
  </span>
</template>

<style scoped>
.wash-badge {
  position: absolute;
  left: 6px;
  bottom: 6px;
  border-radius: 5px;
  padding: 3px 7px;
  font-size: 11px;
  line-height: 1.35;
  font-weight: 600;
  color: #fff;
  background: rgb(31 31 45 / 80%);
  pointer-events: none;
  white-space: nowrap;
}
.wash-badge.washed {
  background: var(--lg-accent-fill);
}
.wash-badge.compact {
  inset: auto 0 0;
  padding: 1px 0;
  font-size: 10px;
  text-align: center;
  border-radius: 0 0 7px 7px;
}
</style>
