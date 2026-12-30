<script setup lang="ts">
import { linkDeadline } from '../../../../shared/asset-retention'
import LivePreview from './LivePreview.vue'
import PhotoAlbum from './PhotoAlbum.vue'
import Icon from './DeliveryIcon.vue'
import { isAlbum, isMotion, fileSize, saveFile, type MediaFile } from './photo-transfer'
import MobileCopy from './MobileCopy.vue'
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { publicDownload, publicFileUrl, publicShortcutUrl, type PublicDownload } from '../../services/downloads'
import { isLivePhotoFileName } from '../../../shared/live-photo-files'
import SingleShortcutGuide from './SingleShortcutGuide.vue'
import { liveShortcutName, liveBatchShortcutName, shortcutRunUrl } from '../../../shared/live-shortcut'
import ShortcutInstallEntry from '../../components/ShortcutInstallEntry.vue'
import BatchShortcutGuide from '../../components/BatchShortcutGuide.vue'
const route = useRoute(),
  info = ref<PublicDownload>(),
  error = ref(''),
  message = ref(''),
  loading = ref(false),
  downloading = ref('')
const now = ref(Date.now()),
  expired = computed(() => !!info.value && now.value >= info.value.expiresAt),
  timer = setInterval(() => {
    now.value = Date.now()
  }, 1000)
let alive = true,
  turn = 0,
  controller = new AbortController()
const token = () => String(route.params.token ?? '')
const photoBusy = ref(false)
let awaitingReturn = false
const photos = computed(
  () =>
    !!info.value &&
    !info.value.shortcut &&
    !info.value.shortcutBatch &&
    !pairedJPEG.value &&
    isAlbum(info.value.files),
)
const videoFile = computed(() => info.value?.files.find((file) => file.contentType === 'video/mp4'))
const motion = computed(() => info.value?.files.find(isMotion))
const busy = computed(() => loading.value || !!downloading.value || photoBusy.value)
const remaining = computed(() => {
  const seconds = Math.max(0, Math.ceil(((info.value?.expiresAt ?? 0) - now.value) / 1000))
  if (seconds < 60) return seconds + ' 秒'
  const minutes = Math.ceil(seconds / 60)
  if (minutes < 60) return minutes + ' 分钟'
  return Math.floor(minutes / 60) + ' 小时 ' + (minutes % 60 ? (minutes % 60) + ' 分钟' : '')
})
const totalSize = computed(() => fileSize(info.value?.files.reduce((n, f) => n + f.size, 0) ?? 0))
const staticInfo=computed(()=>info.value?.mixed&&info.value.shortcutBatch?{...info.value,remainingDownloads:info.value.staticRemaining??0,files:info.value.files.filter(f=>f.contentType.startsWith('image/'))}:undefined)
const heading = computed(() => info.value?.mixed?'笔记预览':
  info.value?.shortcutBatch
    ? '批量实况照片'
    : info.value?.shortcut
      ? '实况照片'
      : photos.value
        ? info.value?.copy ? '整篇笔记' : '保存图片'
        : motion.value
          ? '动态照片'
          : pairedJPEG.value || pairedZIP.value
            ? '实况配对文件'
            : '保存文件',
)
function used() {
  if(info.value?.staticRemaining)info.value.staticRemaining--
  if (info.value) info.value.remainingDownloads = Math.max(0, info.value.remainingDownloads - 1)
}
function waitForReturn() {
  awaitingReturn = true
}
// Keep only a random round identifier, never the full bearer URL.
const roundKey = () => 'live-round:' + token().slice(-16)
let round = ''
function restoreRound() {
  try {
    const value = localStorage.getItem(roundKey()) ?? ''
    return /^[a-f0-9]{32}$/.test(value) ? value : ''
  } catch { return '' }
}
const available = computed(() => info.value?.shortcutBatch?.items.filter(i => i.remainingDownloads > 0).length ?? 0)
const exhausted = computed(() => info.value?.shortcutBatch ? !available.value : !info.value?.remainingDownloads)
const saveLabel = computed(() => {
  if (exhausted.value) return '下载次数已用尽'
  const batch = info.value?.shortcutBatch
  if (!batch) return info.value?.remainingDownloads === info.value?.maxDownloads ? '保存为 iPhone 实况照片' : '再次保存到 iPhone'
  if (!pendingBatch.value) return '再次保存到 iPhone · ' + available.value + ' 张'
  if (batch.savedCount) return '继续保存剩余 ' + pendingBatch.value + ' 张'
  return (info.value?.mixed ? '保存 Live 图到 iPhone · ' : '批量保存到 iPhone · ') + pendingBatch.value + ' 张'
})
function openShortcut(restart = false) {
  if (!(info.value?.shortcut || info.value?.shortcutBatch) || expired.value || loading.value || downloading.value)
    return
  const manifest = new URL(publicShortcutUrl(token(), 'manifest'), window.location.origin)
  if (exhausted.value) return
  const batch = info.value.shortcutBatch
  if (batch) {
    // An unfinished pre-upgrade batch can still resume through its original URLs.
    if (restart || !pendingBatch.value || (!round && !batch.savedCount)) {
      round = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('')
      try { localStorage.setItem(roundKey(), round) } catch { /* in-memory resume */ }
      batch.savedCount = 0
      for (const item of batch.items) item.savedAt = null
    }
    if (round) manifest.searchParams.set('round', round)
  }
  waitForReturn()
  message.value = '请在「照片」中确认实况标记，长按照片可播放。'
  window.location.assign(shortcutRunUrl(manifest.href, !!info.value.shortcutBatch))
}
const pendingBatch = computed(
  () =>
    info.value?.shortcutBatch?.items.filter((item) => item.savedAt === null && item.remainingDownloads > 0)
      .length ?? 0,
)
const isPairZip = (file: PublicDownload['files'][number]) =>
  file.contentType === 'application/zip' && isLivePhotoFileName(file.filename, 'zip')
const pairedZIP = computed(() => info.value?.files.some(isPairZip))
const pairedJPEG = computed(() => {
  const files = info.value?.files ?? []
  return files.find(
    (file) =>
      file.contentType === 'image/jpeg' &&
      isLivePhotoFileName(file.filename, 'jpg') &&
      files.some(
        (video) =>
          video.contentType === 'video/quicktime' && video.filename === file.filename.slice(0, -4) + '.MOV',
      ),
  )
})
function downloadLabel(file: PublicDownload['files'][number]) {
  if (isPairZip(file)) return '下载配对 ZIP'
  if (!pairedJPEG.value) return '下载文件'
  if (file.id === pairedJPEG.value.id) return '下载原始 JPEG'
  const stem = pairedJPEG.value.filename.slice(0, -4)
  if (file.filename === stem + '.MOV') return '下载配对 MOV'
  return '下载文件'
}
function fileTitle(file: MediaFile) {
  if (isMotion(file)) return 'Android 动态照片'
  if (isPairZip(file)) return '配对 ZIP'
  if (file.contentType === 'video/quicktime') return '配对 MOV'
  if (file.contentType === 'video/mp4') return '普通 MP4 视频'
  if (file.contentType === 'image/jpeg') return pairedJPEG.value ? '原始 JPEG' : '静态封面'
  return file.contentType.split('/').pop()?.toUpperCase() + ' 文件'
}
async function refresh(preserveError = false) {
  const epoch = turn
  loading.value = true
  if (!preserveError) error.value = ''
  try {
    const result = await publicDownload(token(), controller.signal, round)
    if (alive && epoch === turn) info.value = result
  } catch (e) {
    if (alive && epoch === turn && !(e instanceof Error && e.name === 'AbortError')) {
      if (!preserveError || !photos.value || !(e instanceof TypeError)) info.value = undefined
      error.value =
        e instanceof TypeError
          ? '网络连接失败，请检查网络后刷新。'
          : '链接已到期、撤销、次数用尽或文件不可用，请联系分享者重新生成。'
    }
  } finally {
    if (alive && epoch === turn) loading.value = false
  }
}
async function download(file: PublicDownload['files'][number]) {
  if (downloading.value || !info.value || expired.value) return
  const epoch = turn
  downloading.value = file.id
  error.value = ''
  message.value = ''
  try {
    const path = info.value.shortcutBatch
      ? publicShortcutUrl(token(), 'video') + '/' + encodeURIComponent(file.id)
      : info.value.shortcut
        ? publicShortcutUrl(token(), 'video')
        : publicFileUrl(token(), file.id)
    const response = await fetch(path, {
      signal: controller.signal,
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    })
    if (!response.ok) throw new Error('下载未完成，请刷新链接状态后核对剩余次数')
    const blob = await response.blob()
    if (!alive || epoch !== turn) return
    saveFile(blob, file.filename)
    message.value = '文件已交给浏览器下载，请检查下载列表'
  } catch (e) {
    if (alive && epoch === turn && !(e instanceof Error && e.name === 'AbortError'))
      error.value =
        e instanceof TypeError
          ? '下载未确认，请刷新状态核对剩余次数；不会自动重试'
          : e instanceof Error
            ? e.message
            : '下载未确认，请刷新状态；不会自动重试'
  } finally {
    if (alive && epoch === turn) {
      downloading.value = ''
      await refresh(true)
    }
  }
}
watch(
  () => route.params.token,
  () => {
    turn++
    round = restoreRound()
    photoBusy.value = false
    awaitingReturn = false
    controller.abort()
    controller = new AbortController()
    info.value = undefined
    downloading.value = ''
    message.value = ''
    void refresh()
  },
  { immediate: true },
)
function returnedToPage() {
  if (document.visibilityState === 'visible' && awaitingReturn && !busy.value) {
    awaitingReturn = false
    round = restoreRound() || round
    void refresh()
  }
}
onMounted(() => document.addEventListener('visibilitychange', returnedToPage))
onBeforeUnmount(() => {
  alive = false
  turn++
  controller.abort()
  clearInterval(timer)
  document.removeEventListener('visibilitychange', returnedToPage)
})
</script>
<template>
  <MobileCopy v-if="info?.copy && !info.files.length && !expired" :key="token()" :copy="info.copy" :expires-at="info.expiresAt" />
  <main v-else class="delivery">
    <div class="delivery-inner">
      <header>
        <strong><i></i>灵感AI</strong>
        <button
          class="link"
          :disabled="busy || (!info?.shortcutBatch && info?.remainingDownloads === 0)"
          aria-label="刷新下载状态"
          @click="refresh()"
        >
          <Icon name="refresh" />刷新状态
        </button>
      </header>
      <template v-if="info && !expired">
        <section class="intro">
          <div>
            <h1>文件下载</h1>
            <h2>{{ heading }}</h2>
            <p v-if="staticInfo">静态图 {{staticInfo.files.length}} 张 · Live 图 {{info.shortcutBatch?.items.length}} 张 · {{totalSize}}</p>
            <p v-else-if="info.shortcutBatch">iPhone · 共 {{ info.files.length }} 张 · {{ totalSize }}</p>
            <p v-else-if="info.shortcut">iPhone · {{ info.shortcut.durationSeconds }} 秒 · {{ totalSize }}</p>
            <p v-else>{{ info.files.length }} {{ photos ? '张原图' : '个文件' }} · {{ totalSize }}</p>
          </div>
          <div class="stamp">
            <Icon :name="photos ? 'album' : info.shortcut || info.shortcutBatch || motion ? 'live' : 'download'" />
          </div>
        </section>
        <div class="meta">
          <span :title="linkDeadline(info.expiresAt)"><Icon name="clock" />{{ linkDeadline(info.expiresAt, remaining) }}</span
          ><span v-if="staticInfo&&staticInfo.files.length">静态剩 {{info.staticRemaining}} 批 · 实况按张计</span><span v-else-if="photos">剩余图片下载批次：{{ info.remainingDownloads }}</span><span v-else>剩余文件下载次数：{{ info.remainingDownloads }}</span>
        </div>
        <p v-if="error" role="alert">{{ error }}</p>
        <PhotoAlbum v-if="staticInfo" :key="token()+':mixed'" :info="staticInfo" :ordered="info.files" :token="token()" :loading="loading" @busy="photoBusy=$event" @used="used" @sync="refresh(true)"/>
        <PhotoAlbum
          v-if="photos"
          :key="token()"
          :info="info"
          :token="token()"
          :loading="loading"
          @busy="photoBusy = $event"
          @used="used"
          @sync="refresh(true)"
        />
        <template v-else-if="info.shortcut || info.shortcutBatch">
          <section v-if="info.shortcutBatch" class="sheet">
            <div class="line">
              <h2>保存进度</h2>
              <strong class="accent">已确认 {{ info.shortcutBatch.savedCount }} / {{ info.shortcutBatch.items.length }}</strong>
            </div>
            <progress :value="info.shortcutBatch.savedCount" :max="info.shortcutBatch.items.length" />
            <p>每张最多下载 3 次，多台手机共用。点封面预览不占次数。</p>
            <p v-if="available < info.shortcutBatch.items.length">已用尽次数的 {{ info.shortcutBatch.items.length - available }} 张将跳过。</p>
            <button v-if="pendingBatch && available > pendingBatch" class="outline" :disabled="busy" @click="openShortcut(true)">
              重新保存{{ available === info.shortcutBatch.items.length ? '全部' : '可下载的' }} {{ available }} 张
            </button>
            <p v-if="pendingBatch && available > pendingBatch">继续保存会跳过本轮已确认的照片。重新保存会再次占用下载次数。</p>
            <div
              v-for="(item, i) in info.shortcutBatch.items"
              :key="item.assetId"
              class="entry"
              :data-batch-item="item.assetId"
            >
              <b v-if="info.mixed">图 {{(item.position??i)+1}}</b>
              <LivePreview v-else :token="token()" :id="item.assetId" :number="i + 1" :key="token() + item.assetId" />
              <div class="flexible">
                <strong>{{
                  !item.remainingDownloads ? '次数已用尽' : item.savedAt !== null ? '本轮已确认' : '待保存'
                }}</strong
                ><small> · {{ item.durationSeconds }} 秒</small>
                <p class="filename">{{ item.fileName }}</p>
                <small>封面 {{ item.coverTimestampSeconds===0?'首帧':item.coverTimestampSeconds+' 秒' }} · 剩余 {{ item.remainingDownloads }} 次</small>
              </div>
              <button
                v-if="item.savedAt === null && item.remainingDownloads > 0"
                class="file-btn"
                :disabled="busy"
                :aria-label="'下载第' + (i + 1) + '张 MP4'"
                @click="download(info.files.find((file) => file.id === item.assetId)!)"
              >
                <Icon name="download" />{{ downloading === item.assetId ? '下载中' : 'MP4' }}
              </button>
            </div>
          </section>
          <section v-else-if="info.shortcut" class="sheet">
            <div class="line">
              <h2>保存到 iPhone 相册</h2>
              <span class="badge">LIVE</span>
            </div>
            <LivePreview v-if="info.files[0]" :key="token()" :token="token()" :id="info.files[0].id" />
            <p>点封面预览，不占下载次数。首次保存请先设置快捷指令。</p>
            <div v-if="info.files[0]" class="entry">
              <span class="number"><Icon name="live" /></span>
              <div class="flexible">
                <strong>实况原视频</strong><small> · 封面 {{ info.shortcut.coverTimestampSeconds===0?'首帧':info.shortcut.coverTimestampSeconds+' 秒' }}</small>
                <p class="filename">{{ info.files[0].filename }}</p>
              </div>
              <button class="file-btn" :disabled="busy || exhausted" aria-label="下载普通 MP4" @click="download(info.files[0])">
                <Icon name="download" />{{ downloading ? '下载中' : 'MP4' }}
              </button>
            </div>
          </section>
          <ShortcutInstallEntry
            :batch="!!info.shortcutBatch"
            :url="info.shortcutInstallUrl"
            class="sheet instructions"
          >
            <BatchShortcutGuide v-if="info.shortcutBatch" /><SingleShortcutGuide v-else />
          </ShortcutInstallEntry>
          <p class="hint">单独下载 MP4 只会得到普通视频。每次下载使用 1 次，传输中断也可能计入。</p>
          <footer :class="info.mixed?'sheet':'dock'">
            <p role="status">
              {{
                exhausted ? '请联系分享者重新生成二维码。' : message ||
                '将打开「' +
                  (info.shortcutBatch ? liveBatchShortcutName : liveShortcutName) +
                  '」，请按系统提示授权。'
              }}
            </p>
            <button class="cta" :disabled="busy || exhausted" @click="openShortcut()">
              <Icon name="live" />{{ saveLabel }}
            </button>
          </footer>
        </template>
        <template v-else>
          <section class="sheet">
            <LivePreview v-if="videoFile" :key="token()" :token="token()" :id="videoFile.id" />
            <p v-if="videoFile">点封面预览，不占下载次数。</p>
            <h2>{{ motion ? '选择保存格式' : '文件列表' }}</h2>
            <p v-if="motion">请下载「Android 动态照片」原文件，用支持动态照片的系统相册打开。</p>
            <p v-else-if="pairedZIP">在 iPhone「文件」中点按 ZIP 解压，用 PhotoSync 一起导入同名 JPEG 和 MOV。</p>
            <p v-else-if="pairedJPEG">下载 JPEG 和 MOV 两个原文件，再用 PhotoSync 一起导入。</p>
            <div v-for="(file, i) in info.files" :key="file.id" class="entry" :data-download-file="file.id">
              <div class="flexible">
                <strong>{{ fileTitle(file) }}</strong
                ><small> · {{ fileSize(file.size) }}</small>
                <p class="filename">{{ file.filename }}</p>
              </div>
              <button
                class="file-btn"
                :class="{ highlight: isMotion(file) || info.files.length === 1 }"
                :disabled="busy"
                :aria-label="downloadLabel(file) === '下载文件' ? '下载文件' + (i + 1) : downloadLabel(file)"
                @click="download(file)"
              >
                <Icon name="download" />{{
                  downloading === file.id
                    ? '正在下载'
                    : downloadLabel(file) === '下载文件'
                      ? '下载'
                      : downloadLabel(file)
                }}
              </button>
            </div>
          </section>
          <p v-if="message" role="status">{{ message }}</p>
          <p class="hint">每次下载使用 1 次，传输中断也可能计入。</p>
        </template>
        <MobileCopy v-if="info.copy" :key="token()+':copy'" :copy="info.copy" :expires-at="info.expiresAt" embedded />
        <div v-if="!info.copy" class="expiry">{{ linkDeadline(info.expiresAt) }}</div>
      </template>
      <section v-else class="sheet empty">
        <Icon :name="loading ? 'clock' : 'alert'" />
        <h1>{{ loading ? '正在读取下载链接' : '下载不可用' }}</h1>
        <p v-if="expired || error" role="alert">{{ expired ? '已到期，无法下载' : error }}</p>
        <button v-if="!loading" class="outline" @click="refresh()">重新检查链接</button>
      </section>
    </div>
  </main>
</template>
<style src="./delivery.css"></style>
