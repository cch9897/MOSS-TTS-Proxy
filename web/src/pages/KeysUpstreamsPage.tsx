import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ClientKeyRecord,
  CreateClientKeyResponse,
  CreateUpstreamInput,
  UpstreamRecord,
  UpstreamTestResult,
  UpdateUpstreamInput,
} from '@shared/types';
import { ALL_MOSS_MODELS } from '@shared/moss-catalog';
import { api } from '@web/lib/api';
import {
  formatCompact,
  formatDateTime,
  formatLatency,
  formatNumber,
  formatRelativeTime,
} from '@web/lib/format';

type NoticeType = 'success' | 'error' | 'info';
type NotifyFn = (type: NoticeType, msg: string) => void;

interface KeysUpstreamsPageProps {
  onNotify?: NotifyFn;
}

const INPUT_CLASS =
  'w-full rounded-xl border border-slate-700/80 bg-slate-950/70 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 disabled:cursor-not-allowed disabled:opacity-50';

const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50';

const BTN_SECONDARY =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800/60 px-4 py-2.5 text-sm font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50';

const BTN_ICON =
  'inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700/80 bg-slate-900/70 text-slate-400 transition hover:border-slate-600 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-40';

const MODEL_GROUPS: Array<{ key: 'tts' | 'ttsd' | 'voice_design'; label: string }> = [
  { key: 'tts', label: '单人语音合成 (TTS)' },
  { key: 'ttsd', label: '多人对话合成 (TTSD)' },
  { key: 'voice_design', label: '音色设计 (Voice Design)' },
];

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return '请求失败，请稍后重试';
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to the legacy fallback below.
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

const STATUS_META: Record<
  UpstreamRecord['lastStatus'],
  { label: string; title: string; badge: string; dot: string }
> = {
  healthy: {
    label: 'healthy',
    title: '健康：最近一次检测成功',
    badge: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
    dot: 'bg-emerald-400',
  },
  degraded: {
    label: 'degraded',
    title: '降级：部分请求失败或响应较慢',
    badge: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
    dot: 'bg-amber-400',
  },
  error: {
    label: 'error',
    title: '异常：最近一次请求或检测失败',
    badge: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
    dot: 'bg-rose-400',
  },
  unknown: {
    label: 'unknown',
    title: '未知：尚未完成连通性检测',
    badge: 'border-slate-600/60 bg-slate-800/70 text-slate-300',
    dot: 'bg-slate-400',
  },
};

function UpstreamStatusBadge({ status }: { status: UpstreamRecord['lastStatus'] }) {
  const meta = STATUS_META[status] ?? STATUS_META.unknown;
  return (
    <span
      title={meta.title}
      className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${meta.badge}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${meta.dot}`} />
      {meta.label}
    </span>
  );
}

function ToggleSwitch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40 disabled:cursor-not-allowed disabled:opacity-50 ${
        checked
          ? 'border-sky-400/60 bg-sky-500'
          : 'border-slate-700 bg-slate-800'
      }`}
    >
      <span
        className={`inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-[21px]' : 'translate-x-[3px]'
        }`}
      />
    </button>
  );
}

function Modal({
  title,
  subtitle,
  onClose,
  children,
  footer,
  maxWidth = 'max-w-lg',
  closeOnBackdrop = true,
  closeOnEscape = true,
}: {
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  maxWidth?: string;
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
}) {
  useEffect(() => {
    if (!closeOnEscape) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [closeOnEscape, onClose]);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/80 p-4 backdrop-blur-sm sm:items-center"
      onMouseDown={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`relative my-auto w-full ${maxWidth} overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl shadow-black/50`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 className="text-base font-semibold text-slate-100">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs leading-relaxed text-slate-400">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="px-5 py-5 sm:px-6">{children}</div>
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-800 bg-slate-900/60 px-5 py-4 sm:px-6">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

function ConfirmDialog({
  title,
  message,
  confirmLabel,
  busy,
  onConfirm,
  onClose,
}: {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      maxWidth="max-w-md"
      closeOnBackdrop={!busy}
      closeOnEscape={!busy}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={busy} className={BTN_SECONDARY}>
            取消
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-rose-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/10 text-rose-300 ring-1 ring-inset ring-rose-500/20">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <div className="text-sm leading-relaxed text-slate-300">{message}</div>
      </div>
    </Modal>
  );
}

function FieldLabel({
  htmlFor,
  children,
  hint,
}: {
  htmlFor?: string;
  children: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
      <label htmlFor={htmlFor} className="text-xs font-medium text-slate-300">
        {children}
      </label>
      {hint && <span className="text-[11px] text-slate-500">{hint}</span>}
    </div>
  );
}

function UpstreamFormModal({
  mode,
  upstream,
  onClose,
  onSaved,
  onNotify,
}: {
  mode: 'create' | 'edit';
  upstream?: UpstreamRecord;
  onClose: () => void;
  onSaved: (record: UpstreamRecord, mode: 'create' | 'edit') => void;
  onNotify: NotifyFn;
}) {
  const isEdit = mode === 'edit';
  const [name, setName] = useState(upstream?.name ?? '');
  const [baseUrl, setBaseUrl] = useState(upstream?.baseUrl ?? 'https://api.moss.cn');
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [priority, setPriority] = useState(String(upstream?.priority ?? 10));
  const [weight, setWeight] = useState(String(upstream?.weight ?? 1));
  const [timeoutMs, setTimeoutMs] = useState(String(upstream?.timeoutMs ?? 180000));
  const [notes, setNotes] = useState(upstream?.notes ?? '');
  const [enabled, setEnabled] = useState(upstream?.enabled ?? true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    const trimmedBase = baseUrl.trim().replace(/\/+$/, '');
    if (!trimmedName) {
      setError('请输入上游名称');
      return;
    }
    if (!/^https?:\/\//i.test(trimmedBase)) {
      setError('Base URL 必须以 http:// 或 https:// 开头');
      return;
    }
    if (!isEdit && !apiKey.trim()) {
      setError('请输入 MOSS API Key');
      return;
    }

    const priorityNum = Number(priority);
    if (!Number.isFinite(priorityNum) || !Number.isInteger(priorityNum) || priorityNum < 0) {
      setError('优先级必须是非负整数');
      return;
    }
    const weightNum = Number(weight);
    if (!Number.isFinite(weightNum) || !Number.isInteger(weightNum) || weightNum < 1) {
      setError('权重必须是大于等于 1 的整数');
      return;
    }
    const timeoutNum = Number(timeoutMs);
    if (!Number.isFinite(timeoutNum) || !Number.isInteger(timeoutNum) || timeoutNum < 1000) {
      setError('超时时间必须是大于等于 1000 的整数（毫秒）');
      return;
    }

    setSaving(true);
    try {
      if (isEdit && upstream) {
        const payload: UpdateUpstreamInput = {
          name: trimmedName,
          baseUrl: trimmedBase,
          enabled,
          priority: priorityNum,
          weight: weightNum,
          timeoutMs: timeoutNum,
          notes: notes.trim(),
        };
        if (apiKey.trim()) payload.apiKey = apiKey.trim();
        const updated = await api.updateUpstream(upstream.id, payload);
        onSaved(updated, 'edit');
      } else {
        const payload: CreateUpstreamInput = {
          name: trimmedName,
          baseUrl: trimmedBase,
          apiKey: apiKey.trim(),
          enabled,
          priority: priorityNum,
          weight: weightNum,
          timeoutMs: timeoutNum,
          notes: notes.trim(),
        };
        const created = await api.createUpstream(payload);
        onSaved(created, 'create');
      }
    } catch (err) {
      const message = getErrorMessage(err);
      setError(message);
      onNotify('error', message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={isEdit ? '编辑上游密钥' : '添加上游密钥'}
      subtitle={
        isEdit
          ? '更新上游 MOSS API 配置；API Key 留空则保持原有密钥不变。'
          : '添加一个上游 MOSS API 密钥，代理会按优先级与权重自动调度。'
      }
      onClose={() => {
        if (!saving) onClose();
      }}
      closeOnBackdrop={!saving}
      closeOnEscape={!saving}
      maxWidth="max-w-2xl"
      footer={
        <>
          <button type="button" onClick={onClose} disabled={saving} className={BTN_SECONDARY}>
            取消
          </button>
          <button type="submit" form="upstream-form" disabled={saving} className={BTN_PRIMARY}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {isEdit ? '保存修改' : '添加上游'}
          </button>
        </>
      }
    >
      <form id="upstream-form" onSubmit={handleSubmit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <FieldLabel htmlFor="upstream-name">名称</FieldLabel>
            <input
              id="upstream-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              className={INPUT_CLASS}
              placeholder="例如：MOSS 官方主账号"
              autoFocus
            />
          </div>

          <div className="sm:col-span-2">
            <FieldLabel htmlFor="upstream-base-url" hint="默认 https://api.moss.cn">
              Base URL
            </FieldLabel>
            <input
              id="upstream-base-url"
              value={baseUrl}
              onChange={(event) => setBaseUrl(event.target.value)}
              className={INPUT_CLASS}
              placeholder="https://api.moss.cn"
              spellCheck={false}
            />
          </div>

          <div className="sm:col-span-2">
            <FieldLabel
              htmlFor="upstream-api-key"
              hint={isEdit && upstream ? `当前：${upstream.apiKeyMasked}` : '以 sk- 开头的 MOSS API Key'}
            >
              API Key
            </FieldLabel>
            <div className="relative">
              <input
                id="upstream-api-key"
                type={showKey ? 'text' : 'password'}
                value={apiKey}
                onChange={(event) => setApiKey(event.target.value)}
                className={`${INPUT_CLASS} pr-11 font-mono`}
                placeholder={isEdit ? '留空则不修改现有密钥' : '输入 MOSS API Key'}
                autoComplete="new-password"
                spellCheck={false}
              />
              <button
                type="button"
                onClick={() => setShowKey((prev) => !prev)}
                aria-label={showKey ? '隐藏 API Key' : '显示 API Key'}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
              >
                {showKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div>
            <FieldLabel htmlFor="upstream-priority" hint="数字越小优先级越高">
              优先级 (priority)
            </FieldLabel>
            <input
              id="upstream-priority"
              type="number"
              min={0}
              step={1}
              value={priority}
              onChange={(event) => setPriority(event.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <FieldLabel htmlFor="upstream-weight" hint="同优先级按权重轮询">
              权重 (weight)
            </FieldLabel>
            <input
              id="upstream-weight"
              type="number"
              min={1}
              step={1}
              value={weight}
              onChange={(event) => setWeight(event.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <FieldLabel htmlFor="upstream-timeout" hint="毫秒">
              超时时间 (timeoutMs)
            </FieldLabel>
            <input
              id="upstream-timeout"
              type="number"
              min={1000}
              step={1000}
              value={timeoutMs}
              onChange={(event) => setTimeoutMs(event.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="flex items-end">
            <div className="flex w-full items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/50 px-3.5 py-2.5">
              <div>
                <p className="text-sm font-medium text-slate-200">启用此上游</p>
                <p className="text-[11px] text-slate-500">关闭后不再参与调度</p>
              </div>
              <ToggleSwitch
                checked={enabled}
                onChange={setEnabled}
                label="启用此上游"
              />
            </div>
          </div>

          <div className="sm:col-span-2">
            <FieldLabel htmlFor="upstream-notes">备注</FieldLabel>
            <textarea
              id="upstream-notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              rows={3}
              className={`${INPUT_CLASS} resize-y`}
              placeholder="可选：账号归属、计费方式或其他说明"
            />
          </div>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </form>
    </Modal>
  );
}

function ClientKeyFormModal({
  mode,
  keyRecord,
  onClose,
  onCreated,
  onSaved,
  onNotify,
}: {
  mode: 'create' | 'edit';
  keyRecord?: ClientKeyRecord;
  onClose: () => void;
  onCreated: (response: CreateClientKeyResponse) => void;
  onSaved: (record: ClientKeyRecord) => void;
  onNotify: NotifyFn;
}) {
  const isEdit = mode === 'edit';
  const [name, setName] = useState(keyRecord?.name ?? '');
  const [enabled, setEnabled] = useState(keyRecord?.enabled ?? true);
  const [rpmLimit, setRpmLimit] = useState(String(keyRecord?.rpmLimit ?? 0));
  const [dailyRequestLimit, setDailyRequestLimit] = useState(String(keyRecord?.dailyRequestLimit ?? 0));
  const [dailyCharLimit, setDailyCharLimit] = useState(String(keyRecord?.dailyCharLimit ?? 0));
  const [allowedModels, setAllowedModels] = useState<string[]>(keyRecord?.allowedModels ?? []);
  const [notes, setNotes] = useState(keyRecord?.notes ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const toggleModel = (modelId: string) => {
    setAllowedModels((prev) =>
      prev.includes(modelId) ? prev.filter((id) => id !== modelId) : [...prev, modelId]
    );
  };

  const parseLimit = (raw: string, label: string): number | null => {
    const trimmed = raw.trim();
    if (trimmed === '') return 0;
    const value = Number(trimmed);
    if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
      setError(`${label} 必须是非负整数（0 = 不限）`);
      return null;
    }
    return value;
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('请输入密钥名称');
      return;
    }

    const rpm = parseLimit(rpmLimit, 'RPM 限流');
    if (rpm === null) return;
    const dailyReq = parseLimit(dailyRequestLimit, '每日请求上限');
    if (dailyReq === null) return;
    const dailyChars = parseLimit(dailyCharLimit, '每日字符上限');
    if (dailyChars === null) return;

    setSaving(true);
    try {
      if (isEdit && keyRecord) {
        const updated = await api.updateKey(keyRecord.id, {
          name: trimmedName,
          enabled,
          rpmLimit: rpm,
          dailyRequestLimit: dailyReq,
          dailyCharLimit: dailyChars,
          allowedModels,
          notes: notes.trim(),
        });
        onSaved(updated);
      } else {
        const created = await api.createKey({
          name: trimmedName,
          rpmLimit: rpm,
          dailyRequestLimit: dailyReq,
          dailyCharLimit: dailyChars,
          allowedModels,
          notes: notes.trim(),
        });
        onCreated(created);
      }
    } catch (err) {
      const message = getErrorMessage(err);
      setError(message);
      onNotify('error', message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      title={isEdit ? '编辑内网分发密钥' : '创建内网密钥'}
      subtitle={
        isEdit
          ? '修改密钥名称、配额、允许模型与备注；密钥字符串本身不会改变。'
          : '创建后完整密钥仅展示一次，请立即复制并妥善保存。'
      }
      onClose={() => {
        if (!saving) onClose();
      }}
      closeOnBackdrop={!saving}
      closeOnEscape={!saving}
      maxWidth="max-w-2xl"
      footer={
        <>
          <button type="button" onClick={onClose} disabled={saving} className={BTN_SECONDARY}>
            取消
          </button>
          <button type="submit" form="client-key-form" disabled={saving} className={BTN_PRIMARY}>
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {isEdit ? '保存修改' : '创建密钥'}
          </button>
        </>
      }
    >
      <form id="client-key-form" onSubmit={handleSubmit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <FieldLabel htmlFor="client-key-name">名称</FieldLabel>
            <input
              id="client-key-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              className={INPUT_CLASS}
              placeholder="例如：客服机器人 / 内部知识库"
              autoFocus
            />
          </div>

          <div>
            <FieldLabel htmlFor="client-key-rpm" hint="0 = 不限">
              RPM 限流（每分钟请求数）
            </FieldLabel>
            <input
              id="client-key-rpm"
              type="number"
              min={0}
              step={1}
              value={rpmLimit}
              onChange={(event) => setRpmLimit(event.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <FieldLabel htmlFor="client-key-daily-req" hint="0 = 不限">
              每日请求上限
            </FieldLabel>
            <input
              id="client-key-daily-req"
              type="number"
              min={0}
              step={1}
              value={dailyRequestLimit}
              onChange={(event) => setDailyRequestLimit(event.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div>
            <FieldLabel htmlFor="client-key-daily-char" hint="0 = 不限">
              每日字符上限
            </FieldLabel>
            <input
              id="client-key-daily-char"
              type="number"
              min={0}
              step={1000}
              value={dailyCharLimit}
              onChange={(event) => setDailyCharLimit(event.target.value)}
              className={INPUT_CLASS}
            />
          </div>

          <div className="flex items-end">
            <div className="flex w-full items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/50 px-3.5 py-2.5">
              <div>
                <p className="text-sm font-medium text-slate-200">启用此密钥</p>
                <p className="text-[11px] text-slate-500">关闭后立即拒绝访问</p>
              </div>
              <ToggleSwitch checked={enabled} onChange={setEnabled} label="启用此密钥" />
            </div>
          </div>

          <div className="sm:col-span-2">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-medium text-slate-300">允许使用的模型</p>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {allowedModels.length === 0
                    ? '未勾选任何模型 = 允许全部模型'
                    : `已选择 ${allowedModels.length} 个模型`}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAllowedModels(ALL_MOSS_MODELS.map((model) => model.id))}
                  className="rounded-lg border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-slate-600 hover:text-slate-100"
                >
                  全选
                </button>
                <button
                  type="button"
                  onClick={() => setAllowedModels([])}
                  className="rounded-lg border border-slate-700 bg-slate-800/60 px-2.5 py-1 text-[11px] text-slate-300 transition hover:border-slate-600 hover:text-slate-100"
                >
                  清空（允许全部）
                </button>
              </div>
            </div>

            <div className="max-h-72 space-y-3 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/40 p-3">
              {MODEL_GROUPS.map((group) => {
                const models = ALL_MOSS_MODELS.filter((model) => model.category === group.key);
                return (
                  <div key={group.key}>
                    <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      {group.label}
                    </p>
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      {models.map((model) => {
                        const checked = allowedModels.includes(model.id);
                        return (
                          <label
                            key={model.id}
                            className={`flex cursor-pointer items-start gap-2 rounded-lg border px-2.5 py-2 text-xs transition ${
                              checked
                                ? 'border-sky-500/50 bg-sky-500/10 text-slate-100'
                                : 'border-slate-800 bg-slate-900/40 text-slate-300 hover:border-slate-700'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleModel(model.id)}
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-sky-500"
                            />
                            <span className="min-w-0">
                              <span className="block font-medium leading-snug">{model.label}</span>
                              <code className="mt-0.5 block truncate font-mono text-[10px] text-slate-500">
                                {model.id}
                              </code>
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="sm:col-span-2">
            <FieldLabel htmlFor="client-key-notes">备注</FieldLabel>
            <textarea
              id="client-key-notes"
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              rows={3}
              className={`${INPUT_CLASS} resize-y`}
              placeholder="可选：使用方、归属项目或到期提醒"
            />
          </div>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
      </form>
    </Modal>
  );
}

function RawKeyModal({
  rawKey,
  recordName,
  onClose,
  onNotify,
}: {
  rawKey: string;
  recordName: string;
  onClose: () => void;
  onNotify: NotifyFn;
}) {
  const [copiedTarget, setCopiedTarget] = useState<'key' | 'snippet' | null>(null);
  const origin =
    typeof window !== 'undefined' && window.location.origin
      ? window.location.origin
      : 'http://127.0.0.1:8787';

  useEffect(() => {
    if (!copiedTarget) return;
    const timer = window.setTimeout(() => setCopiedTarget(null), 2000);
    return () => window.clearTimeout(timer);
  }, [copiedTarget]);

  const curlSnippet = `curl -X POST "${origin}/v1/audio/speech" \\
  -H "Authorization: Bearer ${rawKey}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "moss-tts-2.0-flash-preview",
    "input": "你好，这是一条来自内网 MOSS-TTS 代理的测试语音。",
    "voice_id": "94aa4989-c7e9-5007-ae42-ab401823e6c9",
    "response_format": "mp3"
  }' \\
  --output test.mp3`;

  const handleCopy = async (text: string, target: 'key' | 'snippet') => {
    const ok = await copyToClipboard(text);
    if (ok) {
      setCopiedTarget(target);
      onNotify('success', target === 'key' ? '完整密钥已复制' : '测试 cURL 已复制');
    } else {
      onNotify('error', '复制失败，请手动选择文本复制');
    }
  };

  return (
    <Modal
      title="内网密钥已创建"
      subtitle={`密钥名称：${recordName}`}
      onClose={onClose}
      maxWidth="max-w-2xl"
      closeOnBackdrop={false}
      closeOnEscape={false}
      footer={
        <button type="button" onClick={onClose} className={BTN_PRIMARY}>
          <Check className="h-4 w-4" />
          我已保存，关闭
        </button>
      }
    >
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-amber-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
          <div>
            <p className="text-sm font-semibold text-amber-100">此密钥仅展示一次，请妥善保存</p>
            <p className="mt-1 text-xs leading-relaxed text-amber-200/80">
              关闭此窗口后无法再次查看完整密钥，请立即复制并保存到安全的位置。
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-slate-700 bg-slate-950/80 p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-400">完整密钥</span>
            <button
              type="button"
              onClick={() => void handleCopy(rawKey, 'key')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
            >
              {copiedTarget === 'key' ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  已复制
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  复制密钥
                </>
              )}
            </button>
          </div>
          <code className="mt-2.5 block break-all rounded-lg bg-slate-900/80 px-3 py-2.5 font-mono text-sm leading-relaxed text-sky-300 selection:bg-sky-500/30">
            {rawKey}
          </code>
        </div>

        <div className="rounded-xl border border-slate-800 bg-slate-950/60">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-3.5 py-2.5">
            <div>
              <p className="text-xs font-medium text-slate-300">快速测试 cURL</p>
              <p className="mt-0.5 text-[11px] text-slate-500">
                已使用当前页面地址与新建密钥；示例中的 voice_id 可替换为你的音色
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleCopy(curlSnippet, 'snippet')}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
            >
              {copiedTarget === 'snippet' ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                  已复制
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  复制 cURL
                </>
              )}
            </button>
          </div>
          <pre className="overflow-x-auto p-3.5 font-mono text-xs leading-relaxed text-slate-300">
            <code>{curlSnippet}</code>
          </pre>
        </div>
      </div>
    </Modal>
  );
}

export function KeysUpstreamsPage({ onNotify }: KeysUpstreamsPageProps) {
  const notify = useCallback<NotifyFn>(
    (type, msg) => {
      onNotify?.(type, msg);
    },
    [onNotify]
  );

  const [activeTab, setActiveTab] = useState<'upstreams' | 'keys'>('upstreams');

  const [upstreams, setUpstreams] = useState<UpstreamRecord[]>([]);
  const [loadingUpstreams, setLoadingUpstreams] = useState(true);
  const [upstreamsError, setUpstreamsError] = useState<string | null>(null);

  const [keys, setKeys] = useState<ClientKeyRecord[]>([]);
  const [loadingKeys, setLoadingKeys] = useState(true);
  const [keysError, setKeysError] = useState<string | null>(null);

  const [refreshing, setRefreshing] = useState(false);

  const [testingIds, setTestingIds] = useState<string[]>([]);
  const [upstreamBusyIds, setUpstreamBusyIds] = useState<string[]>([]);
  const [keyBusyIds, setKeyBusyIds] = useState<string[]>([]);
  const [testResults, setTestResults] = useState<Record<string, UpstreamTestResult>>({});

  const [upstreamForm, setUpstreamForm] = useState<
    { mode: 'create' } | { mode: 'edit'; upstream: UpstreamRecord } | null
  >(null);
  const [deleteUpstreamTarget, setDeleteUpstreamTarget] = useState<UpstreamRecord | null>(null);
  const [deletingUpstream, setDeletingUpstream] = useState(false);

  const [keyForm, setKeyForm] = useState<
    { mode: 'create' } | { mode: 'edit'; keyRecord: ClientKeyRecord } | null
  >(null);
  const [rawKeyReveal, setRawKeyReveal] = useState<{ rawKey: string; record: ClientKeyRecord } | null>(
    null
  );
  const [deleteKeyTarget, setDeleteKeyTarget] = useState<ClientKeyRecord | null>(null);
  const [deletingKey, setDeletingKey] = useState(false);

  const loadUpstreams = useCallback(async (silent = false) => {
    if (!silent) setLoadingUpstreams(true);
    try {
      const response = await api.listUpstreams();
      setUpstreams(response.items);
      setUpstreamsError(null);
    } catch (error) {
      setUpstreamsError(getErrorMessage(error));
    } finally {
      if (!silent) setLoadingUpstreams(false);
    }
  }, []);

  const loadKeys = useCallback(async (silent = false) => {
    if (!silent) setLoadingKeys(true);
    try {
      const response = await api.listKeys();
      setKeys(response.items);
      setKeysError(null);
    } catch (error) {
      setKeysError(getErrorMessage(error));
    } finally {
      if (!silent) setLoadingKeys(false);
    }
  }, []);

  useEffect(() => {
    void loadUpstreams();
    void loadKeys();
  }, [loadUpstreams, loadKeys]);

  const handleRefreshAll = async () => {
    setRefreshing(true);
    await Promise.allSettled([loadUpstreams(true), loadKeys(true)]);
    setRefreshing(false);
  };

  const handleTestUpstream = async (upstream: UpstreamRecord) => {
    if (testingIds.includes(upstream.id)) return;
    setTestingIds((prev) => [...prev, upstream.id]);
    try {
      const result = await api.testUpstream(upstream.id);
      setTestResults((prev) => ({ ...prev, [upstream.id]: result }));
      const modelsCount = result.modelsCount ?? result.models?.length ?? 0;
      if (result.ok) {
        notify(
          'success',
          `「${upstream.name}」连通正常 · ${formatLatency(result.latencyMs)} · 发现 ${modelsCount} 个模型`
        );
      } else {
        notify(
          'error',
          `「${upstream.name}」测试失败${result.statusCode ? `（HTTP ${result.statusCode}）` : ''}：${
            result.error || '无法连接'
          }`
        );
      }
    } catch (error) {
      notify('error', `测试「${upstream.name}」失败：${getErrorMessage(error)}`);
    } finally {
      await loadUpstreams(true);
      setTestingIds((prev) => prev.filter((id) => id !== upstream.id));
    }
  };

  const handleToggleUpstream = async (upstream: UpstreamRecord, nextEnabled: boolean) => {
    if (upstreamBusyIds.includes(upstream.id)) return;
    setUpstreamBusyIds((prev) => [...prev, upstream.id]);
    try {
      const updated = await api.updateUpstream(upstream.id, { enabled: nextEnabled });
      setUpstreams((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      notify('success', `已${nextEnabled ? '启用' : '停用'}上游「${upstream.name}」`);
    } catch (error) {
      notify('error', getErrorMessage(error));
    } finally {
      setUpstreamBusyIds((prev) => prev.filter((id) => id !== upstream.id));
    }
  };

  const handleDeleteUpstream = async () => {
    if (!deleteUpstreamTarget) return;
    setDeletingUpstream(true);
    try {
      await api.deleteUpstream(deleteUpstreamTarget.id);
      const removedName = deleteUpstreamTarget.name;
      setUpstreams((prev) => prev.filter((item) => item.id !== deleteUpstreamTarget.id));
      setDeleteUpstreamTarget(null);
      notify('success', `已删除上游「${removedName}」`);
    } catch (error) {
      notify('error', getErrorMessage(error));
    } finally {
      setDeletingUpstream(false);
    }
  };

  const handleToggleKey = async (keyRecord: ClientKeyRecord, nextEnabled: boolean) => {
    if (keyBusyIds.includes(keyRecord.id)) return;
    setKeyBusyIds((prev) => [...prev, keyRecord.id]);
    try {
      const updated = await api.updateKey(keyRecord.id, { enabled: nextEnabled });
      setKeys((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      notify('success', `已${nextEnabled ? '启用' : '停用'}密钥「${keyRecord.name}」`);
    } catch (error) {
      notify('error', getErrorMessage(error));
    } finally {
      setKeyBusyIds((prev) => prev.filter((id) => id !== keyRecord.id));
    }
  };

  const handleDeleteKey = async () => {
    if (!deleteKeyTarget) return;
    setDeletingKey(true);
    try {
      await api.deleteKey(deleteKeyTarget.id);
      const removedName = deleteKeyTarget.name;
      setKeys((prev) => prev.filter((item) => item.id !== deleteKeyTarget.id));
      setDeleteKeyTarget(null);
      notify('success', `已删除密钥「${removedName}」`);
    } catch (error) {
      notify('error', getErrorMessage(error));
    } finally {
      setDeletingKey(false);
    }
  };

  const enabledUpstreamCount = upstreams.filter((item) => item.enabled).length;
  const healthyUpstreamCount = upstreams.filter(
    (item) => item.enabled && item.lastStatus === 'healthy'
  ).length;
  const enabledKeyCount = keys.filter((item) => item.enabled).length;

  return (
    <div className="mx-auto w-full max-w-7xl">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-500/10 text-sky-300 ring-1 ring-inset ring-sky-500/20">
              <KeyRound className="h-[18px] w-[18px]" />
            </div>
            <div>
              <h1 className="text-xl font-semibold tracking-tight text-slate-50 sm:text-2xl">
                密钥与上游管理
              </h1>
              <p className="mt-0.5 text-sm text-slate-400">
                管理上游 MOSS API 密钥池，以及分发给内网调用方的访问密钥
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-800 bg-slate-900/70 p-1">
            <button
              type="button"
              onClick={() => setActiveTab('upstreams')}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                activeTab === 'upstreams'
                  ? 'bg-sky-500/15 text-sky-200 shadow-sm ring-1 ring-inset ring-sky-500/30'
                  : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
              }`}
            >
              <Server className="h-4 w-4" />
              上游密钥池
              <span className="rounded-full bg-slate-800/80 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                {upstreams.length}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('keys')}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                activeTab === 'keys'
                  ? 'bg-sky-500/15 text-sky-200 shadow-sm ring-1 ring-inset ring-sky-500/30'
                  : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
              }`}
            >
              <KeyRound className="h-4 w-4" />
              内网分发密钥
              <span className="rounded-full bg-slate-800/80 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                {keys.length}
              </span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleRefreshAll()}
            disabled={refreshing}
            className={BTN_SECONDARY}
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </div>
      </div>

      {activeTab === 'upstreams' ? (
        <section className="mt-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-100">上游 MOSS API 密钥池</h2>
              <p className="mt-1 text-xs text-slate-400">
                共 {upstreams.length} 个上游 · 已启用 {enabledUpstreamCount} 个 · 健康{' '}
                {healthyUpstreamCount} 个
              </p>
            </div>
            <button
              type="button"
              onClick={() => setUpstreamForm({ mode: 'create' })}
              className={BTN_PRIMARY}
            >
              <Plus className="h-4 w-4" />
              添加上游密钥
            </button>
          </div>

          {upstreamsError && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
              <span className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                加载上游列表失败：{upstreamsError}
              </span>
              <button
                type="button"
                onClick={() => void loadUpstreams()}
                className="rounded-lg border border-rose-400/30 px-2.5 py-1 font-medium text-rose-100 transition hover:bg-rose-500/20"
              >
                重试
              </button>
            </div>
          )}

          <div className="mt-4 overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/50 shadow-xl shadow-black/20">
            <div className="hidden border-b border-slate-800 bg-slate-900/80 px-5 py-2.5 text-[11px] font-medium uppercase tracking-wider text-slate-500 lg:grid lg:grid-cols-12 lg:gap-4">
              <div className="lg:col-span-4">上游配置</div>
              <div className="lg:col-span-2">路由与超时</div>
              <div className="lg:col-span-3">健康与流量</div>
              <div className="text-right lg:col-span-3">操作</div>
            </div>

            {loadingUpstreams && upstreams.length === 0 ? (
              <div className="divide-y divide-slate-800/80">
                {[0, 1, 2].map((index) => (
                  <div key={index} className="animate-pulse px-5 py-5">
                    <div className="h-4 w-44 rounded bg-slate-800" />
                    <div className="mt-2 h-3 w-72 max-w-full rounded bg-slate-800/70" />
                    <div className="mt-3 h-3 w-52 max-w-full rounded bg-slate-800/50" />
                  </div>
                ))}
              </div>
            ) : upstreams.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-800/70 text-slate-400">
                  <Server className="h-5 w-5" />
                </div>
                <p className="mt-3 text-sm font-medium text-slate-200">还没有配置上游密钥</p>
                <p className="mt-1 max-w-sm text-xs leading-relaxed text-slate-400">
                  添加上游 MOSS API Key 后，代理即可将 /v1/* 请求转发到 MOSS 官方服务。
                </p>
                <button
                  type="button"
                  onClick={() => setUpstreamForm({ mode: 'create' })}
                  className={`${BTN_PRIMARY} mt-4`}
                >
                  <Plus className="h-4 w-4" />
                  添加第一个上游
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-800/80">
                {upstreams.map((upstream) => {
                  const testing = testingIds.includes(upstream.id);
                  const busy = upstreamBusyIds.includes(upstream.id);
                  const result = testResults[upstream.id];
                  const modelsCount = result
                    ? result.modelsCount ?? result.models?.length ?? 0
                    : 0;

                  return (
                    <div
                      key={upstream.id}
                      className="grid grid-cols-1 gap-4 px-4 py-4 transition hover:bg-slate-800/20 sm:px-5 lg:grid-cols-12 lg:items-start lg:gap-4"
                    >
                      <div className="min-w-0 lg:col-span-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-semibold text-slate-100">
                            {upstream.name}
                          </span>
                          <UpstreamStatusBadge status={upstream.lastStatus} />
                          {!upstream.enabled && (
                            <span className="rounded-full border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] text-slate-400">
                              已停用
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                          <span className="inline-flex min-w-0 items-center gap-1.5">
                            <Link2 className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                            <span className="break-all font-mono text-[11px] text-slate-300">
                              {upstream.baseUrl}
                            </span>
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <KeyRound className="h-3.5 w-3.5 shrink-0 text-slate-500" />
                            <code className="font-mono text-[11px]">{upstream.apiKeyMasked}</code>
                          </span>
                        </div>
                        {upstream.notes && (
                          <p
                            title={upstream.notes}
                            className="mt-1.5 truncate text-[11px] text-slate-500"
                          >
                            {upstream.notes}
                          </p>
                        )}
                      </div>

                      <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs lg:col-span-2 lg:flex-col lg:gap-1">
                        <div className="flex items-center gap-1.5 text-slate-400">
                          <span className="text-slate-500">优先级</span>
                          <span className="font-mono text-slate-200">{upstream.priority}</span>
                        </div>
                        <div className="flex items-center gap-1.5 text-slate-400">
                          <span className="text-slate-500">权重</span>
                          <span className="font-mono text-slate-200">{upstream.weight}</span>
                        </div>
                        <div className="flex items-center gap-1.5 text-slate-400">
                          <Clock className="h-3.5 w-3.5 text-slate-500" />
                          <span className="font-mono text-slate-200">
                            {formatLatency(upstream.timeoutMs)}
                          </span>
                        </div>
                      </div>

                      <div className="min-w-0 text-xs lg:col-span-3">
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-slate-300">
                          <span>
                            请求 <span className="font-mono">{formatNumber(upstream.totalRequests)}</span>
                          </span>
                          <span
                            className={
                              upstream.failedRequests > 0 ? 'text-rose-300' : 'text-slate-400'
                            }
                          >
                            失败 <span className="font-mono">{formatNumber(upstream.failedRequests)}</span>
                          </span>
                        </div>
                        <div
                          className="mt-1 text-[11px] text-slate-500"
                          title={
                            upstream.lastCheckedAt ? formatDateTime(upstream.lastCheckedAt) : undefined
                          }
                        >
                          检测：
                          {upstream.lastCheckedAt
                            ? `${formatRelativeTime(upstream.lastCheckedAt)} · ${formatDateTime(
                                upstream.lastCheckedAt
                              )}`
                            : '尚未检测'}
                        </div>
                        {upstream.lastError && (
                          <p
                            title={upstream.lastError}
                            className="mt-1 truncate text-[11px] text-rose-300/90"
                          >
                            最近错误：{upstream.lastError}
                          </p>
                        )}
                        {result && (
                          <div
                            title={result.models?.join(', ')}
                            className={`mt-2 flex items-start gap-1.5 rounded-lg px-2 py-1.5 text-[11px] leading-snug ${
                              result.ok
                                ? 'bg-emerald-500/10 text-emerald-300'
                                : 'bg-rose-500/10 text-rose-300'
                            }`}
                          >
                            {result.ok ? (
                              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            ) : (
                              <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            )}
                            <span>
                              {result.ok
                                ? `延迟 ${formatLatency(result.latencyMs)} · 发现 ${modelsCount} 个模型`
                                : result.error || `测试失败（HTTP ${result.statusCode}）`}
                            </span>
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2 lg:col-span-3 lg:justify-end">
                        <button
                          type="button"
                          onClick={() => void handleTestUpstream(upstream)}
                          disabled={testing}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 px-2.5 py-2 text-xs font-medium text-sky-200 transition hover:border-sky-400/50 hover:bg-sky-500/20 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {testing ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Activity className="h-3.5 w-3.5" />
                          )}
                          {testing ? '测试中...' : '测试连通性'}
                        </button>
                        <ToggleSwitch
                          checked={upstream.enabled}
                          onChange={(next) => void handleToggleUpstream(upstream, next)}
                          disabled={busy}
                          label={upstream.enabled ? '停用上游' : '启用上游'}
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setUpstreamForm({ mode: 'edit', upstream })
                          }
                          disabled={busy}
                          aria-label={`编辑上游 ${upstream.name}`}
                          title="编辑"
                          className={BTN_ICON}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteUpstreamTarget(upstream)}
                          disabled={busy}
                          aria-label={`删除上游 ${upstream.name}`}
                          title="删除"
                          className={`${BTN_ICON} hover:border-rose-500/40 hover:text-rose-300`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      ) : (
        <section className="mt-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 className="text-base font-semibold text-slate-100">内网分发 API Keys</h2>
              <p className="mt-1 text-xs text-slate-400">
                共 {keys.length} 个密钥 · 已启用 {enabledKeyCount} 个 · 分配给内网调用方使用
              </p>
            </div>
            <button
              type="button"
              onClick={() => setKeyForm({ mode: 'create' })}
              className={BTN_PRIMARY}
            >
              <Plus className="h-4 w-4" />
              创建内网密钥
            </button>
          </div>

          {keysError && (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
              <span className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                加载密钥列表失败：{keysError}
              </span>
              <button
                type="button"
                onClick={() => void loadKeys()}
                className="rounded-lg border border-rose-400/30 px-2.5 py-1 font-medium text-rose-100 transition hover:bg-rose-500/20"
              >
                重试
              </button>
            </div>
          )}

          <div className="mt-4 overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/50 shadow-xl shadow-black/20">
            <div className="hidden border-b border-slate-800 bg-slate-900/80 px-5 py-2.5 text-[11px] font-medium uppercase tracking-wider text-slate-500 lg:grid lg:grid-cols-12 lg:gap-4">
              <div className="lg:col-span-4">密钥信息</div>
              <div className="lg:col-span-3">配额与模型</div>
              <div className="lg:col-span-3">用量统计</div>
              <div className="text-right lg:col-span-2">操作</div>
            </div>

            {loadingKeys && keys.length === 0 ? (
              <div className="divide-y divide-slate-800/80">
                {[0, 1, 2].map((index) => (
                  <div key={index} className="animate-pulse px-5 py-5">
                    <div className="h-4 w-40 rounded bg-slate-800" />
                    <div className="mt-2 h-3 w-64 max-w-full rounded bg-slate-800/70" />
                    <div className="mt-3 h-3 w-48 max-w-full rounded bg-slate-800/50" />
                  </div>
                ))}
              </div>
            ) : keys.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-800/70 text-slate-400">
                  <KeyRound className="h-5 w-5" />
                </div>
                <p className="mt-3 text-sm font-medium text-slate-200">还没有内网分发密钥</p>
                <p className="mt-1 max-w-sm text-xs leading-relaxed text-slate-400">
                  创建内网密钥后，内部服务即可使用 sk-moss-... 密钥调用 /v1/* 接口。
                </p>
                <button
                  type="button"
                  onClick={() => setKeyForm({ mode: 'create' })}
                  className={`${BTN_PRIMARY} mt-4`}
                >
                  <Plus className="h-4 w-4" />
                  创建第一个密钥
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-800/80">
                {keys.map((keyRecord) => {
                  const busy = keyBusyIds.includes(keyRecord.id);
                  const allowed = keyRecord.allowedModels ?? [];
                  return (
                    <div
                      key={keyRecord.id}
                      className="grid grid-cols-1 gap-4 px-4 py-4 transition hover:bg-slate-800/20 sm:px-5 lg:grid-cols-12 lg:items-start lg:gap-4"
                    >
                      <div className="min-w-0 lg:col-span-4">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-semibold text-slate-100">
                            {keyRecord.name}
                          </span>
                          {keyRecord.enabled ? (
                            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] text-emerald-300">
                              已启用
                            </span>
                          ) : (
                            <span className="rounded-full border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[11px] text-slate-400">
                              已停用
                            </span>
                          )}
                        </div>
                        <div className="mt-1.5 flex items-center gap-1.5 text-xs text-slate-400">
                          <KeyRound className="h-3.5 w-3.5 text-slate-500" />
                          <code className="rounded bg-slate-950/70 px-1.5 py-0.5 font-mono text-[11px] text-sky-300/90">
                            {keyRecord.keyPrefix}
                          </code>
                        </div>
                        {keyRecord.notes && (
                          <p
                            title={keyRecord.notes}
                            className="mt-1.5 truncate text-[11px] text-slate-500"
                          >
                            {keyRecord.notes}
                          </p>
                        )}
                        <p
                          className="mt-1.5 text-[11px] text-slate-500"
                          title={keyRecord.lastUsedAt ? formatDateTime(keyRecord.lastUsedAt) : undefined}
                        >
                          最近使用：{formatRelativeTime(keyRecord.lastUsedAt)}
                        </p>
                      </div>

                      <div className="min-w-0 text-xs lg:col-span-3">
                        <div className="flex flex-wrap gap-x-3 gap-y-1 text-slate-300">
                          <span>
                            RPM{' '}
                            <span className="font-mono">
                              {keyRecord.rpmLimit > 0 ? formatNumber(keyRecord.rpmLimit) : '不限'}
                            </span>
                          </span>
                          <span>
                            日请求{' '}
                            <span className="font-mono">
                              {keyRecord.dailyRequestLimit > 0
                                ? formatNumber(keyRecord.dailyRequestLimit)
                                : '不限'}
                            </span>
                          </span>
                          <span>
                            日字符{' '}
                            <span className="font-mono">
                              {keyRecord.dailyCharLimit > 0
                                ? formatCompact(keyRecord.dailyCharLimit)
                                : '不限'}
                            </span>
                          </span>
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1">
                          {allowed.length === 0 ? (
                            <span className="rounded-md border border-slate-700 bg-slate-800/70 px-1.5 py-0.5 text-[10px] text-slate-300">
                              全部模型
                            </span>
                          ) : (
                            <>
                              {allowed.slice(0, 3).map((modelId) => (
                                <span
                                  key={modelId}
                                  title={modelId}
                                  className="max-w-full truncate rounded-md border border-sky-500/20 bg-sky-500/10 px-1.5 py-0.5 font-mono text-[10px] text-sky-200/90"
                                >
                                  {modelId}
                                </span>
                              ))}
                              {allowed.length > 3 && (
                                <span
                                  title={allowed.join(', ')}
                                  className="rounded-md border border-slate-700 bg-slate-800/70 px-1.5 py-0.5 text-[10px] text-slate-300"
                                >
                                  +{allowed.length - 3}
                                </span>
                              )}
                            </>
                          )}
                        </div>
                      </div>

                      <div className="min-w-0 text-xs lg:col-span-3">
                        <div className="rounded-xl border border-slate-800 bg-slate-950/40 px-3 py-2">
                          <p className="text-[11px] text-slate-500">今日</p>
                          <p className="mt-0.5 text-slate-200">
                            <span className="font-mono">{formatNumber(keyRecord.todayRequests)}</span>{' '}
                            次 ·{' '}
                            <span className="font-mono">
                              {formatCompact(keyRecord.todayCharacters)}
                            </span>{' '}
                            字符
                          </p>
                        </div>
                        <div className="mt-2 rounded-xl border border-slate-800 bg-slate-950/40 px-3 py-2">
                          <p className="text-[11px] text-slate-500">累计</p>
                          <p className="mt-0.5 text-slate-200">
                            <span className="font-mono">{formatNumber(keyRecord.totalRequests)}</span>{' '}
                            次 ·{' '}
                            <span className="font-mono">
                              {formatCompact(keyRecord.totalCharacters)}
                            </span>{' '}
                            字符 ·{' '}
                            <span className="font-mono">{formatCompact(keyRecord.totalTokens)}</span>{' '}
                            tokens
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 lg:col-span-2 lg:justify-end">
                        <ToggleSwitch
                          checked={keyRecord.enabled}
                          onChange={(next) => void handleToggleKey(keyRecord, next)}
                          disabled={busy}
                          label={keyRecord.enabled ? '停用密钥' : '启用密钥'}
                        />
                        <button
                          type="button"
                          onClick={() => setKeyForm({ mode: 'edit', keyRecord })}
                          disabled={busy}
                          aria-label={`编辑密钥 ${keyRecord.name}`}
                          title="编辑"
                          className={BTN_ICON}
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteKeyTarget(keyRecord)}
                          disabled={busy}
                          aria-label={`删除密钥 ${keyRecord.name}`}
                          title="删除"
                          className={`${BTN_ICON} hover:border-rose-500/40 hover:text-rose-300`}
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </section>
      )}

      {upstreamForm && (
        <UpstreamFormModal
          key={
            upstreamForm.mode === 'edit' ? `edit-${upstreamForm.upstream.id}` : 'create-upstream'
          }
          mode={upstreamForm.mode}
          upstream={upstreamForm.mode === 'edit' ? upstreamForm.upstream : undefined}
          onClose={() => setUpstreamForm(null)}
          onSaved={(saved, mode) => {
            setUpstreamForm(null);
            if (mode === 'edit') {
              setUpstreams((prev) =>
                prev.map((item) => (item.id === saved.id ? saved : item))
              );
            } else {
              setUpstreams((prev) => [saved, ...prev]);
            }
            notify('success', mode === 'edit' ? `已更新上游「${saved.name}」` : `已添加上游「${saved.name}」`);
            void loadUpstreams(true);
          }}
          onNotify={notify}
        />
      )}

      {deleteUpstreamTarget && (
        <ConfirmDialog
          title="删除上游密钥"
          message={
            <>
              确定要删除上游 <span className="font-semibold text-slate-100">{deleteUpstreamTarget.name}</span>{' '}
              吗？删除后该上游不再参与请求调度，此操作不可撤销。
            </>
          }
          confirmLabel="确认删除"
          busy={deletingUpstream}
          onConfirm={() => void handleDeleteUpstream()}
          onClose={() => {
            if (!deletingUpstream) setDeleteUpstreamTarget(null);
          }}
        />
      )}

      {keyForm && (
        <ClientKeyFormModal
          key={keyForm.mode === 'edit' ? `edit-${keyForm.keyRecord.id}` : 'create-key'}
          mode={keyForm.mode}
          keyRecord={keyForm.mode === 'edit' ? keyForm.keyRecord : undefined}
          onClose={() => setKeyForm(null)}
          onCreated={(response) => {
            setKeyForm(null);
            setKeys((prev) => [response.key, ...prev]);
            setRawKeyReveal({ rawKey: response.rawKey, record: response.key });
            notify('success', `已创建内网密钥「${response.key.name}」`);
            void loadKeys(true);
          }}
          onSaved={(saved) => {
            setKeyForm(null);
            setKeys((prev) => prev.map((item) => (item.id === saved.id ? saved : item)));
            notify('success', `已更新密钥「${saved.name}」`);
            void loadKeys(true);
          }}
          onNotify={notify}
        />
      )}

      {rawKeyReveal && (
        <RawKeyModal
          rawKey={rawKeyReveal.rawKey}
          recordName={rawKeyReveal.record.name}
          onClose={() => setRawKeyReveal(null)}
          onNotify={notify}
        />
      )}

      {deleteKeyTarget && (
        <ConfirmDialog
          title="删除内网分发密钥"
          message={
            <>
              确定要删除密钥{' '}
              <span className="font-semibold text-slate-100">{deleteKeyTarget.name}</span> 吗？
              删除后使用该密钥的调用方将立即无法访问 /v1/* 接口，此操作不可撤销。
            </>
          }
          confirmLabel="确认删除"
          busy={deletingKey}
          onConfirm={() => void handleDeleteKey()}
          onClose={() => {
            if (!deletingKey) setDeleteKeyTarget(null);
          }}
        />
      )}
    </div>
  );
}
