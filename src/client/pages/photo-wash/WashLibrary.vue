<script setup lang="ts">
import DisplayPreview from '../../components/DisplayPreview.vue'
import {previewUrl} from '../../services/preview'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import WashBadge from '../../components/WashBadge.vue'
import StudioIcon from '../../components/StudioIcon.vue'
import { usePrivateImages } from '../../composables/usePrivateImages'
import { imageUrl, type Asset } from '../../services/business'
import { isWashedImage } from '../../../shared/photo-wash'

const props = defineProps<{ sources: Asset[]; selected: string[] }>()
const emit = defineEmits<{ close: []; apply: [assets: Asset[], ids: string[]] }>()
const dialog = ref<HTMLDialogElement>()
const gallery = ref<HTMLDivElement>()
const { assets, nextOffset, load, loadMore } = usePrivateImages()
const loading = ref(false)
const error = ref('')
const fetchError = ref(false)
const controller = new AbortController()
const tabs = { all: '全部', original: '原图', washed: '已洗图', chosen: '已选' }
const filter = ref<keyof typeof tabs>('all')
const draft = ref([...props.selected])
const selected = computed(() => new Set(draft.value))
const sourceIds = new Set(props.sources.map((a) => a.id))
const choices = computed(
  () =>
    new Map(
      [...props.sources, ...assets.value]
        .filter((a) => ['image/jpeg', 'image/png', 'image/webp'].includes(a.contentType))
        .map((a) => [a.id, a]),
    ),
)
const visible = computed(() =>
  [...choices.value.values()].filter((a) => {
    if (filter.value === 'chosen') return selected.value.has(a.id)
    if (filter.value === 'all') return true
    return isWashedImage(a.id) === (filter.value === 'washed')
  }),
)
// Existing input cards remain available even when unchecked. Only add new cards on confirmation.
const additions = computed(() =>
  draft.value.flatMap((id) => {
    const a = choices.value.get(id)
    return a && !sourceIds.has(id) ? [a] : []
  }),
)
const size = computed(() => [...props.sources, ...additions.value].reduce((sum, a) => sum + a.size, 0))
const tooLarge = computed(
  () => props.sources.length + additions.value.length > 100 || size.value > 32 * 1024 * 1024,
)
function toggle(id: string) {
  error.value = ''
  if (selected.value.has(id)) {
    draft.value = draft.value.filter((v) => v !== id)
    return
  }
  draft.value.push(id)
  if (tooLarge.value) {
    draft.value.pop()
    error.value = '每批最多 100 张，合计 32 MB。可先回到列表移除未选图片。'
  }
}
function clear() {
  draft.value = []
  error.value = ''
}
function confirm() {
  if (tooLarge.value) return
  emit('apply', [...props.sources, ...additions.value], draft.value.slice())
}
async function read(more = false) {
  if (loading.value) return
  loading.value = true
  fetchError.value = false
  try {
    await (more ? loadMore : load)(controller.signal)
  } catch {
    if (!controller.signal.aborted) fetchError.value = true
  } finally {
    loading.value = false
  }
}
watch(filter, () => gallery.value?.scrollTo(0, 0))
onMounted(() => {
  dialog.value?.showModal()
  void read()
})
onBeforeUnmount(() => controller.abort())
</script>

<template>
  <dialog
    ref="dialog"
    aria-label="选择私有图片"
    class="wash-library"
    @close="emit('close')"
    @click.self="dialog?.close()"
  >
    <div class="frame">
      <header>
        <h2>素材库</h2>
        <button class="close" aria-label="关闭素材库" autofocus @click="dialog?.close()">
          <StudioIcon name="close" />关闭
        </button>
      </header>
      <nav aria-label="筛选素材">
        <button v-for="(name, key) in tabs" :key="key" :aria-pressed="filter === key" @click="filter = key">
          {{ name }}<span v-if="key === 'chosen'">{{ draft.length }}</span>
        </button>
        <button class="clear" :disabled="!draft.length" @click="clear">取消全选</button>
      </nav>
      <div ref="gallery" class="gallery">
        <div class="library-grid">
          <button
            v-for="a in visible"
            :key="a.id"
            class="library-item"
            :aria-pressed="selected.has(a.id)"
            :title="a.filename"
            @click="toggle(a.id)"
          >
            <span class="thumb">
              <DisplayPreview decoding="async" :src="previewUrl(imageUrl(a.id))" alt="" loading="lazy" />
              <WashBadge :asset-id="a.id" />
              <span class="check" aria-hidden="true"
                ><svg viewBox="0 0 20 20"><path d="m5 10 3.5 3.5L15 7" /></svg
              ></span>
            </span>
            <span class="filename">{{ a.filename }}</span>
          </button>
        </div>
        <p v-if="loading" role="status">正在读取素材…</p>
        <div v-else-if="fetchError" class="more">
          <p role="alert">素材加载失败</p>
          <button @click="read(assets.length > 0)">重新加载</button>
        </div>
        <template v-else>
          <p v-if="!visible.length">
            {{
              filter === 'chosen'
                ? '还没有勾选图片'
                : nextOffset !== null
                  ? '已加载的素材中暂无匹配图片'
                  : '暂无匹配图片'
            }}
          </p>
          <button class="more" v-if="nextOffset !== null && filter !== 'chosen'" @click="read(true)">
            加载更多
          </button>
        </template>
      </div>
      <p v-if="error" role="alert">{{ error }}</p>
      <footer>
        <div aria-live="polite">
          <strong>已选 {{ draft.length }} 张</strong><small>再次点击图片可取消勾选</small>
        </div>
        <button @click="dialog?.close()">取消选择</button>
        <button class="confirm" :disabled="tooLarge || (!draft.length && !props.selected.length)" @click="confirm">
          完成选择
        </button>
      </footer>
    </div>
  </dialog>
</template>

<style scoped>
.wash-library {
  border: 0;
  border-radius: 18px;
  padding: 0;
  margin: auto;
  width: min(900px, 94vw);
  max-width: 94vw;
  max-height: 92dvh;
  color: var(--lg-text);
  box-shadow: 0 22px 68px #201a383d;
}
.wash-library::backdrop {
  background: #1f1e3466;
  backdrop-filter: blur(3px);
}
.frame {
  display: flex;
  flex-direction: column;
  max-height: 90dvh;
}
header,
nav,
footer,
.wash-library button,
.more {
  display: flex;
  align-items: center;
  gap: 9px;
}
header,
nav,
footer {
  padding: 16px 22px;
  flex-wrap: wrap;
}
header {
  justify-content: space-between;
  padding-bottom: 6px;
}
h2,
.wash-library p {
  margin: 0;
}
h2 {
  font-size: 19px;
}
.wash-library button {
  border: 1px solid var(--lg-line);
  border-radius: 9px;
  font: inherit;
  font-size: 14px;
  line-height: 1.4;
  padding: 9px 15px;
  background: var(--lg-field);
  color: var(--lg-text);
  cursor: pointer;
  justify-content: center;
}
.wash-library button:hover:not(:disabled) {
  background: var(--lg-field);
  border-color: var(--lg-accent);
}
.wash-library button:disabled {
  opacity: 0.5;
  cursor: default;
}
.wash-library button:focus-visible {
  outline: 3px solid color-mix(in srgb,var(--lg-accent) 50%,transparent);
  outline-offset: 2px;
}
.wash-library .close {
  padding: 7px 11px;
  gap: 5px;
  font-size: 13px;
}
.close .icon {
  width: 15px;
  height: 15px;
}
nav {
  padding-block: 8px 14px;
  border-bottom: 1px solid var(--line);
  gap: 5px;
}
.wash-library nav button {
  padding: 7px 13px;
  font-size: 13px;
  border: 0;
  gap: 5px;
}
.wash-library nav button[aria-pressed='true'] {
  background: var(--lg-tint);
  color: var(--red);
  font-weight: 600;
}
.wash-library .clear {
  margin-left: auto;
  color: var(--violet);
}
.gallery {
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  min-height: min(245px, 32dvh);
  padding: 18px 22px;
  background: var(--lg-surface);
}
.library-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 13px;
}
.wash-library button.library-item {
  display: block;
  min-width: 0;
  text-align: left;
  padding: 5px;
  border-radius: 12px;
}
.wash-library .library-item[aria-pressed='true'] {
  background: var(--lg-raised);
  border-color: var(--red);
  box-shadow: 0 0 0 1px var(--red);
}
.thumb,
.filename {
  display: block;
  overflow: hidden;
}
.thumb {
  position: relative;
  border-radius: 8px;
  aspect-ratio: 1;
  background: var(--lg-raised);
}
.thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.filename {
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: 12px;
  padding: 7px 4px 3px;
}
.check {
  position: absolute;
  top: 7px;
  right: 7px;
  width: 20px;
  height: 20px;
  border: 1.5px solid var(--lg-line);
  border-radius: 6px;
  background: #21213144;
  box-shadow: 0 1px 5px #24183633;
}
.check svg {
  stroke: none;
  fill: none;
  stroke-width: 2.3;
  stroke-linecap: round;
  stroke-linejoin: round;
}
[aria-pressed='true'] .check {
  background: var(--lg-accent-fill);
}
[aria-pressed='true'] .check svg {
  stroke: white;
}
.gallery p,
.more {
  margin: 18px auto !important;
  text-align: center;
  justify-content: center;
  color: var(--muted);
}
.wash-library [role='alert'] {
  color: var(--red);
  padding: 8px 22px;
  background: var(--lg-tint);
}
footer {
  border-top: 1px solid var(--line);
  box-shadow: 0 -4px 18px #1f1e3407;
}
footer div {
  margin-right: auto;
}
footer small {
  display: block;
  color: var(--muted);
  font-size: 12px;
  margin-top: 2px;
}
.wash-library .confirm {
  background: var(--red);
  color: var(--lg-inverse);
  font-weight: 600;
  border-color: var(--red);
}
.wash-library .confirm:hover:not(:disabled) {
  background: var(--lg-accent-fill);
  border-color: var(--lg-accent);
}
@media (max-width: 860px) {
  .library-grid {
    grid-template-columns: repeat(4, minmax(0, 1fr));
  }
}
@media (max-width: 620px) {
  .library-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }
  header,
  nav,
  footer,
  .gallery {
    padding-inline: 12px;
  }
  footer small {
    display: none;
  }
  .wash-library nav button,
  .wash-library footer button {
    padding: 7px 8px;
  }
}
</style>
