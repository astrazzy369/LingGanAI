<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowReactive } from 'vue'
import { publicFileUrl, type PublicDownload } from '../../services/downloads'
import { fileSize, saveFile, shareImages, type MediaFile } from './photo-transfer'
import LivePreview from './LivePreview.vue'
import Icon from './DeliveryIcon.vue'
import { usePreviews } from './previews'

const props = defineProps<{ ordered?:PublicDownload['files']; info: PublicDownload; token: string; loading: boolean }>()
const emit = defineEmits<{ used: []; busy: [value: boolean]; sync: [] }>()
const { urls, failures, load } = usePreviews(
  props.token,
  props.info.files.map((f) => f.id),
)
const android = /Android/i.test(navigator.userAgent)
const androidHelp = '下载后请在相册的「下载」相簿或文件管理的 Download 目录查看。'
const originals = ref(false)
const checked = ref(props.info.files.map((f) => f.id))
const selected = computed(() => props.info.files.filter((f) => checked.value.includes(f.id)))
const prepared = shallowReactive(new Map<string, { file: File; url: string }>())
const needed = computed(() => selected.value.filter((f) => !prepared.has(f.id)).length)
const enough = computed(() => !needed.value || props.info.remainingDownloads > 0)
const multi = computed(() => props.info.files.length > 1)
const progress = ref(''),
  notice = ref(''),
  error = ref(''),
  busy = ref(false)
const disabled = computed(() => busy.value || props.loading)
const preview = ref<HTMLDialogElement>(),
  slides = ref<MediaFile[]>([]),
  index = ref(0)
const slide = computed(() => slides.value[index.value])
const controller = new AbortController()
const active = () => !controller.signal.aborted && Date.now() < props.info.expiresAt
onBeforeUnmount(() => {
  controller.abort()
  for (const photo of prepared.values()) URL.revokeObjectURL(photo.url)
  prepared.clear()
})
function toggleAll() {
  checked.value = checked.value.length === props.info.files.length ? [] : props.info.files.map((f) => f.id)
}
function show(files: MediaFile[], position = 0, original = true) {
  originals.value = original
  slides.value = files
  index.value = position
  if (!preview.value?.open) preview.value?.showModal()
}
async function prepare(file: MediaFile, batch: string, first: boolean) {
  const cached = prepared.get(file.id)
  if (cached) return cached.file
  const response = await fetch(publicFileUrl(props.token, file.id), {
    headers: { 'X-Photo-Batch': batch },
    signal: controller.signal,
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  })
  if (!response.ok) throw new Error('unavailable')
  if (first && active()) emit('used')
  const blob = await response.blob()
  if (!active() || !blob.size || blob.size !== file.size || blob.type.split(';')[0] !== file.contentType)
    throw new Error('incomplete')
  const original = new File([blob], file.filename, { type: file.contentType })
  prepared.set(file.id, { file: original, url: URL.createObjectURL(original) })
  return original
}
async function deliver(action: 'album' | 'download', selection: MediaFile[]) {
  if (
    !active() ||
    disabled.value ||
    !selection.length ||
    (!props.info.remainingDownloads && selection.some((f) => !prepared.has(f.id)))
  )
    return
  busy.value = true
  emit('busy', true)
  error.value = notice.value = ''
  const preparing = selection.some((item) => !prepared.has(item.id))
  let failed = false
  try {
    const batch = Array.from(crypto.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2,'0')).join('')
    let first = true
    const files: File[] = []
    for (const item of selection) {
      if (!active()) return
      const cached = prepared.get(item.id)
      if (!cached) progress.value = '正在准备原图 ' + (files.length + 1) + ' / ' + selection.length
      files.push(cached?.file ?? (await prepare(item, batch, first)))
      if (!cached) first = false
    }
    progress.value = ''
    if (!active()) return
    if (android && action === 'album') {
      if (selection.length === 1) {
        saveFile(files[0], files[0].name)
        notice.value = '已请求下载。' + androidHelp
      } else notice.value = '原图已就绪，请逐张下载。'
      return show(selection)
    }
    if (action === 'download') {
      saveFile(files[0], files[0].name)
      notice.value = android ? androidHelp : '已交给浏览器下载，请在下载列表中查看。'
      return
    }
    const result = shareImages(files)
    if (result === 'preview') return show(selection)
    if (result === 'tap') {
      notice.value = '原图已就绪，请再点下方按钮打开系统分享。'
      return
    }
    try {
      await result
      notice.value = '分享面板已关闭。若选择了存储图像，请到「照片」中查看。'
    } catch (e) {
      if (!active()) return
      if (e instanceof Error && e.name === 'AbortError') notice.value = '已取消分享，原图已保留在本页。'
      else if (preparing && e instanceof Error && e.name === 'NotAllowedError')
        notice.value = '图片已就绪，请再点一次下方按钮打开系统分享。'
      else show(selection)
    }
  } catch {
    if (active()) {
      error.value = '下载未确认，已暂停。已准备的原图可以继续使用，请核对剩余次数。'
      failed = true
    }
  } finally {
    busy.value = false
    progress.value = ''
    emit('busy', false)
    if (failed && active() && props.info.remainingDownloads > 0) emit('sync')
  }
}
function saveSlide() {
  if (!slide.value) return
  preview.value?.close()
  void deliver('album', [slide.value])
}
</script>
<template>
  <section class="sheet">
    <div class="line">
      <h2>
        {{ ordered ? '笔记配图' : multi ? '选择图片' : '原图文件' }}
        <small v-if="multi">{{ checked.length }} / {{ info.files.length }}</small>
      </h2>
      <button v-if="multi" class="link" :disabled="disabled" @click="toggleAll">
        {{ checked.length === info.files.length ? '取消全选' : '全选' }}
      </button>
      <small v-else-if="info.files.length&&!ordered">{{ fileSize(info.files[0].size) }}</small>
    </div>
    <div class="photo-grid" :class="{ single: !multi && !ordered }">
      <article v-for="(file, i) in ordered || info.files" :key="file.id" :data-download-file="file.id">
        <template v-if="file.contentType==='video/mp4'">
         <LivePreview :token="token" :id="file.id" :number="i+1"/>
         <small class="live-caption">◎ LIVE</small>
        </template>
        <template v-else>
        <button
          class="thumb"
          :aria-label="'预览第' + (i + 1) + '张图片'"
          @click="failures.has(file.id) ? load(file.id) : show(info.files, info.files.findIndex(f=>f.id===file.id), false)"
        >
          <img v-if="urls.has(file.id)" :src="urls.get(file.id)" :alt="file.filename" />
          <span v-else-if="failures.has(file.id)">重新加载缩略图</span>
          <span v-else>加载中…</span>
          <b v-if="multi||ordered">{{ i + 1 }}</b>
        </button>
        <label v-if="multi" class="choice"
          ><input
            v-model="checked"
            :disabled="disabled"
            type="checkbox"
            :value="file.id"
            :aria-label="'选择第' + (i + 1) + '张'" /><span><Icon name="check" /></span
        ></label>
        <div class="line">
          <div class="flexible">
            <p class="filename" :title="file.filename">{{ file.filename }}</p>
            <small :class="{ ready: prepared.has(file.id) }">{{
              prepared.has(file.id) ? '原图已就绪' : fileSize(file.size)
            }}</small>
          </div>
          <button
            class="icon-button"
            :aria-label="'下载文件' + (i + 1)"
            title="下载原图到文件"
            :disabled="disabled || (!prepared.has(file.id) && !info.remainingDownloads)"
            @click="deliver('download', [file])"
          >
            <Icon name="download" />
          </button>
        </div>
        </template>
      </article>
    </div>
  </section>
  <p class="hint">{{ordered?'点封面预览，不占下载次数。静态图按批计次，实况图分别保存。':'点图片放大预览，不占下载次数。一次批量下载只计 1 次，已就绪的原图可重复保存。'}}</p>
  <footer v-if="info.files.length" :class="ordered?'sheet':'dock'">
    <p v-if="error" role="alert">{{ error }}</p>
    <p v-else-if="!enough" role="alert">剩余 {{ info.remainingDownloads }} 次，请只选已就绪图片。</p>
    <p v-else role="status">{{ notice || (android ? (checked.length > 1 ? '打开原图后逐张下载，也可长按保存。' : androidHelp) : '在系统分享中选「存储图像」，或长按原图保存。') }}</p>
    <button class="cta" :disabled="disabled || !checked.length || !enough" @click="deliver('album', selected)">
      <Icon :name="android ? 'download' : 'share'" />{{ progress || (android ? (checked.length > 1 ? '逐张保存原图' : '下载原图') : ordered?'保存静态图片到相册':needed ? '保存到相册' : '分享或保存到相册')
      }}{{ !progress && multi ? ' · ' + checked.length + ' 张' : '' }}
    </button>
  </footer>
  <dialog ref="preview" :aria-label="originals ? '原图预览' : '图片预览'">
    <template v-if="slide">
      <div class="line">
        <strong>{{ originals ? '原图' : '图片' }}预览 · {{ index + 1 }} / {{ slides.length }}</strong>
        <button class="icon-button" aria-label="关闭预览" @click="preview?.close()"><Icon name="close" /></button>
      </div>
      <img
        v-if="originals || urls.has(slide.id)"
        class="full"
        :key="slide.id"
        :src="originals ? prepared.get(slide.id)?.url : urls.get(slide.id)"
        :alt="slide.filename"
      />
      <button class="outline" v-else-if="failures.has(slide.id)" @click="load(slide.id)">重新加载预览</button>
      <p v-else>正在加载预览…</p>
      <p v-if="android && originals">{{ slides.length === 1 ? '已请求下载。' : '点「下载文件」逐张保存。' }}{{ androidHelp }}未弹出下载时，可长按原图选择「保存图片」。</p>
      <p v-else>{{ originals ? '长按原图，选择「存储到照片」或「保存图片」' : '当前为缩略图，预览不占下载次数' }}</p>
      <div class="switch">
        <button v-if="slides.length > 1" :disabled="!index" @click="index--">上一张</button>
        <button v-if="originals" @click="saveFile(prepared.get(slide.id)!.file, slide.filename)">下载文件</button>
        <button
          v-else
          class="save-one"
          :disabled="disabled || (!info.remainingDownloads && !prepared.has(slide.id))"
          @click="saveSlide"
        >
          保存原图
        </button>
        <button v-if="slides.length > 1" :disabled="index === slides.length - 1" @click="index++">下一张</button>
      </div>
    </template>
  </dialog>
</template>
<style scoped>
.photo-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px 12px;
  margin-top: 14px;
}
.photo-grid.single {
  grid-template-columns: minmax(0, 1fr);
}
article {
  position: relative;
  min-width: 0;
}
.photo-grid .line {
  gap: 4px;
  margin-top: 6px;
}
.photo-grid .icon-button {
  min-width: 38px;
  min-height: 40px;
}
.thumb {
  position: relative;
  overflow: hidden;
  background: var(--lg-raised);
  border-radius: 12px;
  width: 100%;
  aspect-ratio: 1;
  color: var(--sub);
  font-size: 13px;
}
.single .thumb {
  aspect-ratio: auto;
  min-height: 140px;
}
.thumb img {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.single img {
  height: auto;
  max-height: 43dvh;
  object-fit: contain;
}
.thumb b {
  position: absolute;
  bottom: 7px;
  left: 7px;
  border-radius: 7px;
  font-size: 12px;
  padding: 1px 7px;
  background: #171320a6;
  color: white;
}
.choice {
  position: absolute;
  right: 0;
  top: 0;
  width: 46px;
  height: 46px;
  display: grid;
  place-items: center;
  cursor: pointer;
}
.choice input {
  position: absolute;
  opacity: 0;
  width: 100%;
  height: 100%;
  cursor: pointer;
}
.choice span {
  display: grid;
  place-items: center;
  width: 25px;
  height: 25px;
  border-radius: 50%;
  border: 2px solid var(--lg-line);
  color: transparent;
  background: #19142230;
  box-shadow: 0 1px 6px #201e2938;
}
.choice input:checked + span {
  background: var(--lg-action);
  color: var(--lg-inverse);
}
.choice input:focus-visible + span {
  outline: 2px solid var(--accent);
}
.choice svg {
  width: 16px;
  stroke-width: 3;
}
.switch button.save-one {
  background: var(--lg-action);
  color: var(--lg-inverse);
}
.ready {
  color: var(--accent);
}
dialog {
  width: min(94vw, 540px);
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
.full {
  display: block;
  max-width: 100%;
  max-height: 61dvh;
  margin: 8px auto;
  border-radius: 10px;
  -webkit-touch-callout: default;
}
.switch {
  margin-top: 10px;
  display: flex;
  gap: 6px;
}
.switch button {
  background: var(--lg-field);
  border-radius: 10px;
  min-height: 44px;
  flex: 1;
  font-size: 14px;
  font-weight: 600;
}
.live-caption{display:block;margin-top:10px;color:var(--accent);font-weight:650}
article :deep(.live-poster.compact){width:100%;height:auto;aspect-ratio:3/4;border-radius:12px}
</style>
