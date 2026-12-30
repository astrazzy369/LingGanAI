<script setup lang="ts">
import DisplayPreview from './DisplayPreview.vue'
import {previewUrl} from '../services/preview'
import RollingProgress from './RollingProgress.vue'
import {confirmAction} from '../services/decision'
import StudioIcon from './StudioIcon.vue'
import WashBadge from './WashBadge.vue'
import { computed, watch, reactive, onMounted, onBeforeUnmount, ref } from 'vue'
import { api } from '../services/auth'
import { accountRequest } from '../services/account-request'
import { imageUrl } from '../services/business'
import { useAuthStore } from '../stores/auth'
import {
  classificationLabels,
  c2paLabels,
  providerLabels,
  parsePendingDetections,
  type PendingDetectionItem,
  type ProvenanceReport,
} from '../../shared/image-provenance'
import type { LocalProvenanceDetector } from '../services/c2pa-runtime'
const props = defineProps<{ assetIds: string[]; sourceCount: number; disabled: boolean }>(),
  emit = defineEmits<{ busy: [value: boolean] }>(),
  auth = useAuthStore(),
  owner = auth.user?.id
const config = ref<{ localTimeoutMs?:number; fetchTimeoutMs?:number; openai: { configured: boolean }; google: { configured: boolean } }>(),
  reports = ref<ProvenanceReport[]>([]),
  nextOffset = ref<number | null>(null),
  error = ref(''),
  notice = ref(''),
  running = ref(false),
  loading = ref(false),
  pause = ref(false),
  done = ref(0),
  total = ref(0),
  detail = ref(''),
  externalBusy = ref(''),
  manualChoice = ref<Record<string, string>>({})
const consent = ref(false),
  statusFilter = ref('all'),
  sourceFilter = ref('all')
const pendingItems = ref<PendingDetectionItem[]>([]),
  recoveryKey = 'linggan.provenance.pending.' + owner
const providerOptions = [
  { id: 'openai', name: 'OpenAI', help: '检查 OpenAI 支持的来源信号' },
  { id: 'google', name: 'Google Verify AI', help: '评估 AI 生成特征，需项目准入' },
] as const
const enabled = reactive({ openai: false, google: false })
const busy = computed(() => props.disabled || running.value || !!externalBusy.value || loading.value)
const resumeProviders = computed(() => [...new Set(pendingItems.value.flatMap((i) => i.providers))])
const needsConsent = computed(() => enabled.openai || enabled.google || resumeProviders.value.length > 0)
const query = ref(''),
  scope = ref<'latest' | 'all'>('all'),
  latest = ref<ProvenanceReport[]>([])
const detailDialog = ref<HTMLDialogElement>(),
  singleConsent = ref(false),
  failedImages = ref(new Set<string>())
const labels = {
  confirmed_provider_signal: '明确 AI 信号',
  high_ai_likelihood: '较强 AI 特征',
  possible_ai: '可能含 AI 内容',
  no_supported_signal: '未发现 AI 信号',
  inconclusive: '暂无法判断',
  invalid_provenance: '凭证验证失败',
}
const breakdown = computed(() =>
  Object.entries(labels)
    .map(([key, name]) => ({
      key,
      name,
      count: latest.value.filter((r) => r.overall === key).length,
    }))
    .filter((item) => item.count),
)
function filterLatest(key: string) {
  const toggle = scope.value === 'latest' && statusFilter.value === key
  selectScope('latest')
  if (!toggle) statusFilter.value = key
}
const explanation = {
  confirmed_provider_signal: '可信凭证或已完成的官方检测中发现明确的 AI 来源信号。',
  high_ai_likelihood: 'Google 检测出较强的 AI 生成特征，建议结合来源凭证复核。',
  possible_ai: '发现可能与 AI 生成或编辑有关的线索，尚不足以确认来源。',
  no_supported_signal: '本次运行的检测未找到支持的 AI 来源信号，仍无法排除 AI 生成或编辑。',
  inconclusive: '有检测项未能得出结论，请查看各项状态和凭证详情。',
  invalid_provenance: '凭证签名或内容绑定未通过验证，建议使用未经编辑的原图复核。',
}
const manualLabels = { detected: '检测到 SynthID', not_detected: '未检测到', inconclusive: '无法判断' }
const signatureLabels = { valid: '通过', invalid: '未通过', unknown: '未知' }
const timeLabel = (ts: number) =>
  new Date(ts).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
const scopeRows = computed(() => (scope.value === 'latest' ? latest.value : reports.value))
const filtered = computed(() =>
  scopeRows.value.filter((r) => {
    const source = sourceFilter.value
    return (
      (!query.value.trim() || r.filename.toLowerCase().includes(query.value.trim().toLowerCase())) &&
      (statusFilter.value === 'all' || r.overall === statusFilter.value) &&
      (source === 'all' ||
        (source === 'local' && r.local.scope === 'browser_local') ||
        (source === 'manual' && r.manual.status === 'manual_official_check') ||
        (source === 'openai' && r.openai.status === 'completed') ||
        (source === 'google' && r.google.status === 'completed'))
    )
  }),
)
const hasFilter = computed(
  () => statusFilter.value !== 'all' || sourceFilter.value !== 'all' || !!query.value.trim(),
)
const selectedReport = computed(
  () => reports.value.find((r) => r.id === detail.value) ?? latest.value.find((r) => r.id === detail.value),
)
const detailIndex = computed(() => filtered.value.findIndex((r) => r.id === detail.value))
function clearFilters() {
  statusFilter.value = 'all'
  sourceFilter.value = 'all'
  query.value = ''
}
function openReport(report: ProvenanceReport) {
  detail.value = report.id
  singleConsent.value = false
  if (!detailDialog.value?.open) detailDialog.value?.showModal()
  detailDialog.value?.scrollTo(0, 0)
}
function closeReport() {
  detail.value = ''
  singleConsent.value = false
}
function move(by: number) {
  const row = filtered.value[detailIndex.value + by]
  if (row) openReport(row)
}
function selectScope(value: 'latest' | 'all') {
  scope.value = value
  clearFilters()
}
function restartLocal(report: ProvenanceReport) {
  if (busy.value || pendingItems.value.length) return
  detailDialog.value?.close()
  void run([report.assetId], true)
}
async function clearPending() {
  if (busy.value || !await confirmAction('放弃本次检测？','已保存的报告会保留。','放弃检测','warning')) return
  pendingItems.value = []
  persistPending()
  error.value = ''
  notice.value = ''
  consent.value = false
}
watch(
  () => props.assetIds.slice(),
  () => {
    if (!running.value) consent.value = false
  },
)
watch(
  () => props.sourceCount,
  (count) => {
    if (!count && !running.value && !pendingItems.value.length) {
      latest.value = []
      selectScope('all')
      notice.value = ''
      error.value = ''
    }
  },
)
watch([() => enabled.openai, () => enabled.google], () => {
  consent.value = false
})

let alive = true,
  detector: LocalProvenanceDetector | undefined
const current = () => alive && auth.user?.id === owner
const issue = (e: unknown) => (e instanceof Error ? e.message : '检测请求未完成')
function upsert(report: ProvenanceReport, add = false) {
  if (!current()) return
  const i = reports.value.findIndex((r) => r.id === report.id)
  if (i >= 0) reports.value[i] = report
  else reports.value.unshift(report)
  const index = latest.value.findIndex((r) => r.id === report.id)
  if (index >= 0) latest.value[index] = report
  else if (add) latest.value.push(report)
}
function persistPending() {
  try {
    if (pendingItems.value.length) localStorage.setItem(recoveryKey, JSON.stringify(pendingItems.value))
    else localStorage.removeItem(recoveryKey)
  } catch {
    if (current()) notice.value = '本机恢复列表无法保存，请保持页面打开；已生成报告仍保存在主系统'
  }
}
async function refresh(more = false) {
  if (busy.value) return
  loading.value = true
  try {
    const page = await api<{ items: ProvenanceReport[]; nextOffset: number | null }>(
      '/image-provenance?offset=' + (more ? (nextOffset.value ?? 0) : 0),
    )
    if (current()) {
      reports.value = more
        ? [...reports.value, ...page.items.filter((r) => !reports.value.some((old) => old.id === r.id))]
        : page.items
      nextOffset.value = page.nextOffset
      latest.value = latest.value.map((old) => page.items.find((r) => r.id === old.id) ?? old)
    }
  } catch (e) {
    if (current()) error.value = issue(e)
  } finally {
    loading.value = false
  }
}
onMounted(async () => {
  try {
    pendingItems.value = parsePendingDetections(JSON.parse(localStorage.getItem(recoveryKey) ?? '[]'))
  } catch (e) {
    error.value = issue(e)
  }
  try {
    config.value = await api('/image-provenance/config')
  } catch (e) {
    error.value = issue(e)
  }
  if (current()) await refresh()
})
onBeforeUnmount(() => {
  alive = false
  pause.value = true
  detector?.dispose()
  emit('busy', false)
})
async function external(report: ProvenanceReport, provider: 'openai' | 'google', authorized: boolean) {
  if (['completed', 'running', 'unknown'].includes(report[provider].status)) return report
  if (!authorized) throw Error('请先勾选第三方图片传输授权')
  if (!config.value?.[provider].configured) throw Error('所选检测服务尚未配置或开通；该项保留在未完成列表')
  const result = await api<ProvenanceReport>('/image-provenance/' + report.id + '/' + provider, {
    method: 'POST',
    csrf: auth.csrfToken,
    body: { expectedVersion: report.version, consent: true },
  })
  upsert(result)
  return result
}
async function run(ids = props.assetIds, localOnly = false, resume = false) {
  if (busy.value) return
  if (!ids.length || ids.length > 100) {
    error.value = '请先在左侧选择1–100张图片'
    return
  }
  const providers: Array<'openai' | 'google'> = resume
    ? [...new Set(pendingItems.value.flatMap((i) => i.providers))]
    : localOnly
      ? []
      : [...(enabled.openai ? ['openai' as const] : []), ...(enabled.google ? ['google' as const] : [])]
  if (providers.length && !consent.value) {
    error.value = '这批检测包含外部服务，请勾选图片传输授权后继续'
    return
  }
  if (!resume && pendingItems.value.length) return
  if (!resume) latest.value = []
  selectScope('latest')
  running.value = true
  emit('busy', true)
  pause.value = false
  error.value = ''
  notice.value = ''
  total.value = ids.length
  done.value = 0
  if (!resume) {
    pendingItems.value = ids.map((assetId) => ({
      assetId,
      requestKey: crypto.randomUUID(),
      providers: [...providers],
    }))
    persistPending()
  }
  try {
    const { LocalProvenanceDetector } = await import('../services/c2pa-runtime')
    if (!current()) return
    detector ??= new LocalProvenanceDetector()
    for (const item of [...pendingItems.value]) {
      const { assetId } = item
      if (!current() || pause.value) break
      try {
        let report: ProvenanceReport
        if (item.reportId) report = await api<ProvenanceReport>('/image-provenance/' + item.reportId)
        else {
          const scope = accountRequest()
          const response = await fetch(imageUrl(assetId), {
            headers: scope?.headers,
            credentials: 'same-origin',
            signal: AbortSignal.timeout(config.value?.fetchTimeoutMs??20000),
          })
          if (!response.ok) {
            const failure = response.status === 409 ? await response.json().catch(() => null) : null
            scope?.check(failure?.error?.code)
            throw Error('原图已过期或不可访问')
          }
          scope?.check()
          const blob = await response.blob(),
            bytes = await blob.arrayBuffer(),
            hash = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (b) =>
              b.toString(16).padStart(2, '0'),
            ).join(''),
            local = await detector.check(blob,config.value?.localTimeoutMs)
          scope?.check()
          if (!current()) break
          report = await api<ProvenanceReport>('/image-provenance', {
            method: 'POST',
            csrf: auth.csrfToken,
            body: { assetId, sourceSha256: hash, local, requestKey: item.requestKey },
          })
          item.reportId = report.id
          persistPending()
        }
        if (!current()) break
        upsert(report, true)
        for (const provider of item.providers) {
          if (!current()) break
          report = await external(report, provider, consent.value)
        }
        if (current()) {
          pendingItems.value = pendingItems.value.filter((v) => v.requestKey !== item.requestKey)
          persistPending()
        }
      } catch (e) {
        if (current()) error.value = '部分图片未完成：' + issue(e)
      }
      if (current()) done.value++
    }
    if (current())
      notice.value = pendingItems.value.length
        ? pause.value
          ? '已暂停'
          : '部分检测未完成'
        : '本次已生成 ' + latest.value.length + ' 份报告'
  } catch (e) {
    if (current()) error.value = issue(e)
  } finally {
    running.value = false
    consent.value = false
    emit('busy', false)
  }
}
async function externalOne(report: ProvenanceReport, provider: 'openai' | 'google') {
  if (busy.value) return
  externalBusy.value = report.id
  emit('busy', true)
  error.value = ''
  try {
    const fresh = await api<ProvenanceReport>('/image-provenance/' + report.id)
    if (!current() || detail.value !== report.id) return
    upsert(fresh)
    await external(fresh, provider, singleConsent.value)
  } catch (e) {
    if (current()) error.value = issue(e)
  } finally {
    externalBusy.value = ''
    singleConsent.value = false
    emit('busy', false)
  }
}
async function manual(report: ProvenanceReport) {
  if (busy.value) return
  const result = manualChoice.value[report.id]
  if (!result) {
    error.value = '请选择在官方工具中人工复核的结果'
    return
  }
  externalBusy.value = report.id
  emit('busy', true)
  error.value = ''
  try {
    upsert(
      await api<ProvenanceReport>('/image-provenance/' + report.id + '/manual', {
        method: 'POST',
        csrf: auth.csrfToken,
        body: { expectedVersion: report.version, result },
      }),
    )
  } catch (e) {
    if (current()) error.value = issue(e)
  } finally {
    externalBusy.value = ''
    singleConsent.value = false
    emit('busy', false)
  }
}
function exportList(format: 'json' | 'csv') {
  const values = filtered.value,
    quote = (value: unknown) =>
      '"' +
      String(value ?? '')
        .replace(/"/g, '""')
        .replace(/^\s*[=+@-]/, "'$&") +
      '"'
  const data =
    format === 'json'
      ? JSON.stringify(
          {
            schemaVersion: '1.0',
            scope: '当前已加载并筛选的报告；本地结果由浏览器验证，外部结果来自官方接口，人工复核单独标记',
            reports: values,
          },
          null,
          2,
        )
      : '\ufeff' +
        [
          ['文件名', 'SHA256', '本地C2PA', 'OpenAI', 'Google概率', '人工复核', '综合结果'],
          ...values.map((r) => [
            r.filename,
            r.sourceSha256,
            c2paLabels[r.local.status],
            providerLabels[r.openai.status],
            r.google.likelihood ?? providerLabels[r.google.status],
            r.manual.result ?? '未复核',
            classificationLabels[r.overall],
          ]),
        ]
          .map((row) => row.map(quote).join(','))
          .join('\r\n')
  const url = URL.createObjectURL(
      new Blob([data], { type: format === 'json' ? 'application/json' : 'text/csv;charset=utf-8' }),
    ),
    a = document.createElement('a')
  a.href = url
  a.download = '图片来源检测报告.' + format
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
const mayRun = (r: ProvenanceReport, p: 'openai' | 'google') =>
  config.value?.[p].configured && !['completed', 'running', 'unknown'].includes(r[p].status)
</script>
<template>
  <div class="provenance-panel" aria-label="图片来源检测">
    <aside class="detect-settings surface">
      <header class="head">
        <h2>检测设置</h2>
        <span class="count">已选 {{ assetIds.length }} 张</span>
      </header>
      <section class="methods">
        <div class="local-method">
          <div class="line">
            <svg viewBox="0 0 24 24">
              <path d="M12 2 3.8 5.6V12c0 4 3.8 8 8.2 10 4.4-2 8.2-6 8.2-10V5.6Z" />
              <path d="m8.5 11.8 2.4 2.4 4.7-5" /></svg
            ><strong>本地凭证验证</strong><span>默认开启</span>
          </div>
          <p>在浏览器中读取 C2PA 内容凭证，检查签名和图片内容是否匹配。</p>
        </div>
        <h3>外部检测 <small>可选</small></h3>
        <label v-for="p in providerOptions" :key="p.id" class="provider">
          <span
            ><strong>{{ p.name }}</strong
            ><small v-if="config && !config[p.id].configured" class="off">未配置</small
            ><small v-else-if="!config">配置未就绪</small>
            <p>{{ p.help }}</p>
          </span>
          <input
            v-model="enabled[p.id]"
            role="switch"
            type="checkbox"
            :aria-label="p.name"
            :disabled="busy || !config?.[p.id].configured || !!pendingItems.length"
          />
        </label>
        <p v-if="!config?.openai.configured && !config?.google.configured" class="setup">
          外部服务需管理员单独开通
        </p>
        <label v-if="needsConsent" class="permission"
          ><input type="checkbox" v-model="consent" :disabled="busy" /><span
            >我同意将本批原图发送给所选外部服务。Google 使用全球端点。</span
          ></label
        >
      </section>
      <footer>
        <template v-if="running">
          <div class="head">
            <strong>正在检测</strong><span>{{ done }} / {{ total }}</span>
          </div>
          <RollingProgress label="来源检测进度" compact :value="done" :max="total" />
          <button class="action" :disabled="pause" @click="pause = true">
            {{ pause ? '等待当前图片完成…' : '暂停检测' }}
          </button>
        </template>
        <template v-else-if="pendingItems.length">
          <p v-if="resumeProviders.length">继续检测将沿用 {{ resumeProviders.join('、') }}，请重新授权。</p>
          <button
            class="action"
            :disabled="busy || (!!resumeProviders.length && !consent)"
            @click="
              run(
                pendingItems.map((i) => i.assetId),
                false,
                true,
              )
            "
          >
            继续未完成检测（{{ pendingItems.length }}）
          </button>
          <button class="plain" :disabled="busy" @click="clearPending">放弃剩余检测</button>
        </template>
        <template v-else>
          <button class="action" :disabled="busy || !assetIds.length || (needsConsent && !consent)" @click="run()">
            <svg viewBox="0 0 24 24">
              <path
                d="M3 8V5a2 2 0 0 1 2-2h3m8 0h3a2 2 0 0 1 2 2v3m0 8v3a2 2 0 0 1-2 2h-3m-8 0H5a2 2 0 0 1-2-2v-3M2 12h20"
              />
            </svg>
            {{ assetIds.length ? '检测选中图片（' + assetIds.length + '）' : '开始检测' }}
          </button>
          <small>{{
            !assetIds.length
              ? '请先上传或从素材库选择图片'
              : needsConsent
                ? '仅在授权后发送原图'
                : '仅本机验证，不向外部检测服务传图'
          }}</small>
        </template>
        <p v-if="error" class="alert" role="alert">{{ error }}</p>
        <p v-if="notice" role="status">{{ notice }}</p>
      </footer>
      <div v-if="latest.length && !running" class="reading counts">
        <h3>本次结论分布 <small>点击筛选</small></h3>
        <button
          v-for="item in breakdown"
          :key="item.key"
          :aria-pressed="scope === 'latest' && statusFilter === item.key"
          @click="filterLatest(item.key)"
        >
          <span class="verdict" :class="item.key">{{ item.name }}</span
          ><b>{{ item.count }} 张</b>
        </button>
        <p>未发现信号仍无法排除 AI 生成或编辑。</p>
      </div>
      <div v-else class="reading">
        <h3>如何看待检测结果？</h3>
        <p>未发现 AI 信号也可能是图片没有携带来源信息。凭证验证失败时，建议换用未经编辑的原图复核。</p>
      </div>
    </aside>

    <section class="report-list surface" aria-label="检测报告">
      <header class="head">
        <h2>检测报告</h2>
        <div class="export">
          <button :disabled="busy" title="刷新已保存报告" aria-label="刷新已保存报告" @click="refresh()">
            <svg viewBox="0 0 24 24"><path d="M20 11a8.5 8.5 0 1 0-2 7M20 4v7h-7" /></svg>
          </button>
          <button :disabled="!filtered.length || running" @click="exportList('csv')">导出 CSV</button>
          <button :disabled="!filtered.length || running" @click="exportList('json')">导出 JSON</button>
        </div>
      </header>
      <div class="report-nav">
        <button
          v-for="tab in ['latest', 'all'] as const"
          :key="tab"
          :aria-pressed="scope === tab"
          @click="selectScope(tab)"
        >
          {{ tab === 'latest' ? '本次检测' : '全部报告' }}
          <span>{{ tab === 'latest' ? latest.length : reports.length + (nextOffset !== null ? '+' : '') }}</span>
        </button>
        <small v-if="scope === 'all' && nextOffset !== null">仅筛选和导出已加载的报告</small>
      </div>
      <div class="filter-line" v-if="scopeRows.length">
        <label class="search"
          ><StudioIcon name="search" /><input
            type="search"
            aria-label="搜索文件名"
            placeholder="搜索文件名"
            v-model="query"
        /></label>
        <select aria-label="结论筛选" v-model="statusFilter">
          <option value="all">全部结论</option>
          <option v-for="(label, k) in labels" :key="k" :value="k">{{ label }}</option>
        </select>
        <select aria-label="检测来源" v-model="sourceFilter">
          <option value="all">全部来源</option>
          <option value="local">本地 C2PA</option>
          <option value="openai">OpenAI 已完成</option>
          <option value="google">Google 已完成</option>
          <option value="manual">已人工复核</option>
        </select>
      </div>
      <div v-if="!filtered.length" class="empty">
        <svg viewBox="0 0 24 24">
          <path d="M18 9V5l-3-3H5a1 1 0 0 0-1 1v17a1 1 0 0 0 1 1h5M8 7h6M8 11h2" />
          <circle cx="15.5" cy="15.5" r="4.5" />
          <path d="m19 19 3 3" />
        </svg>
        <strong>{{
          loading
            ? '正在读取报告…'
            : running
              ? '正在分析图片…'
              : hasFilter
                ? '没有符合条件的报告'
                : scope === 'latest'
                  ? '本次还没有检测结果'
                  : '暂无检测报告'
        }}</strong>
        <button class="plain" v-if="hasFilter" @click="clearFilters">清空筛选</button>
        <p v-else-if="!loading && !running">选择图片并开始检测，逐张查看来源和验证结果。</p>
      </div>
      <template v-else>
        <div class="report-row columns">
          <span>图片 / 检测时间</span><span>综合结论</span><span>本地凭证</span><span>详情</span>
        </div>
        <button v-for="r in filtered" class="report-row" :key="r.id" @click="openReport(r)">
          <span class="file">
            <span class="file-thumb" v-if="!failedImages.has(r.assetId)">
              <DisplayPreview loading="lazy" :src="previewUrl(imageUrl(r.assetId))" alt="" @error="failedImages.add(r.assetId)" />
              <WashBadge :asset-id="r.assetId" compact />
            </span>
            <StudioIcon v-else name="image" />
            <span
              ><strong :title="r.filename">{{ r.filename }}</strong
              ><small>{{ timeLabel(r.createdAt) }}</small></span
            >
          </span>
          <span class="verdict" :class="r.overall" :title="classificationLabels[r.overall]">{{
            labels[r.overall]
          }}</span>
          <span class="local-status"
            >{{ c2paLabels[r.local.status] }}<small v-if="r.manual.result">已人工复核</small></span
          >
          <StudioIcon name="chevron" />
        </button>
        <div class="head list-end">
          <small>显示 {{ filtered.length }} 份报告</small
          ><button v-if="hasFilter" class="plain" @click="clearFilters">清空筛选</button>
        </div>
      </template>
      <button
        class="load-more"
        v-if="scope === 'all' && nextOffset !== null && reports.length < 500"
        :disabled="busy"
        @click="refresh(true)"
      >
        {{ loading ? '正在加载…' : '加载更多报告' }}
      </button>
    </section>

    <dialog ref="detailDialog" class="report-dialog" aria-label="检测详情" @close="closeReport">
      <template v-for="r in selectedReport ? [selectedReport] : []" :key="r.id">
        <header class="head">
          <h2>检测详情</h2>
          <div class="export">
            <button aria-label="上一份报告" :disabled="busy || detailIndex <= 0" @click="move(-1)">上一张</button>
            <button
              aria-label="下一份报告"
              :disabled="busy || detailIndex < 0 || detailIndex + 1 >= filtered.length"
              @click="move(1)"
            >
              下一张
            </button>
            <button aria-label="关闭详情" @click="detailDialog?.close()"><StudioIcon name="close" /></button>
          </div>
        </header>
        <div class="detail-body">
          <div class="picture">
            <img
              v-if="!failedImages.has(r.assetId)"
              :src="imageUrl(r.assetId)"
              :alt="r.filename"
              @error="failedImages.add(r.assetId)"
            />
            <span v-else>原图已过期或暂不可用</span>
            <WashBadge v-if="!failedImages.has(r.assetId)" :asset-id="r.assetId" />
          </div>
          <div class="info">
            <strong>{{ r.filename }}</strong
            ><small>{{ new Date(r.createdAt).toLocaleString('zh-CN') }}</small>
            <div class="summary">
              <span class="verdict" :class="r.overall">{{ classificationLabels[r.overall] }}</span>
              <p>{{ explanation[r.overall] }}</p>
            </div>
            <dl>
              <dt>本地 C2PA</dt>
              <dd>{{ c2paLabels[r.local.status] }}</dd>
              <dt>签名 / 内容绑定</dt>
              <dd>{{ signatureLabels[r.local.signature] }} / {{ signatureLabels[r.local.contentBinding] }}</dd>
              <dt>签名者</dt>
              <dd>{{ r.local.signerOrganization || r.local.signerCommonName || '未提供' }}</dd>
              <dt>生成器</dt>
              <dd>{{ r.local.claimGenerator || '未提供' }}</dd>
              <dt>OpenAI</dt>
              <dd>
                {{ providerLabels[r.openai.status]
                }}<span v-for="signal in r.openai.signals ?? []" :key="signal.type">
                  · {{ signal.type }} {{ signal.outcome === 'detected' ? '发现信号' : '未发现支持信号' }}</span
                >
                {{ r.openai.errorCode }}
              </dd>
              <dt>Google Verify AI</dt>
              <dd>{{ providerLabels[r.google.status] }} {{ r.google.likelihood }} {{ r.google.errorCode }}</dd>
              <dt>SynthID 复核</dt>
              <dd>{{ r.manual.result ? '人工记录 · ' + manualLabels[r.manual.result] : '未复核' }}</dd>
            </dl>
          </div>
        </div>
        <details class="fold">
          <summary>凭证详情与文件摘要</summary>
          <dl>
            <dt>原图 SHA-256</dt>
            <dd>
              <code>{{ r.sourceSha256 }}</code>
            </dd>
            <dt>本地引擎</dt>
            <dd>{{ r.local.engine }} · 浏览器验证，服务端核对摘要，未查询远程凭证及在线吊销状态。</dd>
            <dt>签名者</dt>
            <dd>{{ r.local.signerOrganization || '未提供' }} / {{ r.local.signerCommonName || '未提供' }}</dd>
            <dt>签名时间</dt>
            <dd>{{ r.local.signedAt || '未提供' }}</dd>
            <dt>来源类型</dt>
            <dd>{{ r.local.creationTypes.join('、') || '未提供' }}</dd>
            <dt>动作</dt>
            <dd>{{ r.local.actions.join('、') || '未提供' }}</dd>
            <dt>凭证 / 素材数</dt>
            <dd>{{ r.local.activeManifest || '无' }} / {{ r.local.ingredients }}</dd>
            <dt>错误码</dt>
            <dd>{{ r.local.errorCodes.join('、') || '无' }}</dd>
            <dt>提示</dt>
            <dd>{{ r.local.warnings.join('、') || '无' }}</dd>
          </dl>
          <pre v-if="r.google.c2pa?.length">Google C2PA {{ JSON.stringify(r.google.c2pa, null, 2) }}</pre>
        </details>
        <details class="fold">
          <summary>单张外部检测与人工复核</summary>
          <label class="permission" v-if="mayRun(r, 'openai') || mayRun(r, 'google')"
            ><input
              type="checkbox"
              v-model="singleConsent"
              :disabled="busy"
            />同意将这张原图发送给下方所选的外部服务。Google 使用全球端点。</label
          >
          <div class="export">
            <button
              v-for="p in providerOptions"
              :key="p.id"
              :disabled="busy || !mayRun(r, p.id) || !singleConsent"
              @click="externalOne(r, p.id)"
            >
              {{ p.name }} · {{ config?.[p.id].configured ? '检测此图' : '未配置' }}
            </button>
          </div>
          <p>在官方页面自行上传图片查看结果，人工记录与自动检测分开保存。</p>
          <div class="export">
            <a href="https://synthid.com/" target="_blank" rel="noopener noreferrer">SynthID Detector ↗</a
            ><a href="https://openai.com/verify/" target="_blank" rel="noopener noreferrer">OpenAI Verify ↗</a>
          </div>
          <div class="export">
            <select aria-label="官方人工复核结果" v-model="manualChoice[r.id]" :disabled="busy">
              <option :value="undefined">选择 SynthID 人工复核结果</option>
              <option v-for="(label, k) in manualLabels" :key="k" :value="k">{{ label }}</option>
            </select>
            <button :disabled="busy || !manualChoice[r.id]" @click="manual(r)">保存人工复核</button>
          </div>
        </details>
        <p v-if="error" class="alert" role="alert">{{ error }}</p>
        <footer class="head">
          <button
            :disabled="busy || !!pendingItems.length || failedImages.has(r.assetId)"
            @click="restartLocal(r)"
          >
            重新本地检测
          </button>
          <a class="action" :href="'/api/v1/image-provenance/' + r.id + '/download'">下载 JSON 报告</a>
        </footer>
      </template>
    </dialog>
  </div>
</template>
<style scoped src="./image-provenance.css"></style>
