import { onBeforeUnmount, ref } from 'vue';
import { api, ApiError } from './auth';
import { useAuthStore } from '../stores/auth';
export interface Page<T> {
    items: T[];
    nextOffset: number | null;
}
export interface AdminUser {
 passwordErrors?:number; unlockAt?:number;
    uid?: number | null;
    blockedModules: import('../../../shared/module-access').MemberModule[];
    permissionsVersion: number;
    mfaEnabled: number;
    templateMaintainer: number;
    templateVersion: number;
    id: string;
    email: string;
    role: string;
    status: string;
    membershipTier: import('../../../shared/membership').MembershipTier;
    membershipExpiresAt:number|null;
    cardPremiumUntil?:number|null;
    authVersion: number;
    lastLoginAt: number | null;
    createdAt: number;
    sessionCount: number;
}
export interface AdminTask {
    noteKind?: 'images'|'full-note'|'topics';
    userEmail:string|null;
    id: string;
    userId: string;
    source: string;
    kind: string;
    status: string;
    modelId: string | null;
    createdAt: number;
    updatedAt: number;
    completedAt: number | null;
    errorCode: string | null;
    durationMs: number | null;
    totalTokens: number | null;
}
export interface UsageDay {
    date: string;
    registrations: number;
    activeUsers: number;
    images: number;
    videos: number;
    copywriting: number;
    tasks: number;
    succeeded: number;
    failed: number;
    averageDurationMs: number | null;
}
export interface Usage {
    days: UsageDay[];
    failures: {
        code: string;
        count: number;
    }[];
    models: {
        modelId: string;
        calls: number;
        totalTokens: number | null;
    }[];
    timeZone?: string;
    activeUsersSource?: string;
}
export interface Overview {
    users: {
        total: number;
        active: number;
        disabled: number;
    };
    tasks: {
        total: number;
        succeeded: number;
        failed: number;
        active: number;
    };
    storage: {
        files: number;
        bytes: number;
        expiredFiles: number;
        expiredBytes: number;
    };
    errors: number;
}
export function query(values: Record<string, string | number | undefined>) { const params = new URLSearchParams(); for (const [key, value] of Object.entries(values))
    if (value !== undefined && value !== '')
        params.set(key, String(value)); return '?' + params.toString(); }
export function useAdmin() {
    const auth = useAuthStore(), loading = ref(false), busy = ref(false), error = ref(''), message = ref(''), controller = new AbortController();
    onBeforeUnmount(() => controller.abort());
    function report(e: unknown) { if (e instanceof Error && e.name === 'AbortError')
        return; error.value = e instanceof ApiError && e.status === 409 ? '数据版本已变化。你的输入已保留，请读取最新版本后核对并再次保存。' : e instanceof Error ? e.message : '操作未完成，请重试'; }
    async function read<T>(path: string) { return api<T>(path, { signal: controller.signal }); }
    async function load(fn: () => Promise<void>) { if (loading.value)
        return; loading.value = true; error.value = ''; try {
        await fn();
    }
    catch (e) {
        report(e);
    }
    finally {
        loading.value = false;
    } }
    async function action(fn: () => Promise<void>, success: string) { if (busy.value)
        return; busy.value = true; error.value = ''; message.value = ''; try {
        await fn();
        if (success)
            message.value = success;
    }
    catch (e) {
        report(e);
    }
    finally {
        busy.value = false;
    } }
    async function mutate<T>(path: string, body: unknown, method = 'POST', confirmed = false) { return api<T>(path, { method, body, confirmed, csrf: auth.csrfToken, signal: controller.signal }); }
    return { loading, busy, error, message, read, load, action, mutate };
}
export function date(value: number | string | null | undefined) { return value ? new Date(value).toLocaleString('zh-CN') : '—'; }
export function bytes(value: number) { if (!value)
    return '0 B'; const unit = Math.min(Math.floor(Math.log(value) / Math.log(1024)), 4); return (value / 1024 ** unit).toFixed(unit ? 1 : 0) + ' ' + ['B', 'KB', 'MB', 'GB', 'TB'][unit]; }
export const statusLabel: Record<string, string> = { active: '正常', disabled: '已禁用', locked: '已锁定', queued: '排队中', running: '处理中', processing: '处理中', submitted: '已提交', submitting: '提交中', polling: '查询中', saving: '保存中', succeeded: '成功', failed: '失败', cancelled: '已取消', unknown: '状态未知', unknown_provider_state: '上游状态未知', superseded: '已被替代', pending: '待处理', completed: '已完成', dry_run: '预演' };
export const taskKindLabel: Record<string, string> = { provider: '模型调用', text: '文本', image: '图片', copywriting: '文案', video: '视频', media: '媒体封装', motion: '动态照片' };
