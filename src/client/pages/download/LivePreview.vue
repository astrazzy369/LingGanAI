<script setup lang="ts">
import { ref } from 'vue'
import { usePreviews } from './previews'
import Icon from './DeliveryIcon.vue'
const props = defineProps<{ token: string; id: string; number?: number }>()
const { urls, failures, load } = usePreviews(props.token, [props.id])
const dialog = ref<HTMLDialogElement>()
const visible = ref(false)
const video = ref<HTMLVideoElement>()
const needsTap = ref(false)
async function startPreview() {
  const player = video.value
  if (!player || !visible.value) return
  player.muted = true
  try {
    await player.play()
  } catch (error) {
    if (player === video.value && error instanceof Error && error.name === 'NotAllowedError') needsTap.value = true
  }
}
const clip = 'clip:' + props.id
function play() {
  needsTap.value = false
  visible.value = true
  dialog.value?.showModal()
  void load(props.id, true)
}
</script>
<template>
  <button
    class="live-poster"
    :class="{ compact: number }"
    :aria-label="number ? '预览第' + number + '张 Live 图' : '播放 Live 图预览'"
    @click="play"
  >
    <img v-if="urls.has(id)" :src="urls.get(id)" alt="Live 图封面" />
    <span v-else>{{ failures.has(id) ? '点此播放' : '加载中' }}</span>
    <span class="play" v-if="urls.has(id)"
      ><svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
        <path d="M3 2Q3 0 5 1L14 7Q15 8 14 9L5 15Q3 16 3 14Z" /></svg
    ></span>
    <b v-if="number">{{ number }}</b>
  </button>
  <dialog ref="dialog" aria-label="Live 图预览" @close="visible = false">
    <div class="line">
      <strong>Live 图预览{{ number ? ' · 第 ' + number + ' 张' : '' }}</strong
      ><button class="icon-button" aria-label="关闭预览" @click="dialog?.close()"><Icon name="close" /></button>
    </div>
    <video
      v-if="visible && urls.has(clip)"
      :src="urls.get(clip)"
      :poster="urls.get(id)"
      playsinline
      muted
      autoplay
      loop
      ref="video"
      disablepictureinpicture
      disableremoteplayback
      @loadedmetadata="startPreview"
      @playing="needsTap = false"
      preload="auto"
    />
    <button v-else-if="failures.has(clip)" class="outline" @click="play">重新加载动态预览</button>
    <p v-else role="status">正在加载动态预览…</p>
    <button v-if="needsTap" class="outline" @click="startPreview">轻点播放预览</button>
    <p>静音预览不占下载次数，保存时使用原视频。</p>
  </dialog>
</template>
<style scoped>
.live-poster {
  display: flex;
  position: relative;
  min-height: 112px;
  width: 100%;
  overflow: hidden;
  isolation: isolate;
  background: var(--lg-raised);
  border-radius: 13px;
  margin-top: 10px;
  color: var(--lg-secondary);
  font-size: 12px;
}
.live-poster img {
  display: block;
  width: 100%;
  max-height: 35dvh;
  object-fit: contain;
}
.compact {
  margin: 0;
  flex-shrink: 0;
  min-height: 0;
  width: clamp(66px, 21vw, 96px);
  aspect-ratio: 1;
}
.compact img {
  height: 100%;
  object-fit: cover;
}
.play {
  position: absolute;
  inset: 0;
  margin: auto;
  display: grid;
  place-items: center;
  background: #120c178f;
  box-shadow: 0 0 0 1px color-mix(in srgb,var(--lg-surface) 63%,transparent);
  color: white;
  width: 50px;
  height: 50px;
  border-radius: 50%;
}
.compact .play {
  width: 30px;
  height: 30px;
}
.compact svg {
  width: 12px;
}
.live-poster b {
  position: absolute;
  top: 0;
  left: 0;
  padding: 1px 6px;
  background: #120c1799;
  color: white;
  font-size: 11px;
  border-radius: 0 0 6px 0;
}
dialog {
  width: min(94vw, 520px);
  max-width: 100%;
  border: 0;
  border-radius: 20px;
  padding: 14px;
  color: inherit;
  text-align: center;
}
dialog::backdrop {
  background: #10111bcc;
}
video::-webkit-media-controls,
video::-webkit-media-controls-start-playback-button {
  display: none !important;
}
video {
  pointer-events: none;
  display: block;
  width: 100%;
  max-height: 64dvh;
  background: #101015;
  margin: 12px auto;
  border-radius: 12px;
}
</style>
