import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DragEvent as ReactDragEvent, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  Clock,
  Copy,
  FileAudio,
  FolderOpen,
  Info,
  Loader2,
  Mic,
  Music,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Square,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { MossVoice } from '@shared/types';
import {
  VOICE_FILTER_ACCENTS,
  VOICE_FILTER_AGE_RANGES,
  VOICE_FILTER_GENDERS,
  VOICE_FILTER_LANGUAGES,
  VOICE_FILTER_SCENES,
  VOICE_FILTER_STYLES,
  VOICE_FILTER_TONES,
} from '@shared/moss-catalog';
import { ApiError, api } from '../lib/api';
import { formatBytes, formatDateTime, pcmToWavBlob } from '../lib/format';

type VoicesPageProps = {
  onUseVoice?: (voice: MossVoice) => void;
  onNotify?: (type: 'success' | 'error' | 'info', msg: string) => void;
};

type VoicesTab = 'public' | 'private' | 'clone';
type NotifyType = 'success' | 'error' | 'info';

interface PublicFilters {
  language: string;
  accent: string;
  gender: string;
  age_range: string;
  scene: string;
  style: string;
  tone: string;
}

interface RegisteredVoice {
  id: string;
  name: string;
  created_at?: number;
}

const EMPTY_FILTERS: PublicFilters = {
  language: '',
  accent: '',
  gender: '',
  age_range: '',
  scene: '',
  style: '',
  tone: '',
};

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_RECORDING_MS = 30_000;
const ACCEPTED_EXTENSIONS = ['.wav', '.mp3', '.m4a', '.flac'];

const AVATAR_GRADIENTS = [
  'from-sky-400 to-cyan-300',
  'from-violet-400 to-fuchsia-300',
  'from-emerald-400 to-teal-300',
  'from-amber-400 to-orange-300',
  'from-rose-400 to-pink-300',
  'from-indigo-400 to-sky-300',
];

const RECORDING_BARS = [32, 58, 44, 88, 62, 100, 72, 40, 82, 54, 30];

const STATUS_LABELS: Record<string, string> = {
  active: '可用',
  ready: '可用',
  published: '已发布',
  approved: '审核通过',
  completed: '已完成',
  success: '成功',
  enabled: '已启用',
  pending: '待审核',
  processing: '处理中',
  reviewing: '审核中',
  in_review: '审核中',
  queued: '排队中',
  running: '生成中',
  created: '已创建',
  uploaded: '已上传',
  rejected: '已拒绝',
  failed: '失败',
  disabled: '已停用',
  blocked: '已封禁',
  error: '异常',
};

const TABS: Array<{ id: VoicesTab; label: string; icon: LucideIcon; blurb: string }> = [
  {
    id: 'public',
    label: '公开音色库',
    icon: Sparkles,
    blurb: '浏览 MOSS 官方公开音色，支持 7 维条件筛选与在线试听',
  },
  {
    id: 'private',
    label: '私有音色库',
    icon: FolderOpen,
    blurb: '管理通过上传样本或声音克隆注册的私有音色',
  },
  {
    id: 'clone',
    label: '音色注册 / 声音克隆',
    icon: Mic,
    blurb: '上传音频文件或使用麦克风录音，一键注册专属音色',
  },
];

interface CatalogOption {
  readonly key: string;
  readonly label: string;
}

function errorMessage(err: unknown): string {
  if (err instanceof ApiError) {
    return err.message || `请求失败 (HTTP ${err.status})`;
  }
  if (err instanceof Error && err.message) return err.message;
  return '未知错误';
}

function isCursorInvalidError(err: unknown): boolean {
  if (!(err instanceof ApiError)) return false;
  if (err.code && /cursor_invalid/i.test(String(err.code))) return true;
  if (/cursor_invalid|cursor.*(invalid|expired|not\s*found)/i.test(err.message)) return true;
  const details = err.details as
    | { code?: unknown; error?: { code?: unknown } }
    | null
    | undefined;
  const detailCode = details?.error?.code ?? details?.code;
  if (typeof detailCode === 'string' && /cursor_invalid/i.test(detailCode)) return true;
  return false;
}

function labelFromCatalog(options: ReadonlyArray<CatalogOption>, key: string): string {
  if (!key) return '';
  const found = options.find((item) => item.key === key);
  return found ? found.label : key;
}

function resolveVoiceField(
  voice: MossVoice,
  field: 'language' | 'accent' | 'gender' | 'age_range' | 'tone'
): string {
  const direct = voice[field];
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  const nested = voice.characteristics?.[field];
  return typeof nested === 'string' ? nested.trim() : '';
}

function getVoicePreviewUrl(voice: MossVoice): string {
  return (
    voice.preview_audio_url ||
    voice.display_assets?.preview_audio_url ||
    voice.audio_sample_url ||
    voice.display_assets?.audio_sample_url ||
    ''
  );
}

function getVoiceCoverUrl(voice: MossVoice): string {
  return voice.cover_image_url || voice.display_assets?.cover_image_url || '';
}

function getVoiceTags(voice: MossVoice): Array<{ key: string; label: string }> {
  const result: Array<{ key: string; label: string }> = [];
  const seen = new Set<string>();
  const push = (label: string | undefined, keyHint?: string) => {
    const text = (label || '').trim();
    if (!text) return;
    const dedupeKey = text.toLowerCase();
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);
    result.push({ key: keyHint ? `${keyHint}-${result.length}` : `tag-${result.length}`, label: text });
  };

  if (Array.isArray(voice.voice_tags)) {
    for (const tag of voice.voice_tags) {
      push(
        tag.label_zh || tag.label || tag.label_en || tag.tag_key || tag.taxonomy_key,
        tag.tag_key || tag.taxonomy_key
      );
    }
  }
  if (Array.isArray(voice.tags)) {
    for (const tag of voice.tags) {
      if (typeof tag === 'string') push(tag);
    }
  }
  return result;
}

function formatCreatedAt(ts?: number): string {
  if (!ts || !Number.isFinite(ts)) return '-';
  const ms = ts < 1e12 ? ts * 1000 : ts;
  return formatDateTime(ms);
}

function formatStatus(value: string): string {
  const normalized = value.trim().toLowerCase();
  return STATUS_LABELS[normalized] || value;
}

function statusBadgeClass(status: string): string {
  const value = status.toLowerCase();
  if (/(active|ready|approved|published|success|enabled|completed)/.test(value)) {
    return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
  }
  if (/(failed|rejected|disabled|blocked|error)/.test(value)) {
    return 'border-rose-500/30 bg-rose-500/10 text-rose-300';
  }
  if (/(pending|processing|review|created|upload|queued|running)/.test(value)) {
    return 'border-amber-500/30 bg-amber-500/10 text-amber-300';
  }
  return 'border-slate-700 bg-slate-800/70 text-slate-300';
}

function pickGradient(seed: string): string {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return AVATAR_GRADIENTS[hash % AVATAR_GRADIENTS.length];
}

function validateAudioFile(file: File): string | null {
  const lower = file.name.toLowerCase();
  if (!ACCEPTED_EXTENSIONS.some((ext) => lower.endsWith(ext))) {
    return '仅支持 .wav / .mp3 / .m4a / .flac 格式的音频文件';
  }
  if (file.size <= 0) {
    return '文件内容为空，请重新选择音频文件';
  }
  if (file.size > MAX_FILE_BYTES) {
    return `文件大小 ${formatBytes(file.size)} 超过 10 MB 限制`;
  }
  return null;
}

function formatElapsed(ms: number): string {
  const totalTenths = Math.max(0, Math.floor(ms / 100));
  const tenths = totalTenths % 10;
  const totalSeconds = Math.floor(totalTenths / 10);
  const mm = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const ss = String(totalSeconds % 60).padStart(2, '0');
  return `${mm}:${ss}.${tenths}`;
}

function encodeMonoPcm16(buffer: AudioBuffer): Uint8Array {
  const frameCount = buffer.length;
  const channelData: Float32Array[] = [];
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    channelData.push(buffer.getChannelData(c));
  }

  const bytes = new Uint8Array(frameCount * 2);
  const view = new DataView(bytes.buffer);

  for (let i = 0; i < frameCount; i++) {
    let mixed = 0;
    if (channelData.length > 0) {
      for (let c = 0; c < channelData.length; c++) {
        mixed += channelData[c][i] || 0;
      }
      mixed /= channelData.length;
    }
    const clamped = Math.max(-1, Math.min(1, mixed));
    const sample = clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff);
    view.setInt16(i * 2, sample, true);
  }

  return bytes;
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy copy fallback
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function FilterSelect({
  label,
  value,
  options,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  options: ReadonlyArray<CatalogOption>;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-[11px] font-medium text-slate-500">{label}</span>
      <select
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="w-full min-w-0 rounded-lg border border-slate-800 bg-slate-950/80 px-2.5 py-2 text-xs text-slate-200 outline-none transition-colors focus:border-sky-500/60 focus:ring-1 focus:ring-sky-500/30 disabled:cursor-not-allowed disabled:opacity-60"
      >
        <option value="">全部{label}</option>
        {options.map((option) => (
          <option key={option.key} value={option.key}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function VoiceAvatar({ url, label, seed }: { url: string; label: string; seed: string }) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [url]);

  const initial = Array.from(label.trim())[0]?.toUpperCase() || '音';

  if (url && !failed) {
    return (
      <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-slate-700/70 bg-slate-800">
        <img
          src={url}
          alt={label}
          loading="lazy"
          className="h-full w-full object-cover"
          onError={() => setFailed(true)}
        />
      </div>
    );
  }

  return (
    <div
      className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${pickGradient(
        seed
      )} text-base font-semibold text-slate-950 shadow-inner`}
      aria-hidden="true"
    >
      {initial}
    </div>
  );
}

function VoiceCard({
  voice,
  mode,
  playingKey,
  copiedKey,
  onTogglePreview,
  onCopy,
  onUse,
}: {
  voice: MossVoice;
  mode: 'public' | 'private';
  playingKey: string | null;
  copiedKey: string | null;
  onTogglePreview: (key: string, url: string) => void;
  onCopy: (key: string, text: string) => void;
  onUse: () => void;
}) {
  const vid = voice.voice_id || voice.id || '';
  const name = voice.name || voice.voice_name || vid || '未命名音色';
  const coverUrl = getVoiceCoverUrl(voice);
  const previewUrl = getVoicePreviewUrl(voice);
  const playKey = `${mode}:${vid}`;
  const copyKey = `${mode}:${vid}`;
  const isPlaying = Boolean(previewUrl) && playingKey === playKey;
  const isCopied = copiedKey === copyKey;

  const language = resolveVoiceField(voice, 'language');
  const accent = resolveVoiceField(voice, 'accent');
  const gender = resolveVoiceField(voice, 'gender');
  const ageRange = resolveVoiceField(voice, 'age_range');
  const tone = resolveVoiceField(voice, 'tone');

  const tags = getVoiceTags(voice);
  const visibleTags = tags.slice(0, 6);
  const hiddenTagCount = Math.max(0, tags.length - visibleTags.length);

  const status = typeof voice.status === 'string' ? voice.status.trim() : '';
  const reviewStatus = typeof voice.review_status === 'string' ? voice.review_status.trim() : '';

  return (
    <article className="group flex min-w-0 flex-col overflow-hidden rounded-xl border border-slate-800 bg-slate-900 shadow-sm transition-all duration-150 hover:border-sky-500/40 hover:shadow-[0_0_28px_-14px_rgba(56,189,248,0.7)]">
      <div className="flex-1 p-4">
        <div className="flex items-start gap-3">
          <VoiceAvatar url={coverUrl} label={name} seed={vid || name} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h3 className="min-w-0 truncate text-sm font-semibold text-slate-100" title={name}>
                {name}
              </h3>
            </div>
            <div className="mt-1 flex min-w-0 items-center gap-1">
              <code
                className="min-w-0 flex-1 truncate font-mono text-[11px] text-slate-500"
                title={vid}
              >
                {vid || '-'}
              </code>
              {vid ? (
                <button
                  type="button"
                  onClick={() => onCopy(copyKey, vid)}
                  className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md border transition-colors ${
                    isCopied
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : 'border-slate-800 bg-slate-950/60 text-slate-500 hover:border-sky-500/40 hover:text-sky-300'
                  }`}
                  title="复制 voice_id"
                  aria-label={`复制 voice_id ${vid}`}
                >
                  {isCopied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                </button>
              ) : null}
            </div>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {language ? (
            <span className="rounded-full border border-sky-500/25 bg-sky-500/10 px-2 py-0.5 text-[10px] font-medium text-sky-300">
              {labelFromCatalog(VOICE_FILTER_LANGUAGES, language)}
            </span>
          ) : null}
          {accent ? (
            <span className="rounded-full border border-cyan-500/25 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-medium text-cyan-300">
              {labelFromCatalog(VOICE_FILTER_ACCENTS, accent)}
            </span>
          ) : null}
          {gender ? (
            <span className="rounded-full border border-violet-500/25 bg-violet-500/10 px-2 py-0.5 text-[10px] font-medium text-violet-300">
              {labelFromCatalog(VOICE_FILTER_GENDERS, gender)}
            </span>
          ) : null}
          {ageRange ? (
            <span className="rounded-full border border-amber-500/25 bg-amber-500/10 px-2 py-0.5 text-[10px] font-medium text-amber-300">
              {labelFromCatalog(VOICE_FILTER_AGE_RANGES, ageRange)}
            </span>
          ) : null}
          {tone ? (
            <span className="rounded-full border border-teal-500/25 bg-teal-500/10 px-2 py-0.5 text-[10px] font-medium text-teal-300">
              {labelFromCatalog(VOICE_FILTER_TONES, tone)}
            </span>
          ) : null}
          {mode === 'private' && status ? (
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusBadgeClass(status)}`}
              title={`status: ${status}`}
            >
              {formatStatus(status)}
            </span>
          ) : null}
          {mode === 'private' && reviewStatus && reviewStatus !== status ? (
            <span
              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusBadgeClass(reviewStatus)}`}
              title={`review_status: ${reviewStatus}`}
            >
              审核 · {formatStatus(reviewStatus)}
            </span>
          ) : null}
        </div>

        {mode === 'private' ? (
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500">
            {voice.created_at ? (
              <span className="inline-flex items-center gap-1">
                <Clock className="h-3 w-3" />
                创建于 {formatCreatedAt(voice.created_at)}
              </span>
            ) : null}
            {!status && !reviewStatus && !voice.created_at ? (
              <span className="text-slate-600">暂无状态信息</span>
            ) : null}
          </div>
        ) : null}

        {visibleTags.length > 0 ? (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {visibleTags.map((tag) => (
              <span
                key={tag.key}
                className="max-w-full truncate rounded-full border border-slate-700/80 bg-slate-800/60 px-2 py-0.5 text-[10px] text-slate-300"
                title={tag.label}
              >
                {tag.label}
              </span>
            ))}
            {hiddenTagCount > 0 ? (
              <span className="rounded-full border border-slate-700/80 bg-slate-800/40 px-2 py-0.5 text-[10px] text-slate-500">
                +{hiddenTagCount}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      <div className="flex items-center gap-2 border-t border-slate-800/70 bg-slate-950/30 px-4 py-3">
        {previewUrl ? (
          <button
            type="button"
            onClick={() => onTogglePreview(playKey, previewUrl)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
              isPlaying
                ? 'border-sky-400/60 bg-sky-500/20 text-sky-200'
                : 'border-slate-700 bg-slate-800/60 text-slate-300 hover:border-sky-500/40 hover:bg-sky-500/10 hover:text-sky-300'
            }`}
            aria-label={`${isPlaying ? '暂停' : '试听'}：${name}`}
            title={isPlaying ? '暂停试听' : '试听音色'}
          >
            {isPlaying ? (
              <Pause className="h-3.5 w-3.5" />
            ) : (
              <Play className="h-3.5 w-3.5" />
            )}
            {isPlaying ? '暂停' : '试听'}
          </button>
        ) : (
          <button
            type="button"
            disabled
            className="inline-flex cursor-not-allowed items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-1.5 text-xs text-slate-600"
            title="该音色暂无试听音频"
          >
            <Music className="h-3.5 w-3.5" />
            无试听
          </button>
        )}
        <button
          type="button"
          onClick={onUse}
          className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-sky-500 to-cyan-400 px-3 py-1.5 text-xs font-semibold text-slate-950 shadow-sm shadow-sky-500/25 transition hover:from-sky-400 hover:to-cyan-300 active:scale-[0.98]"
        >
          <Wand2 className="h-3.5 w-3.5" />
          去合成
        </button>
      </div>
    </article>
  );
}

function VoiceCardSkeleton() {
  return (
    <div className="animate-pulse rounded-xl border border-slate-800 bg-slate-900 p-4">
      <div className="flex items-start gap-3">
        <div className="h-12 w-12 shrink-0 rounded-xl bg-slate-800" />
        <div className="min-w-0 flex-1">
          <div className="h-3.5 w-2/3 rounded bg-slate-800" />
          <div className="mt-2 h-2.5 w-1/2 rounded bg-slate-800/70" />
        </div>
      </div>
      <div className="mt-4 flex gap-1.5">
        <div className="h-4 w-12 rounded-full bg-slate-800/80" />
        <div className="h-4 w-16 rounded-full bg-slate-800/80" />
        <div className="h-4 w-10 rounded-full bg-slate-800/80" />
      </div>
      <div className="mt-3 flex gap-1.5">
        <div className="h-4 w-14 rounded-full bg-slate-800/60" />
        <div className="h-4 w-20 rounded-full bg-slate-800/60" />
      </div>
      <div className="mt-5 flex items-center gap-2 border-t border-slate-800/70 pt-3">
        <div className="h-7 w-16 rounded-lg bg-slate-800" />
        <div className="ml-auto h-7 w-20 rounded-lg bg-slate-800" />
      </div>
    </div>
  );
}

function EmptyState({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-900/40 px-6 py-14 text-center">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-800 bg-slate-900 text-slate-500">
        <Icon className="h-5 w-5" />
      </div>
      <h3 className="text-sm font-semibold text-slate-200">{title}</h3>
      <p className="mt-1 max-w-sm text-xs leading-relaxed text-slate-500">{description}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function VoicesPage({ onUseVoice, onNotify }: VoicesPageProps) {
  const [activeTab, setActiveTab] = useState<VoicesTab>('public');

  const notifyRef = useRef(onNotify);
  useEffect(() => {
    notifyRef.current = onNotify;
  }, [onNotify]);
  const notify = useCallback((type: NotifyType, msg: string) => {
    notifyRef.current?.(type, msg);
  }, []);

  const mountedRef = useRef(true);

  // Shared preview audio element (one preview plays at a time)
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const previewSeqRef = useRef(0);
  const [playingKey, setPlayingKey] = useState<string | null>(null);

  useEffect(() => {
    const el = new Audio();
    el.preload = 'auto';
    audioRef.current = el;

    const handleEnded = () => {
      setPlayingKey(null);
    };
    const handleError = () => {
      if (!el.getAttribute('src')) return;
      previewSeqRef.current += 1;
      setPlayingKey(null);
      notifyRef.current?.('error', '音频预览加载失败，请检查网络或稍后重试');
    };

    el.addEventListener('ended', handleEnded);
    el.addEventListener('error', handleError);

    return () => {
      previewSeqRef.current += 1;
      el.removeEventListener('ended', handleEnded);
      el.removeEventListener('error', handleError);
      try {
        el.pause();
        el.removeAttribute('src');
        el.load();
      } catch {
        // Ignore cleanup errors
      }
      audioRef.current = null;
    };
  }, []);

  const togglePreview = useCallback(
    async (key: string, url: string) => {
      const el = audioRef.current;
      if (!el) return;

      if (playingKey === key) {
        el.pause();
        setPlayingKey(null);
        return;
      }

      const seq = ++previewSeqRef.current;
      try {
        if (el.getAttribute('src') !== url) {
          el.src = url;
        } else {
          el.currentTime = 0;
        }
      } catch {
        // Ignore reset errors; play() below will surface failures
      }
      setPlayingKey(key);

      try {
        await el.play();
      } catch (err) {
        if (seq !== previewSeqRef.current) return;
        setPlayingKey(null);
        const name = err instanceof Error ? err.name : '';
        if (name !== 'AbortError') {
          notify('error', '无法播放该音频预览');
        }
      }
    },
    [playingKey, notify]
  );

  // Copy state (shared across cards and result card)
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const handleCopy = useCallback(
    async (key: string, text: string) => {
      const ok = await copyToClipboard(text);
      if (!ok) {
        notify('error', '复制失败，请手动选择文本复制');
        return;
      }
      setCopiedKey(key);
      notify('success', '已复制 voice_id');
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
        copyTimerRef.current = null;
      }, 1600);
    },
    [notify]
  );

  // ---------------------------------------------------------------------------
  // Public voices
  // ---------------------------------------------------------------------------
  const [pubFilters, setPubFilters] = useState<PublicFilters>({ ...EMPTY_FILTERS });
  const [pubKeywordInput, setPubKeywordInput] = useState('');
  const [pubKeyword, setPubKeyword] = useState('');
  const [pubVoices, setPubVoices] = useState<MossVoice[]>([]);
  const [pubNextCursor, setPubNextCursor] = useState<string | undefined>(undefined);
  const [pubHasMore, setPubHasMore] = useState(false);
  const [pubLoading, setPubLoading] = useState(false);
  const [pubLoadingMore, setPubLoadingMore] = useState(false);
  const [pubError, setPubError] = useState<string | null>(null);
  const [pubReloadTick, setPubReloadTick] = useState(0);
  const pubNextCursorRef = useRef<string | undefined>(undefined);
  const pubReqSeqRef = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPubKeyword(pubKeywordInput.trim());
    }, 350);
    return () => window.clearTimeout(timer);
  }, [pubKeywordInput]);

  const loadPublic = useCallback(
    async (reset: boolean, cursorOverride?: string) => {
      const seq = ++pubReqSeqRef.current;
      if (reset) {
        setPubLoading(true);
        setPubLoadingMore(false);
        setPubError(null);
      } else {
        const cursor = cursorOverride ?? pubNextCursorRef.current;
        if (!cursor) return;
        setPubLoadingMore(true);
        setPubError(null);
      }

      const params = new URLSearchParams();
      params.set('limit', '24');
      if (pubKeyword) params.set('keyword', pubKeyword);
      (Object.keys(pubFilters) as Array<keyof PublicFilters>).forEach((key) => {
        const value = pubFilters[key];
        if (value) params.set(key, value);
      });
      if (!reset) {
        const cursor = cursorOverride ?? pubNextCursorRef.current;
        if (cursor) params.set('cursor', cursor);
      }

      try {
        const res = await api.playgroundPublicVoices(params);
        if (seq !== pubReqSeqRef.current) return;
        const items = Array.isArray(res.data) ? res.data : [];
        if (reset) {
          setPubVoices(items);
        } else {
          setPubVoices((prev) => {
            const seen = new Set(prev.map((item) => item.voice_id || item.id));
            const additions = items.filter((item) => {
              const key = item.voice_id || item.id;
              if (!key || seen.has(key)) return false;
              seen.add(key);
              return true;
            });
            return [...prev, ...additions];
          });
        }
        const nextCursor =
          res.has_more && typeof res.next_cursor === 'string' && res.next_cursor
            ? res.next_cursor
            : undefined;
        pubNextCursorRef.current = nextCursor;
        setPubNextCursor(nextCursor);
        setPubHasMore(Boolean(res.has_more));
        setPubError(null);
      } catch (err) {
        if (seq !== pubReqSeqRef.current) return;
        if (!reset && isCursorInvalidError(err)) {
          pubNextCursorRef.current = undefined;
          setPubNextCursor(undefined);
          setPubHasMore(false);
          notify('info', '分页游标已失效，已自动回到第一页重新加载');
          void loadPublicRef.current(true);
          return;
        }
        const message = errorMessage(err);
        setPubError(message);
        if (reset) {
          setPubVoices([]);
          pubNextCursorRef.current = undefined;
          setPubNextCursor(undefined);
          setPubHasMore(false);
        }
        notify('error', `加载公开音色失败：${message}`);
      } finally {
        if (seq === pubReqSeqRef.current) {
          setPubLoading(false);
          setPubLoadingMore(false);
        }
      }
    },
    [pubKeyword, pubFilters, notify]
  );

  const loadPublicRef = useRef(loadPublic);
  useEffect(() => {
    loadPublicRef.current = loadPublic;
  }, [loadPublic]);

  useEffect(() => {
    void loadPublic(true);
  }, [loadPublic, pubReloadTick]);

  const activeFilterCount = useMemo(
    () => (Object.keys(EMPTY_FILTERS) as Array<keyof PublicFilters>).filter((key) => Boolean(pubFilters[key])).length,
    [pubFilters]
  );

  const resetPublicFilters = () => {
    setPubFilters({ ...EMPTY_FILTERS });
    setPubKeywordInput('');
    setPubKeyword('');
    setPubReloadTick((value) => value + 1);
  };

  // ---------------------------------------------------------------------------
  // Private voices
  // ---------------------------------------------------------------------------
  const [privKeywordInput, setPrivKeywordInput] = useState('');
  const [privKeyword, setPrivKeyword] = useState('');
  const [privVoices, setPrivVoices] = useState<MossVoice[]>([]);
  const [privNextCursor, setPrivNextCursor] = useState<string | undefined>(undefined);
  const [privHasMore, setPrivHasMore] = useState(false);
  const [privLoading, setPrivLoading] = useState(false);
  const [privLoadingMore, setPrivLoadingMore] = useState(false);
  const [privError, setPrivError] = useState<string | null>(null);
  const [privReloadTick, setPrivReloadTick] = useState(0);
  const privNextCursorRef = useRef<string | undefined>(undefined);
  const privReqSeqRef = useRef(0);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setPrivKeyword(privKeywordInput.trim());
    }, 350);
    return () => window.clearTimeout(timer);
  }, [privKeywordInput]);

  const loadPrivate = useCallback(
    async (reset: boolean, cursorOverride?: string) => {
      const seq = ++privReqSeqRef.current;
      if (reset) {
        setPrivLoading(true);
        setPrivLoadingMore(false);
        setPrivError(null);
      } else {
        const cursor = cursorOverride ?? privNextCursorRef.current;
        if (!cursor) return;
        setPrivLoadingMore(true);
        setPrivError(null);
      }

      const params = new URLSearchParams();
      params.set('limit', '20');
      if (privKeyword) params.set('keyword', privKeyword);
      if (!reset) {
        const cursor = cursorOverride ?? privNextCursorRef.current;
        if (cursor) params.set('cursor', cursor);
      }

      try {
        const res = await api.playgroundPrivateVoices(params);
        if (seq !== privReqSeqRef.current) return;
        const items = Array.isArray(res.data) ? res.data : [];
        if (reset) {
          setPrivVoices(items);
        } else {
          setPrivVoices((prev) => {
            const seen = new Set(prev.map((item) => item.voice_id || item.id));
            const additions = items.filter((item) => {
              const key = item.voice_id || item.id;
              if (!key || seen.has(key)) return false;
              seen.add(key);
              return true;
            });
            return [...prev, ...additions];
          });
        }
        const nextCursor =
          res.has_more && typeof res.next_cursor === 'string' && res.next_cursor
            ? res.next_cursor
            : undefined;
        privNextCursorRef.current = nextCursor;
        setPrivNextCursor(nextCursor);
        setPrivHasMore(Boolean(res.has_more));
        setPrivError(null);
      } catch (err) {
        if (seq !== privReqSeqRef.current) return;
        if (!reset && isCursorInvalidError(err)) {
          privNextCursorRef.current = undefined;
          setPrivNextCursor(undefined);
          setPrivHasMore(false);
          notify('info', '分页游标已失效，已自动回到第一页重新加载');
          void loadPrivateRef.current(true);
          return;
        }
        const message = errorMessage(err);
        setPrivError(message);
        if (reset) {
          setPrivVoices([]);
          privNextCursorRef.current = undefined;
          setPrivNextCursor(undefined);
          setPrivHasMore(false);
        }
        notify('error', `加载私有音色失败：${message}`);
      } finally {
        if (seq === privReqSeqRef.current) {
          setPrivLoading(false);
          setPrivLoadingMore(false);
        }
      }
    },
    [privKeyword, notify]
  );

  const loadPrivateRef = useRef(loadPrivate);
  useEffect(() => {
    loadPrivateRef.current = loadPrivate;
  }, [loadPrivate]);

  useEffect(() => {
    void loadPrivate(true);
  }, [loadPrivate, privReloadTick]);

  // ---------------------------------------------------------------------------
  // Voice registration / cloning studio
  // ---------------------------------------------------------------------------
  const [voiceName, setVoiceName] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileSource, setFileSource] = useState<'upload' | 'record' | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [registerError, setRegisterError] = useState<string | null>(null);
  const [regResult, setRegResult] = useState<RegisteredVoice | null>(null);

  const [isStarting, setIsStarting] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isProcessingRecording, setIsProcessingRecording] = useState(false);
  const [recordElapsedMs, setRecordElapsedMs] = useState(0);

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const recordStartRef = useRef(0);
  const discardRecordingRef = useRef(false);
  const startingRef = useRef(false);

  // Revoke object URL for local selected audio preview
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  // Overall unmount cleanup: recorder, microphone tracks, timers
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      discardRecordingRef.current = true;
      if (timerRef.current !== null) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
      const recorder = recorderRef.current;
      if (recorder && recorder.state !== 'inactive') {
        recorder.onstop = null;
        recorder.ondataavailable = null;
        recorder.onerror = null;
        try {
          recorder.stop();
        } catch {
          // Ignore stop errors during teardown
        }
      }
      recorderRef.current = null;
      streamRef.current?.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore track cleanup errors
        }
      });
      streamRef.current = null;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  // Stop preview audio and any in-progress recording when leaving the studio tab
  useEffect(() => {
    previewSeqRef.current += 1;
    if (audioRef.current) {
      try {
        audioRef.current.pause();
      } catch {
        // Ignore pause errors
      }
    }
    setPlayingKey(null);
    if (activeTab !== 'clone' && recorderRef.current) {
      stopRecordingInternal(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  function releaseStreamTracks() {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    const stream = streamRef.current;
    streamRef.current = null;
    stream?.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // Ignore
      }
    });
  }

  function clearSelectedFile() {
    setSelectedFile(null);
    setFileSource(null);
    setPreviewUrl(null);
    setFileError(null);
  }

  function acceptSelectedFile(file: File, source: 'upload' | 'record') {
    const validation = validateAudioFile(file);
    if (validation) {
      setFileError(validation);
      notify('error', validation);
      return;
    }
    setFileError(null);
    setRegResult(null);
    setRegisterError(null);
    setSelectedFile(file);
    setFileSource(source);
    setPreviewUrl(URL.createObjectURL(file));
  }

  function openFilePicker() {
    if (submitting || isRecording || isProcessingRecording || isStarting) return;
    fileInputRef.current?.click();
  }

  function handlePickedFile(file: File | undefined | null) {
    if (!file) return;
    if (submitting) return;
    if (isRecording || isProcessingRecording || isStarting) {
      notify('info', '请先结束当前录音流程，再选择上传文件');
      return;
    }
    acceptSelectedFile(file, 'upload');
  }

  function handleFileInputChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    handlePickedFile(file);
  }

  function handleDrop(event: ReactDragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    if (submitting || isRecording || isProcessingRecording || isStarting) {
      if (isRecording || isProcessingRecording || isStarting) {
        notify('info', '请先结束当前录音流程，再拖入音频文件');
      }
      return;
    }
    const file = event.dataTransfer?.files?.[0];
    handlePickedFile(file);
  }

  function handleDropzoneKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      openFilePicker();
    }
  }

  function stopRecordingInternal(discard: boolean) {
    discardRecordingRef.current = discard;
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== 'inactive') {
      try {
        recorder.stop();
      } catch {
        releaseStreamTracks();
        setIsRecording(false);
      }
    } else {
      releaseStreamTracks();
      setIsRecording(false);
    }
  }

  async function finalizeRecording() {
    const recorder = recorderRef.current;
    recorderRef.current = null;
    releaseStreamTracks();
    setIsRecording(false);

    const discard = discardRecordingRef.current;
    discardRecordingRef.current = false;
    const chunks = chunksRef.current;
    chunksRef.current = [];

    if (discard || chunks.length === 0) return;

    setIsProcessingRecording(true);
    try {
      const mimeType = recorder?.mimeType || chunks[0]?.type || 'audio/webm';
      const recordedBlob = new Blob(chunks, { type: mimeType });
      const arrayBuffer = await recordedBlob.arrayBuffer();
      if (!mountedRef.current) return;

      const AudioCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtor) {
        throw new Error('当前浏览器不支持 AudioContext，无法转码录音');
      }

      const ctx = new AudioCtor();
      try {
        const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));
        if (!mountedRef.current) return;
        if (!audioBuffer || audioBuffer.length === 0 || audioBuffer.duration < 0.25) {
          notify('error', '录音时间太短，请至少录制 0.5 秒后再停止');
          return;
        }
        const pcm = encodeMonoPcm16(audioBuffer);
        const wavBlob = pcmToWavBlob(pcm, audioBuffer.sampleRate, 1, 16);
        const wavFile = new File([wavBlob], `recording-${Date.now()}.wav`, {
          type: 'audio/wav',
        });
        if (!mountedRef.current) return;
        acceptSelectedFile(wavFile, 'record');
      } finally {
        try {
          await ctx.close();
        } catch {
          // Ignore close errors
        }
      }
    } catch (err) {
      if (mountedRef.current) {
        const message = errorMessage(err);
        notify('error', `录音转码为 WAV 失败：${message}`);
      }
    } finally {
      if (mountedRef.current) setIsProcessingRecording(false);
    }
  }

  async function startRecording() {
    if (startingRef.current || isRecording || isProcessingRecording || submitting) return;
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      notify('error', '当前浏览器环境不支持麦克风录音（请使用 HTTPS 或 localhost 访问）');
      return;
    }
    if (typeof MediaRecorder === 'undefined') {
      notify('error', '当前浏览器不支持 MediaRecorder，请改用上传音频文件');
      return;
    }

    startingRef.current = true;
    setIsStarting(true);
    setFileError(null);

    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
        },
      });

      if (!mountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      if (recorderRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      const candidates = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/ogg;codecs=opus',
        'audio/mp4',
      ];
      let mimeType: string | undefined;
      for (const candidate of candidates) {
        if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(candidate)) {
          mimeType = candidate;
          break;
        }
      }

      let recorder: MediaRecorder;
      try {
        recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      } catch {
        recorder = new MediaRecorder(stream);
      }

      streamRef.current = stream;
      recorderRef.current = recorder;
      chunksRef.current = [];
      discardRecordingRef.current = false;

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunksRef.current.push(event.data);
        }
      };
      recorder.onerror = () => {
        notify('error', '录音过程中发生错误，请重试');
        stopRecordingInternal(true);
      };
      recorder.onstop = () => {
        void finalizeRecording();
      };

      // Pause any playing preview before capturing
      previewSeqRef.current += 1;
      if (audioRef.current) {
        try {
          audioRef.current.pause();
        } catch {
          // Ignore
        }
      }
      setPlayingKey(null);

      if (selectedFile) clearSelectedFile();
      setRegResult(null);
      setRegisterError(null);

      recordStartRef.current = performance.now();
      setRecordElapsedMs(0);
      recorder.start(100);
      setIsRecording(true);

      timerRef.current = window.setInterval(() => {
        const elapsed = performance.now() - recordStartRef.current;
        setRecordElapsedMs(Math.min(elapsed, MAX_RECORDING_MS));
        if (elapsed >= MAX_RECORDING_MS) {
          stopRecordingInternal(false);
        }
      }, 100);
    } catch (err) {
      stream?.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore
        }
      });
      streamRef.current = null;
      if (!mountedRef.current) return;
      let message = '无法启动麦克风录音';
      if (err instanceof DOMException) {
        if (err.name === 'NotAllowedError' || err.name === 'SecurityError') {
          message = '麦克风权限被拒绝，请在浏览器地址栏允许麦克风访问后重试';
        } else if (err.name === 'NotFoundError' || err.name === 'DevicesNotFoundError') {
          message = '未检测到可用的麦克风设备';
        } else if (err.name === 'NotReadableError' || err.name === 'TrackStartError') {
          message = '麦克风正被其他应用占用或硬件不可用，请关闭占用后重试';
        } else if (err.name === 'OverconstrainedError') {
          message = '当前麦克风不满足录音参数要求';
        } else if (err.message) {
          message = `麦克风错误：${err.message}`;
        }
      } else if (err instanceof Error && err.message) {
        message = err.message;
      }
      notify('error', message);
    } finally {
      startingRef.current = false;
      if (mountedRef.current) setIsStarting(false);
    }
  }

  async function handleSubmit() {
    if (!selectedFile) {
      notify('error', '请先上传音频文件或完成一段麦克风录音');
      return;
    }
    if (isRecording || isProcessingRecording || isStarting) {
      notify('info', '请等待录音处理完成后再提交');
      return;
    }
    if (submitting) return;

    setSubmitting(true);
    setRegisterError(null);
    const trimmedName = voiceName.trim();
    try {
      const res = await api.playgroundRegisterVoice(trimmedName, selectedFile);
      if (!res || !res.id) {
        throw new Error('上游未返回有效的 voice_id');
      }
      const registered: RegisteredVoice = {
        id: res.id,
        name: res.name || trimmedName || res.id,
        created_at: res.created_at,
      };
      if (!mountedRef.current) return;
      setRegResult(registered);
      setVoiceName('');
      clearSelectedFile();
      setPrivReloadTick((value) => value + 1);
      notify('success', `音色注册成功，voice_id：${res.id}`);
    } catch (err) {
      const message = errorMessage(err);
      if (!mountedRef.current) return;
      setRegisterError(message);
      notify('error', `音色注册失败：${message}`);
    } finally {
      if (mountedRef.current) setSubmitting(false);
    }
  }

  function useRegisteredVoice() {
    if (!regResult) return;
    const voice: MossVoice = {
      id: regResult.id,
      object: 'voice',
      name: regResult.name,
      voice_id: regResult.id,
      created_at: regResult.created_at,
    };
    if (onUseVoice) {
      onUseVoice(voice);
    } else {
      notify('info', `voice_id：${regResult.id}`);
    }
  }

  const activeTabMeta = TABS.find((tab) => tab.id === activeTab) || TABS[0];
  const cloneBusy = submitting || isRecording || isProcessingRecording || isStarting;
  const selectedFilePreview = previewUrl;

  return (
    <div className="space-y-5">
      {/* Header / Tabs */}
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div
          className="inline-flex w-fit max-w-full flex-wrap items-center gap-1 rounded-2xl border border-slate-800 bg-slate-900/70 p-1.5"
          role="tablist"
          aria-label="音色库功能切换"
        >
          {TABS.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium transition-all sm:text-sm ${
                  active
                    ? 'bg-gradient-to-r from-sky-500 to-cyan-400 text-slate-950 shadow-lg shadow-sky-500/20'
                    : 'text-slate-400 hover:bg-slate-800/80 hover:text-slate-200'
                }`}
              >
                <Icon className="h-4 w-4" />
                {tab.label}
              </button>
            );
          })}
        </div>
        <p className="text-xs text-slate-500">{activeTabMeta.blurb}</p>
      </div>

      {/* ===================================================================== */}
      {/* PUBLIC VOICES                                                         */}
      {/* ===================================================================== */}
      {activeTab === 'public' ? (
        <div className="space-y-4">
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-4 shadow-sm">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  type="search"
                  value={pubKeywordInput}
                  onChange={(event) => setPubKeywordInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') setPubKeyword(pubKeywordInput.trim());
                  }}
                  placeholder="搜索音色名称、标签、场景关键词..."
                  aria-label="搜索公开音色"
                  className="w-full rounded-xl border border-slate-800 bg-slate-950/80 py-2.5 pl-9 pr-9 text-sm text-slate-100 placeholder:text-slate-600 outline-none transition-colors focus:border-sky-500/60 focus:ring-1 focus:ring-sky-500/30"
                />
                {pubKeywordInput ? (
                  <button
                    type="button"
                    onClick={() => setPubKeywordInput('')}
                    aria-label="清空搜索关键词"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-500 transition hover:bg-slate-800 hover:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
              <button
                type="button"
                onClick={resetPublicFilters}
                disabled={activeFilterCount === 0 && !pubKeywordInput.trim()}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950/60 px-3.5 py-2.5 text-xs font-medium text-slate-300 transition hover:border-sky-500/40 hover:text-sky-300 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                重置筛选
                {activeFilterCount > 0 ? (
                  <span className="rounded-full bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300">
                    {activeFilterCount}
                  </span>
                ) : null}
              </button>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-7">
              <FilterSelect
                label="语言"
                value={pubFilters.language}
                options={VOICE_FILTER_LANGUAGES}
                disabled={pubLoading}
                onChange={(value) => setPubFilters((prev) => ({ ...prev, language: value }))}
              />
              <FilterSelect
                label="口音"
                value={pubFilters.accent}
                options={VOICE_FILTER_ACCENTS}
                disabled={pubLoading}
                onChange={(value) => setPubFilters((prev) => ({ ...prev, accent: value }))}
              />
              <FilterSelect
                label="性别"
                value={pubFilters.gender}
                options={VOICE_FILTER_GENDERS}
                disabled={pubLoading}
                onChange={(value) => setPubFilters((prev) => ({ ...prev, gender: value }))}
              />
              <FilterSelect
                label="年龄"
                value={pubFilters.age_range}
                options={VOICE_FILTER_AGE_RANGES}
                disabled={pubLoading}
                onChange={(value) => setPubFilters((prev) => ({ ...prev, age_range: value }))}
              />
              <FilterSelect
                label="场景"
                value={pubFilters.scene}
                options={VOICE_FILTER_SCENES}
                disabled={pubLoading}
                onChange={(value) => setPubFilters((prev) => ({ ...prev, scene: value }))}
              />
              <FilterSelect
                label="风格"
                value={pubFilters.style}
                options={VOICE_FILTER_STYLES}
                disabled={pubLoading}
                onChange={(value) => setPubFilters((prev) => ({ ...prev, style: value }))}
              />
              <FilterSelect
                label="音调"
                value={pubFilters.tone}
                options={VOICE_FILTER_TONES}
                disabled={pubLoading}
                onChange={(value) => setPubFilters((prev) => ({ ...prev, tone: value }))}
              />
            </div>
          </section>

          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-500">
            <span>
              {pubLoading ? '正在加载公开音色...' : `已加载 ${pubVoices.length} 个公开音色`}
            </span>
            {pubHasMore && pubNextCursor ? (
              <span className="text-[11px] text-slate-600">还有更多音色可继续加载</span>
            ) : null}
          </div>

          {pubError && pubVoices.length > 0 && !pubLoading ? (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-300" />
              <span className="min-w-0 flex-1">加载更多失败：{pubError}</span>
              <button
                type="button"
                onClick={() => void loadPublic(false)}
                disabled={pubLoadingMore}
                className="rounded-lg border border-rose-400/40 bg-rose-500/15 px-2.5 py-1 text-xs font-medium text-rose-100 transition hover:bg-rose-500/25 disabled:opacity-50"
              >
                重试
              </button>
            </div>
          ) : null}

          {pubLoading ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {Array.from({ length: 8 }).map((_, index) => (
                <VoiceCardSkeleton key={index} />
              ))}
            </div>
          ) : pubError && pubVoices.length === 0 ? (
            <EmptyState
              icon={AlertCircle}
              title="公开音色加载失败"
              description={pubError}
              action={
                <button
                  type="button"
                  onClick={() => void loadPublic(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  重新加载
                </button>
              }
            />
          ) : pubVoices.length === 0 ? (
            <EmptyState
              icon={Search}
              title="没有找到匹配的公开音色"
              description="尝试更换关键词或减少筛选条件，也可以重置全部筛选重新浏览。"
              action={
                <button
                  type="button"
                  onClick={resetPublicFilters}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-sky-500/40 hover:text-sky-300"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  重置筛选
                </button>
              }
            />
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                {pubVoices.map((voice, index) => (
                  <VoiceCard
                    key={`${voice.voice_id || voice.id || 'voice'}-${index}`}
                    voice={voice}
                    mode="public"
                    playingKey={playingKey}
                    copiedKey={copiedKey}
                    onTogglePreview={(key, url) => void togglePreview(key, url)}
                    onCopy={(key, text) => void handleCopy(key, text)}
                    onUse={() => onUseVoice?.(voice)}
                  />
                ))}
              </div>
              {pubHasMore && pubNextCursor ? (
                <div className="flex flex-col items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => void loadPublic(false)}
                    disabled={pubLoadingMore}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-5 py-2.5 text-xs font-medium text-slate-200 transition hover:border-sky-500/50 hover:bg-sky-500/10 hover:text-sky-200 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {pubLoadingMore ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                    加载更多
                  </button>
                </div>
              ) : (
                <p className="pt-1 text-center text-[11px] text-slate-600">
                  已加载全部匹配音色
                </p>
              )}
            </>
          )}
        </div>
      ) : null}

      {/* ===================================================================== */}
      {/* PRIVATE VOICES                                                        */}
      {/* ===================================================================== */}
      {activeTab === 'private' ? (
        <div className="space-y-4">
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-4 shadow-sm">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
                <input
                  type="search"
                  value={privKeywordInput}
                  onChange={(event) => setPrivKeywordInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') setPrivKeyword(privKeywordInput.trim());
                  }}
                  placeholder="搜索私有音色名称或 voice_id..."
                  aria-label="搜索私有音色"
                  className="w-full rounded-xl border border-slate-800 bg-slate-950/80 py-2.5 pl-9 pr-9 text-sm text-slate-100 placeholder:text-slate-600 outline-none transition-colors focus:border-sky-500/60 focus:ring-1 focus:ring-sky-500/30"
                />
                {privKeywordInput ? (
                  <button
                    type="button"
                    onClick={() => setPrivKeywordInput('')}
                    aria-label="清空搜索关键词"
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-md p-1 text-slate-500 transition hover:bg-slate-800 hover:text-slate-200"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                ) : null}
              </div>
              <button
                type="button"
                onClick={() => setPrivReloadTick((value) => value + 1)}
                disabled={privLoading}
                className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-2.5 text-xs font-medium text-slate-300 transition hover:border-sky-500/40 hover:text-sky-300 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${privLoading ? 'animate-spin' : ''}`} />
                刷新
              </button>
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
              <span className="inline-flex items-center gap-1.5">
                <Info className="h-3.5 w-3.5 text-slate-600" />
                私有音色仅用于当前账号，可随时在合成工坊中选用
              </span>
              <button
                type="button"
                onClick={() => setActiveTab('clone')}
                className="inline-flex items-center gap-1 text-sky-400 transition hover:text-sky-300"
              >
                <Mic className="h-3 w-3" />
                注册新音色
              </button>
            </div>
          </section>

          <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-500">
            <span>
              {privLoading ? '正在加载私有音色...' : `已加载 ${privVoices.length} 个私有音色`}
            </span>
            {privHasMore && privNextCursor ? (
              <span className="text-[11px] text-slate-600">还有更多私有音色可继续加载</span>
            ) : null}
          </div>

          {privError && privVoices.length > 0 && !privLoading ? (
            <div className="flex flex-wrap items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-300" />
              <span className="min-w-0 flex-1">加载更多失败：{privError}</span>
              <button
                type="button"
                onClick={() => void loadPrivate(false)}
                disabled={privLoadingMore}
                className="rounded-lg border border-rose-400/40 bg-rose-500/15 px-2.5 py-1 text-xs font-medium text-rose-100 transition hover:bg-rose-500/25 disabled:opacity-50"
              >
                重试
              </button>
            </div>
          ) : null}

          {privLoading ? (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
              {Array.from({ length: 6 }).map((_, index) => (
                <VoiceCardSkeleton key={index} />
              ))}
            </div>
          ) : privError && privVoices.length === 0 ? (
            <EmptyState
              icon={AlertCircle}
              title="私有音色加载失败"
              description={privError}
              action={
                <button
                  type="button"
                  onClick={() => setPrivReloadTick((value) => value + 1)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  重新加载
                </button>
              }
            />
          ) : privVoices.length === 0 ? (
            <EmptyState
              icon={FolderOpen}
              title={privKeywordInput.trim() ? '没有找到匹配的私有音色' : '私有音色库还是空的'}
              description={
                privKeywordInput.trim()
                  ? '尝试更换搜索关键词，或清空搜索查看全部私有音色。'
                  : '上传一段音频样本或使用麦克风现场录音，即可克隆并注册属于你的专属音色。'
              }
              action={
                <button
                  type="button"
                  onClick={() => setActiveTab('clone')}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-gradient-to-r from-sky-500 to-cyan-400 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:from-sky-400 hover:to-cyan-300"
                >
                  <Mic className="h-3.5 w-3.5" />
                  去注册音色
                </button>
              }
            />
          ) : (
            <>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
                {privVoices.map((voice, index) => (
                  <VoiceCard
                    key={`${voice.voice_id || voice.id || 'private'}-${index}`}
                    voice={voice}
                    mode="private"
                    playingKey={playingKey}
                    copiedKey={copiedKey}
                    onTogglePreview={(key, url) => void togglePreview(key, url)}
                    onCopy={(key, text) => void handleCopy(key, text)}
                    onUse={() => onUseVoice?.(voice)}
                  />
                ))}
              </div>
              {privHasMore && privNextCursor ? (
                <div className="flex flex-col items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => void loadPrivate(false)}
                    disabled={privLoadingMore}
                    className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900 px-5 py-2.5 text-xs font-medium text-slate-200 transition hover:border-sky-500/50 hover:bg-sky-500/10 hover:text-sky-200 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {privLoadingMore ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                    加载更多
                  </button>
                </div>
              ) : (
                <p className="pt-1 text-center text-[11px] text-slate-600">
                  已加载全部私有音色
                </p>
              )}
            </>
          )}
        </div>
      ) : null}

      {/* ===================================================================== */}
      {/* CLONE / REGISTER                                                      */}
      {/* ===================================================================== */}
      {activeTab === 'clone' ? (
        <div className="space-y-5">
          {/* Success result card */}
          {regResult ? (
            <section className="relative overflow-hidden rounded-2xl border border-emerald-500/40 bg-gradient-to-br from-emerald-500/15 via-slate-900 to-sky-500/10 p-5 shadow-[0_0_45px_-18px_rgba(16,185,129,0.7)]">
              <div className="flex items-start gap-3.5">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-emerald-400/40 bg-emerald-500/15 text-emerald-300">
                  <Sparkles className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold text-emerald-100">音色注册成功</h2>
                    <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
                      已保存到私有音色库
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">
                    {regResult.name ? `音色「${regResult.name}」已创建，可使用下方 voice_id 直接合成语音。` : '新音色已创建，可使用下方 voice_id 直接合成语音。'}
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-950/70 px-3 py-2.5">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                      voice_id
                    </span>
                    <code className="min-w-0 flex-1 break-all font-mono text-sm text-emerald-300">
                      {regResult.id}
                    </code>
                    <button
                      type="button"
                      onClick={() => void handleCopy('reg-result', regResult.id)}
                      className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                        copiedKey === 'reg-result'
                          ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200'
                          : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-sky-500/40 hover:text-sky-300'
                      }`}
                    >
                      {copiedKey === 'reg-result' ? (
                        <Check className="h-3.5 w-3.5" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                      {copiedKey === 'reg-result' ? '已复制' : '复制'}
                    </button>
                  </div>
                  <div className="mt-4 flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={useRegisteredVoice}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 px-4 py-2 text-xs font-semibold text-slate-950 shadow-lg shadow-sky-500/20 transition hover:from-sky-400 hover:to-cyan-300 active:scale-[0.98]"
                    >
                      <Wand2 className="h-3.5 w-3.5" />
                      去 Playground 使用此音色
                    </button>
                    <button
                      type="button"
                      onClick={() => setRegResult(null)}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900/70 px-3.5 py-2 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:text-slate-100"
                    >
                      <X className="h-3.5 w-3.5" />
                      关闭
                    </button>
                  </div>
                </div>
              </div>
            </section>
          ) : null}

          {/* Voice name */}
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-4 shadow-sm">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
              <label className="block w-full max-w-xl">
                <span className="mb-1.5 block text-xs font-medium text-slate-400">
                  音色名称 <span className="text-slate-600">（可选）</span>
                </span>
                <input
                  type="text"
                  value={voiceName}
                  onChange={(event) => setVoiceName(event.target.value)}
                  maxLength={64}
                  disabled={submitting}
                  placeholder="例如：我的旁白音色 / 温柔女声"
                  className="w-full rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-600 outline-none transition-colors focus:border-sky-500/60 focus:ring-1 focus:ring-sky-500/30 disabled:cursor-not-allowed disabled:opacity-60"
                />
              </label>
              <p className="text-[11px] leading-relaxed text-slate-500 lg:max-w-xs">
                提交后将在 MOSS 生成唯一{' '}
                <code className="font-mono text-slate-400">voice_id</code>
                ，并自动刷新到私有音色库中。
              </p>
            </div>
          </section>

          {/* Options A & B */}
          <div className="grid gap-4 lg:grid-cols-2">
            {/* Option A: Upload */}
            <section className="flex flex-col rounded-xl border border-slate-800 bg-slate-900 p-4 shadow-sm">
              <header className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-sky-500/30 bg-sky-500/15 text-sky-300">
                  <Upload className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-slate-100">选项 A · 上传音频文件</h3>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    支持 .wav / .mp3 / .m4a / .flac，单个文件不超过 10 MB
                  </p>
                </div>
              </header>

              <input
                ref={fileInputRef}
                type="file"
                accept=".wav,.mp3,.m4a,.flac,audio/wav,audio/mpeg,audio/mp4,audio/x-m4a,audio/flac,audio/x-flac"
                className="sr-only"
                onChange={handleFileInputChange}
                disabled={cloneBusy}
                aria-label="选择音频文件"
              />

              <div
                role="button"
                tabIndex={0}
                aria-label="上传音频文件"
                aria-disabled={cloneBusy}
                onClick={openFilePicker}
                onKeyDown={handleDropzoneKeyDown}
                onDragEnter={(event) => {
                  event.preventDefault();
                  if (cloneBusy) return;
                  setDragging(true);
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  if (cloneBusy) return;
                  setDragging(true);
                }}
                onDragLeave={(event) => {
                  const next = event.relatedTarget as Node | null;
                  if (next && event.currentTarget.contains(next)) return;
                  setDragging(false);
                }}
                onDrop={handleDrop}
                className={`mt-4 flex flex-1 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors ${
                  cloneBusy
                    ? 'cursor-not-allowed border-slate-800 bg-slate-950/30 opacity-60'
                    : dragging
                      ? 'border-sky-400 bg-sky-500/10'
                      : 'border-slate-700/80 bg-slate-950/40 hover:border-sky-500/50 hover:bg-slate-950/70'
                }`}
              >
                <span
                  className={`flex h-12 w-12 items-center justify-center rounded-2xl border transition-colors ${
                    dragging
                      ? 'border-sky-400/60 bg-sky-500/20 text-sky-300'
                      : 'border-slate-700 bg-slate-900 text-slate-400'
                  }`}
                >
                  <Upload className="h-5 w-5" />
                </span>
                <p className="mt-3 text-xs font-medium text-slate-200">
                  {dragging ? '松开鼠标即可选择该音频文件' : '拖拽音频文件到此处，或点击选择'}
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  WAV / MP3 / M4A / FLAC · 最大 10 MB
                </p>
                {selectedFile && fileSource === 'upload' ? (
                  <span className="mt-3 inline-flex items-center gap-1 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-0.5 text-[10px] font-medium text-sky-300">
                    <Check className="h-3 w-3" />
                    已选择本地上传文件
                  </span>
                ) : null}
              </div>

              {fileError ? (
                <p className="mt-2 flex items-start gap-1.5 text-[11px] text-rose-300">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{fileError}</span>
                </p>
              ) : null}
            </section>

            {/* Option B: Microphone recording */}
            <section className="flex flex-col rounded-xl border border-slate-800 bg-slate-900 p-4 shadow-sm">
              <header className="flex items-start gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-rose-500/30 bg-rose-500/15 text-rose-300">
                  <Mic className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <h3 className="text-sm font-semibold text-slate-100">选项 B · 浏览器麦克风实时录音</h3>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    最长 30 秒，自动转码为单声道 16-bit PCM WAV
                  </p>
                </div>
              </header>

              <div className="mt-4 flex flex-1 flex-col items-center justify-center rounded-xl border border-slate-800/80 bg-slate-950/40 px-4 py-6">
                {isRecording ? (
                  <>
                    <div className="flex items-center gap-2 text-xs font-medium text-rose-300">
                      <span className="relative flex h-2.5 w-2.5">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-rose-400 opacity-70" />
                        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-rose-500" />
                      </span>
                      录音中 · 最长 30 秒
                    </div>
                    <div className="mt-3 font-mono text-3xl font-semibold tabular-nums tracking-tight text-slate-100">
                      {formatElapsed(recordElapsedMs)}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-slate-500">/ 00:30.0</div>
                    <div className="mt-4 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-rose-500 to-amber-400 transition-[width] duration-100 ease-linear"
                        style={{
                          width: `${Math.min(100, (recordElapsedMs / MAX_RECORDING_MS) * 100)}%`,
                        }}
                      />
                    </div>
                    <div className="mt-4 flex h-8 items-end gap-1" aria-hidden="true">
                      {RECORDING_BARS.map((height, index) => (
                        <span
                          key={index}
                          className="w-1.5 animate-pulse rounded-full bg-rose-400/80"
                          style={{ height: `${height}%`, animationDelay: `${index * 90}ms` }}
                        />
                      ))}
                    </div>
                    <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => stopRecordingInternal(false)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-rose-500 px-4 py-2 text-xs font-semibold text-white shadow-lg shadow-rose-500/25 transition hover:bg-rose-400 active:scale-[0.98]"
                      >
                        <Square className="h-3.5 w-3.5 fill-current" />
                        停止并转为 WAV
                      </button>
                      <button
                        type="button"
                        onClick={() => stopRecordingInternal(true)}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900/70 px-3.5 py-2 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:text-slate-100"
                      >
                        取消
                      </button>
                    </div>
                  </>
                ) : isProcessingRecording || isStarting ? (
                  <div className="flex flex-col items-center gap-3 py-6 text-center">
                    <Loader2 className="h-6 w-6 animate-spin text-sky-400" />
                    <p className="text-xs text-slate-300">
                      {isStarting
                        ? '正在请求麦克风权限，请在浏览器提示中允许访问...'
                        : '正在将录音解码并转码为单声道 16-bit PCM WAV...'}
                    </p>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => void startRecording()}
                      disabled={submitting}
                      aria-label="开始录音"
                      className="group flex h-20 w-20 items-center justify-center rounded-full border-4 border-rose-500/30 bg-gradient-to-br from-rose-500/20 to-rose-500/5 text-rose-300 transition hover:border-rose-400/60 hover:from-rose-500/30 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Mic className="h-7 w-7 transition-transform group-hover:scale-110" />
                    </button>
                    <p className="mt-4 text-xs font-medium text-slate-200">点击麦克风开始录音</p>
                    <p className="mt-1 text-center text-[11px] text-slate-500">
                      录音达到 30 秒上限将自动停止并转码为 .wav
                    </p>
                    {selectedFile && fileSource === 'record' ? (
                      <span className="mt-3 inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[10px] font-medium text-emerald-300">
                        <Check className="h-3 w-3" />
                        已生成录音 WAV 文件
                      </span>
                    ) : null}
                  </>
                )}
              </div>
            </section>
          </div>

          {/* Current audio material + submit */}
          <section className="rounded-xl border border-slate-800 bg-slate-900 p-4 shadow-sm">
            {selectedFile ? (
              <div className="rounded-xl border border-sky-500/25 bg-slate-950/50 p-3">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-sky-500/25 bg-sky-500/15 text-sky-300">
                    <FileAudio className="h-5 w-5" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 truncate text-sm font-medium text-slate-100">
                        {selectedFile.name}
                      </span>
                      <span className="shrink-0 rounded-full border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] text-slate-400">
                        {fileSource === 'record' ? '麦克风录音' : '本地上传'}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      {formatBytes(selectedFile.size)} ·{' '}
                      {fileSource === 'record' ? '单声道 16-bit PCM WAV' : selectedFile.type || '音频文件'}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={clearSelectedFile}
                    disabled={cloneBusy}
                    aria-label="移除已选音频"
                    title="移除已选音频"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-800 bg-slate-900 text-slate-400 transition hover:border-rose-500/40 hover:text-rose-300 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                {selectedFilePreview ? (
                  <audio
                    key={selectedFilePreview}
                    controls
                    src={selectedFilePreview}
                    className="mt-3 w-full rounded-lg"
                  />
                ) : null}
              </div>
            ) : (
              <div className="flex items-center gap-2 rounded-xl border border-dashed border-slate-800 bg-slate-950/30 px-4 py-4 text-xs text-slate-500">
                <Info className="h-4 w-4 shrink-0 text-slate-600" />
                尚未选择音频素材 — 请上传文件或完成一段麦克风录音（≤ 10 MB）。
              </div>
            )}

            {registerError ? (
              <div className="mt-3 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
                <span className="min-w-0 flex-1">注册失败：{registerError}</span>
              </div>
            ) : null}

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-[11px] leading-relaxed text-slate-500">
                提交后将调用 MOSS{' '}
                <code className="font-mono text-slate-400">POST /v1/audio/voices</code>{' '}
                创建私有音色，成功后自动刷新私有音色库。
              </p>
              <button
                type="button"
                onClick={() => void handleSubmit()}
                disabled={!selectedFile || cloneBusy}
                className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 px-5 py-2.5 text-sm font-semibold text-slate-950 shadow-lg shadow-sky-500/20 transition hover:from-sky-400 hover:to-cyan-300 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
              >
                {submitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    正在注册音色...
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    注册音色
                  </>
                )}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}

export default VoicesPage;
