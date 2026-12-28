import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  History,
  Loader2,
  Mic,
  Plus,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Users,
} from 'lucide-react';
import type { MossAudioTaskResponse, MossUsage, MossVoice } from '@shared/types';
import {
  AUDIO_RESPONSE_FORMATS,
  MOSS_TTS_MODELS,
  MOSS_TTSD_MODELS,
  MOSS_VOICE_DESIGN_MODELS,
  TTS_LANGUAGES_V15,
  TTS_LANGUAGES_V2,
  VOICE_DESIGN_SAMPLE_RATES,
} from '@shared/moss-catalog';
import { api, ApiError } from '../lib/api';
import type { SpeechResult } from '../lib/api';
import { formatBytes, formatDateTime, formatLatency, formatNumber } from '../lib/format';
import { AudioPlayer } from '../components/AudioPlayer';
import { VoicePickerModal } from '../components/VoicePickerModal';

type TabKey = 'single' | 'dialogue' | 'design';
type SingleMode = 'sync_audio' | 'sync_url' | 'stream_sse' | 'stream_pcm' | 'async';
type DialogueDelivery = 'audio' | 'url' | 'async';
type NoticeType = 'success' | 'error' | 'info';

interface HistoryItem {
  id: string;
  mode: 'single' | 'dialogue' | 'design';
  modeLabel: string;
  model: string;
  summary: string;
  timestamp: number;
  latencyMs: number;
  usage?: MossUsage;
  src: string;
  format: string;
  remoteUrl?: string;
  fileName: string;
  owned: boolean;
}

interface SpeakerRow {
  key: string;
  id: string;
  label: string;
  voiceId: string;
  voiceName: string;
}

interface SegmentRow {
  key: string;
  speaker: string;
  text: string;
}

interface VoicePickerTarget {
  kind: 'single' | 'speaker';
  index?: number;
}

interface StreamProgress {
  chunks: number;
  bytes: number;
  ttfbMs?: number;
  usage?: MossUsage;
}

interface TaskProgress {
  id: string;
  status: string;
  attempt: number;
  retryAfter?: number;
}

const SINGLE_MODES: Array<{ value: SingleMode; label: string; desc: string; streaming: boolean }> = [
  {
    value: 'sync_audio',
    label: '同步二进制音频 (sync_audio)',
    desc: '默认模式：直接返回音频二进制，响应最快。',
    streaming: false,
  },
  {
    value: 'sync_url',
    label: '同步返回 URL + Usage (sync_url)',
    desc: '返回音频 URL 与详细用量统计，适合大文件与跨端分享。',
    streaming: false,
  },
  {
    value: 'stream_sse',
    label: 'SSE 流式 + Token 用量 (stream_sse)',
    desc: '通过 SSE 事件流增量返回 PCM 音频，实时展示进度与 Token 用量，自动强制 response_format=pcm。',
    streaming: true,
  },
  {
    value: 'stream_pcm',
    label: '原始 PCM 字节流 (stream_pcm)',
    desc: '直接读取原始 PCM 字节流并封装为可播放 WAV，自动强制 response_format=pcm。',
    streaming: true,
  },
  {
    value: 'async',
    label: '异步任务 — 自动轮询 (async)',
    desc: '提交异步任务后自动轮询任务状态，直到 SUCCESS / FAILED 并展示结果音频。',
    streaming: false,
  },
];

const SINGLE_SAMPLE_ZH =
  '欢迎使用 MOSS 语音合成服务。今天天气晴朗，适合出门散步，也适合用声音记录生活中的美好瞬间。';
const SINGLE_SAMPLE_EN =
  'Hello, and welcome to MOSS Text to Speech. This demo shows natural, expressive speech synthesis in English.';
const SINGLE_SAMPLE_POLYPHONE = '请到 yin2 hang2 办理业务。';

const DESIGN_PRESETS = [
  '温柔自然略带微笑的年轻女声',
  '沉稳有磁性的纪录片男旁白',
  '活泼清亮的二次元少女音',
  '专业干练的新闻播音员',
];

const cardCls =
  'rounded-2xl border border-slate-800/80 bg-slate-900/60 p-4 shadow-[inset_0_1px_0_0_rgba(255,255,255,0.03)] sm:p-5';
const inputCls =
  'w-full rounded-lg border border-slate-700/80 bg-slate-950/70 px-3 py-2 text-sm text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-sky-500/70 focus:ring-2 focus:ring-sky-500/20 disabled:cursor-not-allowed disabled:opacity-50';
const labelCls = 'mb-1.5 block text-xs font-medium tracking-wide text-slate-400';
const btnPrimary =
  'inline-flex items-center justify-center gap-2 rounded-lg bg-sky-500 px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-sky-950/40 transition hover:bg-sky-400 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-300/70 disabled:cursor-not-allowed disabled:opacity-50';
const btnSecondary =
  'inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800/70 px-3 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50 disabled:cursor-not-allowed disabled:opacity-50';
const btnChip =
  'rounded-full border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-300 transition hover:border-sky-600/70 hover:text-sky-300 disabled:cursor-not-allowed disabled:opacity-40';
const btnIcon =
  'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-slate-700 bg-slate-900 text-slate-300 transition hover:border-slate-600 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50 disabled:cursor-not-allowed disabled:opacity-35';

const badgeTone: Record<string, string> = {
  slate: 'border-slate-700/80 bg-slate-800/60 text-slate-300',
  sky: 'border-sky-500/30 bg-sky-500/10 text-sky-300',
  emerald: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  amber: 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  violet: 'border-violet-500/30 bg-violet-500/10 text-violet-300',
};

let uidCounter = 0;
function nextId(prefix: string): string {
  uidCounter += 1;
  return `${prefix}_${uidCounter}`;
}

function delay(ms: number): Promise<void> {
  return new Promise<void>((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function getResultSrc(result: SpeechResult | null): string | undefined {
  if (!result) return undefined;
  return result.audioUrl || result.remoteUrl || undefined;
}

function numOrDash(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return formatNumber(value);
}

function taskStatusLabel(status: string): string {
  switch (status) {
    case 'PENDING':
      return '排队中';
    case 'PROCESSING':
      return '处理中';
    case 'SUCCESS':
      return '已完成';
    case 'FAILED':
      return '失败';
    default:
      return status || '未知';
  }
}

async function pollAsyncTask(
  initial: SpeechResult,
  expectedFormat: string,
  tokenRef: { current: number },
  token: number,
  startedAt: number,
  onUpdate: (task: MossAudioTaskResponse, attempt: number) => void
): Promise<SpeechResult> {
  const rawId = initial.rawJson?.id;
  const taskId = initial.taskId || (typeof rawId === 'string' && rawId ? rawId : '');
  if (!taskId) {
    throw new Error('异步任务未返回任务 ID');
  }
  let attempt = 0;
  for (;;) {
    if (token !== tokenRef.current) throw new Error('任务轮询已取消');
    const task = await api.playgroundTaskStatus(taskId);
    attempt += 1;
    if (token !== tokenRef.current) throw new Error('任务轮询已取消');
    onUpdate(task, attempt);

    if (task.status === 'SUCCESS') {
      if (!task.url) throw new Error('异步任务已完成，但未返回音频 URL');
      return {
        ...initial,
        audioUrl: task.url,
        remoteUrl: task.url,
        audioBlob: undefined,
        contentType: task.content_type || initial.contentType || 'audio/mpeg',
        format: task.response_format || expectedFormat,
        usage: task.usage || initial.usage,
        taskId,
        status: task.status,
        voiceId: task.voice_id || initial.voiceId,
        latencyMs: Math.round(performance.now() - startedAt),
      };
    }

    if (task.status === 'FAILED') {
      const message =
        task.error?.message ||
        task.error?.error_msg ||
        (task.error?.code ? `异步任务失败 (${task.error.code})` : '异步任务执行失败');
      throw new Error(message);
    }

    const retryAfter = Number(task.retry_after);
    const waitMs =
      Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(Math.max(retryAfter * 1000, 800), 5000)
        : 1500;
    await delay(waitMs);
  }
}

function Badge({
  children,
  tone = 'slate',
}: {
  children: ReactNode;
  tone?: keyof typeof badgeTone;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-medium tracking-wide ${badgeTone[tone] ?? badgeTone.slate}`}
    >
      {children}
    </span>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-lg border border-slate-800/80 bg-slate-950/50 px-3 py-2">
      <div className="text-[10px] uppercase tracking-wider text-slate-500">{label}</div>
      <div className="mt-0.5 truncate font-mono text-sm text-slate-200" title={value}>
        {value}
      </div>
    </div>
  );
}

function NoticeBanner({ type, message }: { type: NoticeType; message: string }) {
  const cls =
    type === 'error'
      ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
      : type === 'success'
        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200'
        : 'border-sky-500/40 bg-sky-500/10 text-sky-200';
  return (
    <div className={`rounded-lg border px-3 py-2 text-sm ${cls}`} role="status">
      {message}
    </div>
  );
}

export function PlaygroundPage({
  initialVoice,
  onNotify,
}: {
  initialVoice?: MossVoice | null;
  onNotify?: (type: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [activeTab, setActiveTab] = useState<TabKey>('single');
  const [pickerTarget, setPickerTarget] = useState<VoicePickerTarget | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [localNotice, setLocalNotice] = useState<{ type: NoticeType; msg: string } | null>(null);

  // ---------- Single-voice TTS state ----------
  const [singleModel, setSingleModel] = useState<string>(
    () => MOSS_TTS_MODELS[0]?.id ?? 'moss-tts-2.0-flash-preview'
  );
  const [singleVoiceId, setSingleVoiceId] = useState<string>(() =>
    initialVoice ? initialVoice.voice_id || initialVoice.id : ''
  );
  const [singleVoiceName, setSingleVoiceName] = useState<string>(() =>
    initialVoice ? initialVoice.name || initialVoice.voice_name || '' : ''
  );
  const [singleLanguage, setSingleLanguage] = useState<string>('');
  const [singleText, setSingleText] = useState<string>('');
  const [singleMode, setSingleMode] = useState<SingleMode>('sync_audio');
  const [singleFormat, setSingleFormat] = useState<string>('mp3');
  const [singleAdvancedOpen, setSingleAdvancedOpen] = useState<boolean>(false);
  const [singleExpectedDuration, setSingleExpectedDuration] = useState<string>('');
  const [singleAigcEnabled, setSingleAigcEnabled] = useState<boolean>(false);
  const [singlePropagator, setSinglePropagator] = useState<string>('');
  const [singlePropagateId, setSinglePropagateId] = useState<string>('');
  const [singleLoading, setSingleLoading] = useState<boolean>(false);
  const [singleError, setSingleError] = useState<string | null>(null);
  const [singleProgress, setSingleProgress] = useState<StreamProgress | null>(null);
  const [singleTask, setSingleTask] = useState<TaskProgress | null>(null);
  const [singleResult, setSingleResult] = useState<SpeechResult | null>(null);
  const [singleResultChars, setSingleResultChars] = useState<number>(0);

  // ---------- Multi-speaker dialogue state ----------
  const [dialogueModel, setDialogueModel] = useState<string>(
    () => MOSS_TTSD_MODELS[0]?.id ?? 'moss-ttsd-1.0'
  );
  const [speakers, setSpeakers] = useState<SpeakerRow[]>(() => [
    { key: nextId('spk'), id: 'speaker_a', label: '', voiceId: '', voiceName: '' },
    { key: nextId('spk'), id: 'speaker_b', label: '', voiceId: '', voiceName: '' },
  ]);
  const [segments, setSegments] = useState<SegmentRow[]>(() => [
    { key: nextId('seg'), speaker: 'speaker_a', text: '' },
    { key: nextId('seg'), speaker: 'speaker_b', text: '' },
  ]);
  const [dialogueFormat, setDialogueFormat] = useState<string>('mp3');
  const [dialogueDelivery, setDialogueDelivery] = useState<DialogueDelivery>('audio');
  const [dialogueLoading, setDialogueLoading] = useState<boolean>(false);
  const [dialogueError, setDialogueError] = useState<string | null>(null);
  const [dialogueTask, setDialogueTask] = useState<TaskProgress | null>(null);
  const [dialogueResult, setDialogueResult] = useState<SpeechResult | null>(null);

  // ---------- Voice design state ----------
  const [designModel, setDesignModel] = useState<string>(
    () => MOSS_VOICE_DESIGN_MODELS[0]?.id ?? 'moss-voice-design-2.0'
  );
  const [designInstruction, setDesignInstruction] = useState<string>('');
  const [designInput, setDesignInput] = useState<string>(
    '欢迎使用 MOSS 音色设计。这是一段用于试听生成音色的示例文本。'
  );
  const [designSampleRate, setDesignSampleRate] = useState<number>(48000);
  const [designFormat, setDesignFormat] = useState<string>('wav');
  const [designCreateVoice, setDesignCreateVoice] = useState<boolean>(false);
  const [designLoading, setDesignLoading] = useState<boolean>(false);
  const [designError, setDesignError] = useState<string | null>(null);
  const [designResult, setDesignResult] = useState<SpeechResult | null>(null);

  // ---------- Refs & lifecycle ----------
  const singleTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const ownedUrlsRef = useRef<Set<string>>(new Set());
  const activeUrlsRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef<boolean>(true);
  const singlePollTokenRef = useRef<number>(0);
  const dialoguePollTokenRef = useRef<number>(0);
  const noticeTimerRef = useRef<number | null>(null);

  const singleModelOpt = useMemo(
    () => MOSS_TTS_MODELS.find((m) => m.id === singleModel) ?? MOSS_TTS_MODELS[0],
    [singleModel]
  );
  const dialogueModelOpt = useMemo(
    () => MOSS_TTSD_MODELS.find((m) => m.id === dialogueModel) ?? MOSS_TTSD_MODELS[0],
    [dialogueModel]
  );
  const designModelOpt = useMemo(
    () => MOSS_VOICE_DESIGN_MODELS.find((m) => m.id === designModel) ?? MOSS_VOICE_DESIGN_MODELS[0],
    [designModel]
  );

  const singleIsStreaming = singleMode === 'stream_sse' || singleMode === 'stream_pcm';
  const singleEffectiveFormat = singleIsStreaming ? 'pcm' : singleFormat;
  const singleLanguages = singleModelOpt.supportsLanguage
    ? singleModelOpt.id.includes('1.5')
      ? TTS_LANGUAGES_V15
      : TTS_LANGUAGES_V2
    : [];

  const notify = (type: NoticeType, msg: string) => {
    if (onNotify) {
      onNotify(type, msg);
      return;
    }
    setLocalNotice({ type, msg });
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) setLocalNotice(null);
      noticeTimerRef.current = null;
    }, 4000);
  };

  // Sync external initialVoice selection (e.g. passed from Voices page)
  useEffect(() => {
    if (!initialVoice) return;
    const vid = initialVoice.voice_id || initialVoice.id;
    setSingleVoiceId(vid);
    setSingleVoiceName(initialVoice.name || initialVoice.voice_name || vid);
  }, [initialVoice]);

  // Adjust language / streaming mode whenever the single-voice model changes
  useEffect(() => {
    if (!singleModelOpt.supportsLanguage) {
      setSingleLanguage('');
    } else {
      const langs = singleModelOpt.id.includes('1.5') ? TTS_LANGUAGES_V15 : TTS_LANGUAGES_V2;
      setSingleLanguage((prev) => (langs.some((l) => l.value === prev) ? prev : ''));
    }
    if (!singleModelOpt.supportsStream) {
      setSingleMode((prev) => (prev === 'stream_sse' || prev === 'stream_pcm' ? 'sync_audio' : prev));
    }
  }, [singleModelOpt]);

  // Track active result blob URLs so eviction never revokes a currently visible result
  useEffect(() => {
    const next = new Set<string>();
    const add = (res: SpeechResult | null) => {
      if (res?.audioBlob && res.audioUrl) next.add(res.audioUrl);
    };
    add(singleResult);
    add(dialogueResult);
    add(designResult);
    activeUrlsRef.current = next;
  }, [singleResult, dialogueResult, designResult]);

  // Unmount cleanup: cancel polling & revoke every owned object URL
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      singlePollTokenRef.current += 1;
      dialoguePollTokenRef.current += 1;
      for (const url of ownedUrlsRef.current) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore
        }
      }
      ownedUrlsRef.current.clear();
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
        noticeTimerRef.current = null;
      }
    };
  }, []);

  const addHistory = (item: Omit<HistoryItem, 'id' | 'timestamp'>) => {
    if (!item.src) return;
    const entry: HistoryItem = {
      ...item,
      id: nextId('hist'),
      timestamp: Date.now(),
    };
    if (entry.owned) ownedUrlsRef.current.add(entry.src);
    setHistory((prev) => {
      const next = [entry, ...prev];
      const evicted = next.splice(20);
      for (const old of evicted) {
        if (old.owned && old.src && !activeUrlsRef.current.has(old.src)) {
          try {
            URL.revokeObjectURL(old.src);
          } catch {
            // ignore
          }
          ownedUrlsRef.current.delete(old.src);
        }
      }
      return next;
    });
  };

  const clearHistory = () => {
    for (const url of ownedUrlsRef.current) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore
      }
    }
    ownedUrlsRef.current.clear();
    setHistory([]);
    setSingleResult(null);
    setDialogueResult(null);
    setDesignResult(null);
  };

  const handleCopy = async (text: string, key: string, successMsg: string) => {
    if (!text) return;
    const ok = await copyText(text);
    if (!mountedRef.current) return;
    if (ok) {
      setCopiedKey(key);
      notify('success', successMsg);
      window.setTimeout(() => {
        if (mountedRef.current) {
          setCopiedKey((prev) => (prev === key ? null : prev));
        }
      }, 1600);
    } else {
      notify('error', '复制失败，请手动选择并复制');
    }
  };

  const handleVoiceSelected = (voice: MossVoice) => {
    const vid = voice.voice_id || voice.id;
    const vname = voice.name || voice.voice_name || vid;
    if (pickerTarget?.kind === 'single') {
      setSingleVoiceId(vid);
      setSingleVoiceName(vname);
    } else if (pickerTarget?.kind === 'speaker' && typeof pickerTarget.index === 'number') {
      const targetIndex = pickerTarget.index;
      setSpeakers((prev) =>
        prev.map((sp, idx) =>
          idx === targetIndex ? { ...sp, voiceId: vid, voiceName: vname } : sp
        )
      );
    }
    setPickerTarget(null);
  };

  const pickerSelectedVoiceId = (() => {
    if (!pickerTarget) return undefined;
    if (pickerTarget.kind === 'single') return singleVoiceId || undefined;
    if (typeof pickerTarget.index === 'number') {
      return speakers[pickerTarget.index]?.voiceId || undefined;
    }
    return undefined;
  })();

  const insertIntoText = (snippet: string) => {
    const ta = singleTextareaRef.current;
    if (!ta) {
      setSingleText((prev) => prev + snippet);
      return;
    }
    const start = ta.selectionStart ?? singleText.length;
    const end = ta.selectionEnd ?? singleText.length;
    setSingleText((prev) => prev.slice(0, start) + snippet + prev.slice(end));
    window.requestAnimationFrame(() => {
      const pos = start + snippet.length;
      ta.focus();
      ta.setSelectionRange(pos, pos);
    });
  };

  // ---------- Single-voice synthesis ----------
  const handleSingleSynthesize = async () => {
    if (singleLoading) return;
    const text = singleText.trim();
    if (!text) {
      notify('error', '请输入要合成的文本');
      return;
    }
    const voiceId = singleVoiceId.trim();
    if (!voiceId) {
      notify('error', '请输入或选择一个音色 ID');
      return;
    }
    const modelAtStart = singleModel;
    const modeAtStart = singleMode;
    const streamingAtStart = modeAtStart === 'stream_sse' || modeAtStart === 'stream_pcm';
    const formatAtStart = streamingAtStart ? 'pcm' : singleFormat;
    const charsAtStart = text.length;
    const payload: Record<string, unknown> = {
      model: modelAtStart,
      input: text,
      voice_id: voiceId,
      response_format: formatAtStart,
    };
    if (streamingAtStart) {
      payload.stream = true;
      payload.stream_format = modeAtStart === 'stream_sse' ? 'sse' : 'audio';
    } else if (modeAtStart === 'async') {
      payload.async = true;
    } else {
      payload.delivery_method = modeAtStart === 'sync_url' ? 'url' : 'audio';
    }
    if (singleModelOpt.supportsLanguage && singleLanguage) {
      payload.language = singleLanguage;
    }
    if (singleModelOpt.supportsExpectedDuration && singleExpectedDuration.trim()) {
      const duration = Number(singleExpectedDuration);
      if (Number.isFinite(duration) && duration > 0) {
        payload.expected_duration_sec = duration;
      }
    }
    if (singleAigcEnabled) {
      payload.aigc_metadata = {
        enabled: true,
        content_propagator: singlePropagator.trim(),
        propagate_id: singlePropagateId.trim(),
      };
    }

    const token = singlePollTokenRef.current + 1;
    singlePollTokenRef.current = token;
    setSingleLoading(true);
    setSingleError(null);
    setSingleResult(null);
    setSingleResultChars(charsAtStart);
    setSingleProgress(null);
    setSingleTask(null);
    const startedAt = performance.now();

    try {
      let result = await api.playgroundSpeech(payload, (info) => {
        if (!mountedRef.current || token !== singlePollTokenRef.current) return;
        setSingleProgress(info);
      });
      if (!mountedRef.current || token !== singlePollTokenRef.current) return;

      if (modeAtStart === 'async') {
        const rawId = result.rawJson?.id;
        const taskId = result.taskId || (typeof rawId === 'string' ? rawId : '');
        if (taskId) {
          setSingleTask({
            id: taskId,
            status: result.status || 'PENDING',
            attempt: 0,
          });
        }
        result = await pollAsyncTask(
          result,
          formatAtStart,
          singlePollTokenRef,
          token,
          startedAt,
          (task, attempt) => {
            if (!mountedRef.current || token !== singlePollTokenRef.current) return;
            setSingleTask({
              id: task.id,
              status: task.status,
              attempt,
              retryAfter: task.retry_after,
            });
          }
        );
      }
      if (!mountedRef.current || token !== singlePollTokenRef.current) return;

      setSingleResult(result);
      const src = getResultSrc(result);
      if (src) {
        const voiceLabel = singleVoiceName || voiceId;
        addHistory({
          mode: 'single',
          modeLabel: '单人语音',
          model: modelAtStart,
          summary: `${voiceLabel} · ${text.slice(0, 46)}${text.length > 46 ? '…' : ''}`,
          latencyMs: result.latencyMs,
          usage: result.usage,
          src,
          owned: Boolean(result.audioBlob && result.audioUrl),
          format: result.format || formatAtStart,
          remoteUrl: result.remoteUrl,
          fileName: `moss-tts-${Date.now()}.${result.format || formatAtStart}`,
        });
      }
      notify('success', `合成完成，耗时 ${formatLatency(result.latencyMs)}`);
    } catch (err) {
      if (!mountedRef.current || token !== singlePollTokenRef.current) return;
      const message =
        err instanceof ApiError ? err.message : err instanceof Error ? err.message : '语音合成失败';
      if (message === '任务轮询已取消') return;
      setSingleError(message);
      notify('error', message);
    } finally {
      if (mountedRef.current && token === singlePollTokenRef.current) {
        setSingleLoading(false);
        setSingleProgress(null);
      }
    }
  };

  // ---------- Dialogue synthesis ----------
  const addSpeaker = () => {
    setSpeakers((prev) => {
      const existing = new Set(prev.map((s) => s.id));
      let idx = prev.length;
      let candidate = `speaker_${String.fromCharCode(97 + (idx % 26))}`;
      while (existing.has(candidate)) {
        idx += 1;
        candidate = `speaker_${String.fromCharCode(97 + (idx % 26))}`;
      }
      return [...prev, { key: nextId('spk'), id: candidate, label: '', voiceId: '', voiceName: '' }];
    });
  };

  const removeSpeaker = (index: number) => {
    if (speakers.length <= 1) return;
    const removed = speakers[index];
    if (!removed) return;
    const remaining = speakers.filter((_, i) => i !== index);
    setSpeakers(remaining);
    const fallback = remaining[0]?.id || '';
    setSegments((prev) =>
      prev.map((seg) => (seg.speaker === removed.id ? { ...seg, speaker: fallback } : seg))
    );
  };

  const updateSpeakerId = (index: number, value: string) => {
    const oldId = speakers[index]?.id;
    setSpeakers((prev) => prev.map((sp, i) => (i === index ? { ...sp, id: value } : sp)));
    if (oldId && oldId !== value) {
      setSegments((prev) =>
        prev.map((seg) => (seg.speaker === oldId ? { ...seg, speaker: value } : seg))
      );
    }
  };

  const addSegment = () => {
    setSegments((prev) => [
      ...prev,
      { key: nextId('seg'), speaker: speakers[0]?.id || 'speaker_a', text: '' },
    ]);
  };

  const removeSegment = (index: number) => {
    if (segments.length <= 1) return;
    setSegments((prev) => prev.filter((_, i) => i !== index));
  };

  const moveSegment = (index: number, direction: -1 | 1) => {
    setSegments((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [item] = next.splice(index, 1);
      if (!item) return prev;
      next.splice(target, 0, item);
      return next;
    });
  };

  const fillPodcastScript = () => {
    const a = speakers[0]?.id || 'speaker_a';
    const b = speakers[1]?.id || speakers[0]?.id || 'speaker_b';
    setSegments([
      {
        key: nextId('seg'),
        speaker: a,
        text: '欢迎收听本期节目！今天想和大家聊聊，语音合成技术正在如何改变我们的日常体验。',
      },
      {
        key: nextId('seg'),
        speaker: b,
        text: '是啊，从有声书到智能客服，再到短视频配音，自然流畅的声音越来越重要了。',
      },
      {
        key: nextId('seg'),
        speaker: a,
        text: '没错，尤其是多角色对话场景，不同角色的音色和语气配合起来，听起来就像真人在聊天。',
      },
      {
        key: nextId('seg'),
        speaker: b,
        text: '那我们就用一段真实的对话，来感受一下 MOSS TTSD 的效果吧。',
      },
    ]);
  };

  const handleDialogueSynthesize = async () => {
    if (dialogueLoading) return;
    const cleanedSpeakers = speakers.map((sp) => ({
      id: sp.id.trim(),
      voiceId: sp.voiceId.trim(),
    }));
    if (cleanedSpeakers.length === 0) {
      notify('error', '请至少添加一个说话人');
      return;
    }
    const seenIds = new Set<string>();
    for (const sp of cleanedSpeakers) {
      if (!sp.id) {
        notify('error', '说话人 ID 不能为空');
        return;
      }
      if (seenIds.has(sp.id)) {
        notify('error', `说话人 ID 重复：${sp.id}`);
        return;
      }
      seenIds.add(sp.id);
      if (!sp.voiceId) {
        notify('error', `请为 ${sp.id} 选择或填写音色 ID`);
        return;
      }
    }
    const cleanedSegments = segments
      .map((seg) => ({ speaker: seg.speaker, text: seg.text.trim() }))
      .filter((seg) => seg.text.length > 0);
    if (cleanedSegments.length === 0) {
      notify('error', '请至少填写一句台词');
      return;
    }
    for (const seg of cleanedSegments) {
      if (!seenIds.has(seg.speaker)) {
        notify('error', `台词引用了不存在的说话人：${seg.speaker || '(空)'}`);
        return;
      }
    }

    const modelAtStart = dialogueModel;
    const formatAtStart = dialogueFormat;
    const deliveryAtStart = dialogueDelivery;
    const payload: Record<string, unknown> = {
      model: modelAtStart,
      speakers: cleanedSpeakers.map((sp) => ({ id: sp.id, voice_id: sp.voiceId })),
      segments: cleanedSegments,
      response_format: formatAtStart,
    };
    if (deliveryAtStart === 'async') {
      payload.async = true;
    } else {
      payload.delivery_method = deliveryAtStart;
    }
    const token = dialoguePollTokenRef.current + 1;
    dialoguePollTokenRef.current = token;
    setDialogueLoading(true);
    setDialogueError(null);
    setDialogueResult(null);
    setDialogueTask(null);
    const startedAt = performance.now();

    try {
      let result = await api.playgroundSpeakers(payload);
      if (!mountedRef.current || token !== dialoguePollTokenRef.current) return;

      if (deliveryAtStart === 'async') {
        const rawId = result.rawJson?.id;
        const taskId = result.taskId || (typeof rawId === 'string' ? rawId : '');
        if (taskId) {
          setDialogueTask({ id: taskId, status: result.status || 'PENDING', attempt: 0 });
        }
        result = await pollAsyncTask(
          result,
          formatAtStart,
          dialoguePollTokenRef,
          token,
          startedAt,
          (task, attempt) => {
            if (!mountedRef.current || token !== dialoguePollTokenRef.current) return;
            setDialogueTask({
              id: task.id,
              status: task.status,
              attempt,
              retryAfter: task.retry_after,
            });
          }
        );
      }
      if (!mountedRef.current || token !== dialoguePollTokenRef.current) return;

      setDialogueResult(result);
      const src = getResultSrc(result);
      if (src) {
        const speakerSummary = speakers
          .map((sp) => sp.label.trim() || sp.id.trim())
          .filter(Boolean)
          .join(' / ');
        addHistory({
          mode: 'dialogue',
          modeLabel: '多人对话',
          model: modelAtStart,
          summary: `${cleanedSegments.length} 句 · ${speakerSummary.slice(0, 42)}`,
          latencyMs: result.latencyMs,
          usage: result.usage,
          src,
          owned: Boolean(result.audioBlob && result.audioUrl),
          format: result.format || formatAtStart,
          remoteUrl: result.remoteUrl,
          fileName: `moss-dialogue-${Date.now()}.${result.format || formatAtStart}`,
        });
      }
      notify('success', `多人对话合成完成，耗时 ${formatLatency(result.latencyMs)}`);
    } catch (err) {
      if (!mountedRef.current || token !== dialoguePollTokenRef.current) return;
      const message =
        err instanceof ApiError ? err.message : err instanceof Error ? err.message : '多人对话合成失败';
      if (message === '任务轮询已取消') return;
      setDialogueError(message);
      notify('error', message);
    } finally {
      if (mountedRef.current && token === dialoguePollTokenRef.current) {
        setDialogueLoading(false);
      }
    }
  };

  // ---------- Voice design synthesis ----------
  const handleDesignSynthesize = async () => {
    if (designLoading) return;
    const instruction = designInstruction.trim();
    const input = designInput.trim();
    if (!instruction) {
      notify('error', '请填写自然语言声音描述 (instruction)');
      return;
    }
    if (!input) {
      notify('error', '请填写试听文本 (input)');
      return;
    }
    const modelAtStart = designModel;
    const formatAtStart = designFormat;
    const sampleRateAtStart = designSampleRate;
    const payload: Record<string, unknown> = {
      model: modelAtStart,
      instruction,
      input,
      response_format: formatAtStart,
      sample_rate: sampleRateAtStart,
      create_voice: designCreateVoice,
      delivery_method: designCreateVoice ? 'url' : 'audio',
    };
    setDesignLoading(true);
    setDesignError(null);
    setDesignResult(null);

    try {
      const result = await api.playgroundVoiceDesign(payload);
      if (!mountedRef.current) return;
      setDesignResult(result);
      const src = getResultSrc(result);
      if (src) {
        addHistory({
          mode: 'design',
          modeLabel: '音色设计',
          model: modelAtStart,
          summary: `${instruction.slice(0, 46)}${instruction.length > 46 ? '…' : ''}`,
          latencyMs: result.latencyMs,
          usage: result.usage,
          src,
          owned: Boolean(result.audioBlob && result.audioUrl),
          format: result.format || formatAtStart,
          remoteUrl: result.remoteUrl,
          fileName: `moss-voice-design-${Date.now()}.${result.format || formatAtStart}`,
        });
      }
      if (result.voiceId) {
        notify('success', `音色设计完成，已保存音色 ${result.voiceId}`);
      } else {
        notify('success', `音色设计试听生成完成，耗时 ${formatLatency(result.latencyMs)}`);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      const message =
        err instanceof ApiError ? err.message : err instanceof Error ? err.message : '音色设计失败';
      setDesignError(message);
      notify('error', message);
    } finally {
      if (mountedRef.current) setDesignLoading(false);
    }
  };

  const useDesignedVoice = () => {
    const vid = designResult?.voiceId;
    if (!vid) return;
    const label = designInstruction.trim().slice(0, 20) || '自定义音色';
    setSingleVoiceId(vid);
    setSingleVoiceName(`音色设计 · ${label}`);
    setActiveTab('single');
    notify('info', `已将音色 ${vid} 填入单人语音合成`);
  };

  const singleSrc = getResultSrc(singleResult);
  const dialogueSrc = getResultSrc(dialogueResult);
  const designSrc = getResultSrc(designResult);
  const activeEndpoint =
    activeTab === 'single'
      ? 'POST /v1/audio/speech'
      : activeTab === 'dialogue'
        ? 'POST /v1/audio/speech/speakers'
        : 'POST /v1/audio/voice/generations';

  const tabs: Array<{ key: TabKey; label: string; sub: string; icon: ReactNode }> = [
    {
      key: 'single',
      label: '单人语音合成',
      sub: 'TTS',
      icon: <Mic className="h-4 w-4" />,
    },
    {
      key: 'dialogue',
      label: '多人对话合成',
      sub: 'TTSD',
      icon: <Users className="h-4 w-4" />,
    },
    {
      key: 'design',
      label: '音色设计',
      sub: 'Voice Design',
      icon: <Sparkles className="h-4 w-4" />,
    },
  ];

  return (
    <div className="min-h-full bg-slate-950 p-4 text-slate-100 md:p-6">
      <div className="mx-auto max-w-[1500px] space-y-5">
        {/* Header */}
        <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.22em] text-sky-400/90">
              <span className="h-1.5 w-1.5 rounded-full bg-sky-400 shadow-[0_0_12px_rgba(56,189,248,0.9)]" />
              MOSS Audio Studio
            </div>
            <h1 className="mt-1.5 text-2xl font-semibold tracking-tight text-white">
              语音合成工作台
            </h1>
            <p className="mt-1 text-sm text-slate-400">
              单人 TTS、多人对话与音色设计，一次试听、对比并保留生成记录。
            </p>
          </div>
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <span className="rounded-full border border-slate-800 bg-slate-900/70 px-3 py-1 font-mono text-[11px] text-slate-400">
              {activeEndpoint}
            </span>
          </div>
        </header>

        {localNotice && <NoticeBanner type={localNotice.type} message={localNotice.msg} />}

        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_350px]">
          <main className="min-w-0 space-y-4">
            {/* Mode tabs */}
            <div className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-800 bg-slate-900/60 p-1">
              {tabs.map((tab) => {
                const active = activeTab === tab.key;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setActiveTab(tab.key)}
                    className={`inline-flex flex-1 items-center justify-center gap-2 rounded-lg px-3 py-2.5 text-sm font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50 ${
                      active
                        ? 'bg-slate-800 text-white shadow-[inset_0_1px_0_0_rgba(255,255,255,0.06)]'
                        : 'text-slate-400 hover:bg-slate-800/50 hover:text-slate-200'
                    }`}
                  >
                    <span className={active ? 'text-sky-400' : 'text-slate-500'}>{tab.icon}</span>
                    <span>{tab.label}</span>
                    <span className="hidden font-mono text-[10px] text-slate-500 sm:inline">
                      {tab.sub}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* ================= SINGLE VOICE ================= */}
            {activeTab === 'single' && (
              <div className="space-y-4">
                <section className={cardCls}>
                  <div className="grid gap-4 md:grid-cols-2">
                    <div>
                      <label className={labelCls} htmlFor="single-model">
                        模型
                      </label>
                      <select
                        id="single-model"
                        value={singleModel}
                        onChange={(e) => setSingleModel(e.target.value)}
                        disabled={singleLoading}
                        className={inputCls}
                      >
                        {MOSS_TTS_MODELS.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {singleModelOpt.supportsStream && <Badge tone="sky">流式</Badge>}
                        {singleModelOpt.supportsLanguage && <Badge tone="emerald">语言</Badge>}
                        {singleModelOpt.supportsPause && <Badge tone="amber">停顿</Badge>}
                        {singleModelOpt.isSnapshot && <Badge tone="violet">Snapshot</Badge>}
                      </div>
                      <p className="mt-2 text-xs leading-relaxed text-slate-500">
                        {singleModelOpt.description}
                      </p>
                    </div>

                    <div className="space-y-3">
                      <div>
                        <label className={labelCls} htmlFor="single-voice-id">
                          音色 ID
                        </label>
                        <div className="flex gap-2">
                          <input
                            id="single-voice-id"
                            value={singleVoiceId}
                            onChange={(e) => {
                              setSingleVoiceId(e.target.value);
                              setSingleVoiceName('');
                            }}
                            disabled={singleLoading}
                            placeholder="输入或选择 voice_id"
                            className={inputCls}
                            autoComplete="off"
                            spellCheck={false}
                          />
                          <button
                            type="button"
                            onClick={() => setPickerTarget({ kind: 'single' })}
                            disabled={singleLoading}
                            className={`${btnSecondary} shrink-0 py-2`}
                          >
                            从音色库选择
                          </button>
                        </div>
                        {singleVoiceName && (
                          <p className="mt-1.5 truncate text-xs text-sky-400/90" title={singleVoiceName}>
                            已选音色：{singleVoiceName}
                          </p>
                        )}
                      </div>

                      <div>
                        <label className={labelCls} htmlFor="single-language">
                          语言
                        </label>
                        {singleModelOpt.supportsLanguage ? (
                          <select
                            id="single-language"
                            value={singleLanguage}
                            onChange={(e) => setSingleLanguage(e.target.value)}
                            disabled={singleLoading}
                            className={inputCls}
                          >
                            {singleLanguages.map((lang) => (
                              <option key={lang.value || 'auto'} value={lang.value}>
                                {lang.label}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <select
                            id="single-language"
                            value=""
                            disabled
                            className={inputCls}
                            title="当前模型不支持指定语言"
                          >
                            <option value="">自动识别（当前模型不支持指定语言）</option>
                          </select>
                        )}
                      </div>
                    </div>
                  </div>
                </section>

                <section className={cardCls}>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <label className={`${labelCls} mb-0`} htmlFor="single-text">
                      合成文本
                    </label>
                    <span className="font-mono text-[11px] text-slate-500">
                      {singleText.length} 字符
                    </span>
                  </div>
                  <textarea
                    id="single-text"
                    ref={singleTextareaRef}
                    value={singleText}
                    onChange={(e) => setSingleText(e.target.value)}
                    disabled={singleLoading}
                    rows={6}
                    placeholder="输入要转换的文本，例如：欢迎使用 MOSS 语音合成服务。"
                    className={`${inputCls} resize-y leading-relaxed`}
                  />
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-slate-500">快捷插入</span>
                    <button
                      type="button"
                      onClick={() => insertIntoText(' [pause 0.8s] ')}
                      disabled={singleLoading || !singleModelOpt.supportsPause}
                      title={
                        singleModelOpt.supportsPause
                          ? '插入停顿标记 [pause 0.8s]'
                          : '当前模型不支持停顿控制'
                      }
                      className={btnChip}
                    >
                      插入停顿 [pause 0.8s]
                    </button>
                    <span className="h-3 w-px bg-slate-800" />
                    <button
                      type="button"
                      onClick={() => setSingleText(SINGLE_SAMPLE_ZH)}
                      disabled={singleLoading}
                      className={btnChip}
                    >
                      示例中文文案
                    </button>
                    <button
                      type="button"
                      onClick={() => setSingleText(SINGLE_SAMPLE_EN)}
                      disabled={singleLoading}
                      className={btnChip}
                    >
                      示例英文文案
                    </button>
                    <button
                      type="button"
                      onClick={() => setSingleText(SINGLE_SAMPLE_POLYPHONE)}
                      disabled={singleLoading}
                      className={btnChip}
                    >
                      示例多音字拼音
                    </button>
                  </div>
                </section>

                <section className={cardCls}>
                  <div className="grid gap-4 md:grid-cols-2">
                    <div>
                      <label className={labelCls} htmlFor="single-mode">
                        交付 / 流式模式
                      </label>
                      <select
                        id="single-mode"
                        value={singleMode}
                        onChange={(e) => setSingleMode(e.target.value as SingleMode)}
                        disabled={singleLoading}
                        className={inputCls}
                      >
                        {SINGLE_MODES.map((mode) => (
                          <option
                            key={mode.value}
                            value={mode.value}
                            disabled={mode.streaming && !singleModelOpt.supportsStream}
                          >
                            {mode.label}
                            {mode.streaming && !singleModelOpt.supportsStream ? '（当前模型不支持）' : ''}
                          </option>
                        ))}
                      </select>
                      <p className="mt-2 text-xs leading-relaxed text-slate-500">
                        {SINGLE_MODES.find((m) => m.value === singleMode)?.desc}
                      </p>
                    </div>

                    <div>
                      <label className={labelCls} htmlFor="single-format">
                        响应音频格式 (response_format)
                      </label>
                      <select
                        id="single-format"
                        value={singleEffectiveFormat}
                        onChange={(e) => setSingleFormat(e.target.value)}
                        disabled={singleLoading || singleIsStreaming}
                        className={inputCls}
                      >
                        {AUDIO_RESPONSE_FORMATS.map((fmt) => (
                          <option key={fmt.value} value={fmt.value}>
                            {fmt.label}
                          </option>
                        ))}
                      </select>
                      {singleIsStreaming && (
                        <p className="mt-1.5 text-xs text-sky-400/80">
                          流式模式已锁定 response_format = pcm，返回结果会自动封装为可播放 WAV。
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Collapsible advanced options */}
                  <div className="mt-4 border-t border-slate-800/80 pt-3">
                    <button
                      type="button"
                      onClick={() => setSingleAdvancedOpen((prev) => !prev)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 transition hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50"
                      aria-expanded={singleAdvancedOpen}
                    >
                      <SlidersHorizontal className="h-3.5 w-3.5 text-slate-500" />
                      高级选项
                      {singleAdvancedOpen ? (
                        <ChevronUp className="h-3.5 w-3.5 text-slate-500" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5 text-slate-500" />
                      )}
                    </button>

                    {singleAdvancedOpen && (
                      <div className="mt-3 grid gap-4 md:grid-cols-2">
                        <div>
                          <label className={labelCls} htmlFor="single-duration">
                            期望时长 expected_duration_sec
                          </label>
                          <input
                            id="single-duration"
                            type="number"
                            min={0.5}
                            step={0.1}
                            value={singleModelOpt.supportsExpectedDuration ? singleExpectedDuration : ''}
                            onChange={(e) => setSingleExpectedDuration(e.target.value)}
                            disabled={singleLoading || !singleModelOpt.supportsExpectedDuration}
                            placeholder="可选，例如 8.5"
                            className={inputCls}
                          />
                          {!singleModelOpt.supportsExpectedDuration && (
                            <p className="mt-1.5 text-xs text-slate-500">
                              当前模型（{singleModelOpt.id}）不支持 expected_duration_sec。
                            </p>
                          )}
                        </div>

                        <div className="rounded-lg border border-slate-800 bg-slate-950/40 p-3">
                          <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-300">
                            <input
                              type="checkbox"
                              checked={singleAigcEnabled}
                              onChange={(e) => setSingleAigcEnabled(e.target.checked)}
                              disabled={singleLoading}
                              className="h-3.5 w-3.5 accent-sky-500"
                            />
                            AIGC 隐式标识 (aigc_metadata)
                          </label>
                          {singleAigcEnabled && (
                            <div className="mt-3 grid gap-3 sm:grid-cols-2">
                              <div>
                                <label className={labelCls} htmlFor="single-propagator">
                                  content_propagator
                                </label>
                                <input
                                  id="single-propagator"
                                  value={singlePropagator}
                                  onChange={(e) => setSinglePropagator(e.target.value)}
                                  disabled={singleLoading}
                                  placeholder="例如 moss_tts_proxy"
                                  className={inputCls}
                                />
                              </div>
                              <div>
                                <label className={labelCls} htmlFor="single-propagate-id">
                                  propagate_id
                                </label>
                                <input
                                  id="single-propagate-id"
                                  value={singlePropagateId}
                                  onChange={(e) => setSinglePropagateId(e.target.value)}
                                  disabled={singleLoading}
                                  placeholder="例如 prop_2026_001"
                                  className={inputCls}
                                />
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </section>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      void handleSingleSynthesize();
                    }}
                    disabled={singleLoading}
                    className={`${btnPrimary} min-w-[160px]`}
                  >
                    {singleLoading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Mic className="h-4 w-4" />
                    )}
                    {singleLoading ? '正在合成…' : '开始合成'}
                  </button>
                  <span className="text-xs text-slate-500">
                    目标接口：<code className="font-mono text-slate-400">/v1/audio/speech</code>
                  </span>
                </div>

                {singleError && (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">
                    {singleError}
                  </div>
                )}

                {singleLoading && (
                  <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-4 text-sm">
                    <div className="flex items-center gap-2 text-sky-300">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {singleMode === 'async'
                        ? '正在提交异步任务并轮询状态…'
                        : singleIsStreaming
                          ? '正在接收流式音频…'
                          : '正在合成音频…'}
                    </div>
                    {singleIsStreaming && (
                      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <Metric
                          label="已接收 Chunks"
                          value={singleProgress ? formatNumber(singleProgress.chunks) : '—'}
                        />
                        <Metric
                          label="已接收字节"
                          value={singleProgress ? formatBytes(singleProgress.bytes) : '0 B'}
                        />
                        <Metric
                          label="首包 TTFB"
                          value={
                            singleProgress?.ttfbMs !== undefined
                              ? formatLatency(singleProgress.ttfbMs)
                              : '—'
                          }
                        />
                        <Metric
                          label="实时 Token"
                          value={
                            singleProgress?.usage?.total_tokens !== undefined
                              ? formatNumber(singleProgress.usage.total_tokens)
                              : '—'
                          }
                        />
                      </div>
                    )}
                    {singleMode === 'async' && singleTask && (
                      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                        <span>
                          任务 ID：<code className="font-mono text-slate-200">{singleTask.id}</code>
                        </span>
                        <span>
                          状态：<span className="text-sky-300">{taskStatusLabel(singleTask.status)}</span>
                        </span>
                        <span>轮询次数：{singleTask.attempt}</span>
                      </div>
                    )}
                  </div>
                )}

                {singleResult && (
                  <section className="rounded-2xl border border-sky-500/30 bg-slate-900/80 p-4 sm:p-5">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-sm font-semibold text-white">合成结果</h2>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge tone="sky">{(singleResult.format || singleEffectiveFormat).toUpperCase()}</Badge>
                        {singleResult.taskId && (
                          <Badge tone="violet">任务 {singleResult.taskId.slice(0, 12)}</Badge>
                        )}
                      </div>
                    </div>

                    {singleSrc ? (
                      <AudioPlayer
                        src={singleSrc}
                        title="单人语音合成结果"
                        subtitle={`${singleModel}${singleVoiceName ? ` · ${singleVoiceName}` : singleVoiceId ? ` · ${singleVoiceId}` : ''}`}
                        format={singleResult.format || singleEffectiveFormat}
                        downloadFileName={`moss-tts-${singleResult.taskId || Date.now()}.${singleResult.format || singleEffectiveFormat}`}
                      />
                    ) : (
                      <p className="text-sm text-slate-400">接口未返回可播放的音频地址。</p>
                    )}

                    <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <Metric label="总延迟" value={formatLatency(singleResult.latencyMs)} />
                      <Metric
                        label="首包 TTFB"
                        value={
                          singleResult.ttfbMs !== undefined
                            ? formatLatency(singleResult.ttfbMs)
                            : '—'
                        }
                      />
                      <Metric
                        label="输入字符"
                        value={numOrDash(singleResult.usage?.input_characters ?? singleResultChars)}
                      />
                      <Metric
                        label="总 Token"
                        value={numOrDash(singleResult.usage?.total_tokens)}
                      />
                    </div>

                    {singleResult.usage && (
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-slate-500">
                        <span>prompt: {numOrDash(singleResult.usage.prompt_tokens)}</span>
                        <span>completion: {numOrDash(singleResult.usage.completion_tokens)}</span>
                        <span>total: {numOrDash(singleResult.usage.total_tokens)}</span>
                        {singleResult.usage.seconds !== undefined && (
                          <span>audio: {singleResult.usage.seconds}s</span>
                        )}
                      </div>
                    )}

                    {singleResult.remoteUrl && (
                      <div className="mt-4">
                        <div className="mb-1.5 text-xs font-medium text-slate-400">远端音频 URL</div>
                        <div className="flex items-center gap-2">
                          <input
                            readOnly
                            value={singleResult.remoteUrl}
                            className={`${inputCls} font-mono text-xs`}
                            onFocus={(e) => e.currentTarget.select()}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              void handleCopy(
                                singleResult.remoteUrl || '',
                                'single-remote-url',
                                '已复制音频 URL'
                              );
                            }}
                            className={`${btnSecondary} shrink-0 py-2`}
                          >
                            {copiedKey === 'single-remote-url' ? (
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedKey === 'single-remote-url' ? '已复制' : '复制 URL'}
                          </button>
                        </div>
                      </div>
                    )}
                  </section>
                )}
              </div>
            )}

            {/* ================= MULTI-SPEAKER DIALOGUE ================= */}
            {activeTab === 'dialogue' && (
              <div className="space-y-4">
                <section className={cardCls}>
                  <div className="grid gap-4 md:grid-cols-2">
                    <div>
                      <label className={labelCls} htmlFor="dialogue-model">
                        对话模型
                      </label>
                      <select
                        id="dialogue-model"
                        value={dialogueModel}
                        onChange={(e) => setDialogueModel(e.target.value)}
                        disabled={dialogueLoading}
                        className={inputCls}
                      >
                        {MOSS_TTSD_MODELS.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                      <p className="mt-2 text-xs leading-relaxed text-slate-500">
                        {dialogueModelOpt.description}
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className={labelCls} htmlFor="dialogue-format">
                          输出格式
                        </label>
                        <select
                          id="dialogue-format"
                          value={dialogueFormat}
                          onChange={(e) => setDialogueFormat(e.target.value)}
                          disabled={dialogueLoading}
                          className={inputCls}
                        >
                          {['mp3', 'wav', 'flac', 'aac', 'opus'].map((fmt) => (
                            <option key={fmt} value={fmt}>
                              {fmt.toUpperCase()}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className={labelCls} htmlFor="dialogue-delivery">
                          交付方式
                        </label>
                        <select
                          id="dialogue-delivery"
                          value={dialogueDelivery}
                          onChange={(e) => setDialogueDelivery(e.target.value as DialogueDelivery)}
                          disabled={dialogueLoading}
                          className={inputCls}
                        >
                          <option value="audio">audio（直接返回二进制）</option>
                          <option value="url">url（返回音频 URL）</option>
                          <option value="async">async（异步任务 + 自动轮询）</option>
                        </select>
                      </div>
                    </div>
                  </div>
                </section>

                <section className={cardCls}>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-white">说话人 Speakers</h2>
                      <p className="mt-0.5 text-xs text-slate-500">
                        为每个角色指定唯一 ID 与音色，可在下方台词中按 ID 引用。
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={addSpeaker}
                      disabled={dialogueLoading}
                      className={btnSecondary}
                    >
                      <Plus className="h-3.5 w-3.5" />
                      添加说话人
                    </button>
                  </div>

                  <div className="space-y-3">
                    {speakers.map((sp, idx) => (
                      <div
                        key={sp.key}
                        className="rounded-xl border border-slate-800 bg-slate-950/40 p-3"
                      >
                        <div className="mb-2 flex items-center justify-between gap-2">
                          <span className="text-xs font-medium text-slate-400">
                            角色 {idx + 1}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeSpeaker(idx)}
                            disabled={speakers.length <= 1 || dialogueLoading}
                            title="移除该说话人"
                            className={btnIcon}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div>
                            <label className={labelCls}>说话人 ID</label>
                            <input
                              value={sp.id}
                              onChange={(e) => updateSpeakerId(idx, e.target.value)}
                              disabled={dialogueLoading}
                              placeholder="speaker_a"
                              className={`${inputCls} font-mono`}
                              autoComplete="off"
                              spellCheck={false}
                            />
                          </div>
                          <div>
                            <label className={labelCls}>显示名称（可选）</label>
                            <input
                              value={sp.label}
                              onChange={(e) =>
                                setSpeakers((prev) =>
                                  prev.map((item, i) =>
                                    i === idx ? { ...item, label: e.target.value } : item
                                  )
                                )
                              }
                              disabled={dialogueLoading}
                              placeholder="例如：主持人 / 嘉宾"
                              className={inputCls}
                            />
                          </div>
                        </div>
                        <div className="mt-3">
                          <label className={labelCls}>音色 ID</label>
                          <div className="flex gap-2">
                            <input
                              value={sp.voiceId}
                              onChange={(e) =>
                                setSpeakers((prev) =>
                                  prev.map((item, i) =>
                                    i === idx
                                      ? { ...item, voiceId: e.target.value, voiceName: '' }
                                      : item
                                  )
                                )
                              }
                              disabled={dialogueLoading}
                              placeholder="输入 voice_id 或从音色库选择"
                              className={`${inputCls} font-mono text-xs`}
                              autoComplete="off"
                              spellCheck={false}
                            />
                            <button
                              type="button"
                              onClick={() => setPickerTarget({ kind: 'speaker', index: idx })}
                              disabled={dialogueLoading}
                              className={`${btnSecondary} shrink-0 py-2`}
                            >
                              选择音色
                            </button>
                          </div>
                          {sp.voiceName && (
                            <p className="mt-1.5 truncate text-xs text-sky-400/90" title={sp.voiceName}>
                              已选音色：{sp.voiceName}
                            </p>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                <section className={cardCls}>
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-white">台词剧本 Segments</h2>
                      <p className="mt-0.5 text-xs text-slate-500">
                        按顺序编排每一句台词，可调整顺序或删除。
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={fillPodcastScript}
                        disabled={dialogueLoading}
                        className={btnSecondary}
                      >
                        <Sparkles className="h-3.5 w-3.5" />
                        填入播客示例剧本
                      </button>
                      <button
                        type="button"
                        onClick={addSegment}
                        disabled={dialogueLoading}
                        className={btnSecondary}
                      >
                        <Plus className="h-3.5 w-3.5" />
                        添加一句台词
                      </button>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    {segments.map((seg, idx) => (
                      <div
                        key={seg.key}
                        className="flex flex-col gap-2 rounded-xl border border-slate-800 bg-slate-950/40 p-3 sm:flex-row sm:items-start"
                      >
                        <div className="sm:w-44 sm:shrink-0">
                          <label className="mb-1 block text-[10px] uppercase tracking-wider text-slate-500 sm:hidden">
                            说话人
                          </label>
                          <select
                            value={seg.speaker}
                            onChange={(e) =>
                              setSegments((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, speaker: e.target.value } : item
                                )
                              )
                            }
                            disabled={dialogueLoading}
                            className={inputCls}
                          >
                            {speakers.map((sp) => (
                              <option key={sp.key} value={sp.id}>
                                {sp.label ? `${sp.label} (${sp.id})` : sp.id}
                              </option>
                            ))}
                          </select>
                        </div>
                        <textarea
                          value={seg.text}
                          onChange={(e) =>
                            setSegments((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, text: e.target.value } : item
                              )
                            )
                          }
                          disabled={dialogueLoading}
                          rows={2}
                          placeholder={`第 ${idx + 1} 句台词…`}
                          className={`${inputCls} min-w-0 flex-1 resize-y`}
                        />
                        <div className="flex shrink-0 items-center gap-1 sm:flex-col">
                          <button
                            type="button"
                            onClick={() => moveSegment(idx, -1)}
                            disabled={idx === 0 || dialogueLoading}
                            title="上移"
                            className={btnIcon}
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => moveSegment(idx, 1)}
                            disabled={idx === segments.length - 1 || dialogueLoading}
                            title="下移"
                            className={btnIcon}
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => removeSegment(idx)}
                            disabled={segments.length <= 1 || dialogueLoading}
                            title="删除该句"
                            className={btnIcon}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      void handleDialogueSynthesize();
                    }}
                    disabled={dialogueLoading}
                    className={`${btnPrimary} min-w-[180px]`}
                  >
                    {dialogueLoading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Users className="h-4 w-4" />
                    )}
                    {dialogueLoading ? '正在合成对话…' : '合成多人对话'}
                  </button>
                  <span className="text-xs text-slate-500">
                    目标接口：
                    <code className="font-mono text-slate-400">/v1/audio/speech/speakers</code>
                  </span>
                </div>

                {dialogueError && (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">
                    {dialogueError}
                  </div>
                )}

                {dialogueLoading && (
                  <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-4 text-sm">
                    <div className="flex items-center gap-2 text-sky-300">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {dialogueDelivery === 'async' ? '正在轮询异步对话任务…' : '正在合成多人对话…'}
                    </div>
                    {dialogueDelivery === 'async' && dialogueTask && (
                      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                        <span>
                          任务 ID：
                          <code className="font-mono text-slate-200">{dialogueTask.id}</code>
                        </span>
                        <span>
                          状态：
                          <span className="text-sky-300">{taskStatusLabel(dialogueTask.status)}</span>
                        </span>
                        <span>轮询次数：{dialogueTask.attempt}</span>
                      </div>
                    )}
                  </div>
                )}

                {dialogueResult && (
                  <section className="rounded-2xl border border-sky-500/30 bg-slate-900/80 p-4 sm:p-5">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-sm font-semibold text-white">对话合成结果</h2>
                      <Badge tone="sky">
                        {(dialogueResult.format || dialogueFormat).toUpperCase()}
                      </Badge>
                    </div>

                    {dialogueSrc ? (
                      <AudioPlayer
                        src={dialogueSrc}
                        title="多人对话合成结果"
                        subtitle={`${dialogueModel} · ${segments.filter((s) => s.text.trim()).length} 句`}
                        format={dialogueResult.format || dialogueFormat}
                        downloadFileName={`moss-dialogue-${dialogueResult.taskId || Date.now()}.${dialogueResult.format || dialogueFormat}`}
                      />
                    ) : (
                      <p className="text-sm text-slate-400">接口未返回可播放的音频地址。</p>
                    )}

                    <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <Metric label="总延迟" value={formatLatency(dialogueResult.latencyMs)} />
                      <Metric label="输出格式" value={(dialogueResult.format || dialogueFormat).toUpperCase()} />
                      <Metric
                        label="输入字符"
                        value={numOrDash(dialogueResult.usage?.input_characters)}
                      />
                      <Metric label="总 Token" value={numOrDash(dialogueResult.usage?.total_tokens)} />
                    </div>

                    {dialogueResult.usage && (
                      <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-slate-500">
                        <span>prompt: {numOrDash(dialogueResult.usage.prompt_tokens)}</span>
                        <span>completion: {numOrDash(dialogueResult.usage.completion_tokens)}</span>
                        <span>total: {numOrDash(dialogueResult.usage.total_tokens)}</span>
                        {dialogueResult.usage.seconds !== undefined && (
                          <span>audio: {dialogueResult.usage.seconds}s</span>
                        )}
                      </div>
                    )}

                    {dialogueResult.remoteUrl && (
                      <div className="mt-4">
                        <div className="mb-1.5 text-xs font-medium text-slate-400">远端音频 URL</div>
                        <div className="flex items-center gap-2">
                          <input
                            readOnly
                            value={dialogueResult.remoteUrl}
                            className={`${inputCls} font-mono text-xs`}
                            onFocus={(e) => e.currentTarget.select()}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              void handleCopy(
                                dialogueResult.remoteUrl || '',
                                'dialogue-remote-url',
                                '已复制音频 URL'
                              );
                            }}
                            className={`${btnSecondary} shrink-0 py-2`}
                          >
                            {copiedKey === 'dialogue-remote-url' ? (
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedKey === 'dialogue-remote-url' ? '已复制' : '复制 URL'}
                          </button>
                        </div>
                      </div>
                    )}
                  </section>
                )}
              </div>
            )}

            {/* ================= VOICE DESIGN ================= */}
            {activeTab === 'design' && (
              <div className="space-y-4">
                <section className={cardCls}>
                  <div className="grid gap-4 md:grid-cols-2">
                    <div>
                      <label className={labelCls} htmlFor="design-model">
                        音色设计模型
                      </label>
                      <select
                        id="design-model"
                        value={designModel}
                        onChange={(e) => setDesignModel(e.target.value)}
                        disabled={designLoading}
                        className={inputCls}
                      >
                        {MOSS_VOICE_DESIGN_MODELS.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.label}
                          </option>
                        ))}
                      </select>
                      <p className="mt-2 text-xs leading-relaxed text-slate-500">
                        {designModelOpt.description}
                      </p>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className={labelCls} htmlFor="design-sample-rate">
                          采样率
                        </label>
                        <select
                          id="design-sample-rate"
                          value={designSampleRate}
                          onChange={(e) => setDesignSampleRate(Number(e.target.value))}
                          disabled={designLoading}
                          className={inputCls}
                        >
                          {VOICE_DESIGN_SAMPLE_RATES.map((rate) => (
                            <option key={rate} value={rate}>
                              {rate} Hz
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className={labelCls} htmlFor="design-format">
                          输出格式
                        </label>
                        <select
                          id="design-format"
                          value={designFormat}
                          onChange={(e) => setDesignFormat(e.target.value)}
                          disabled={designLoading}
                          className={inputCls}
                        >
                          <option value="wav">WAV</option>
                          <option value="mp3">MP3</option>
                          <option value="flac">FLAC</option>
                        </select>
                      </div>
                    </div>
                  </div>
                </section>

                <section className={cardCls}>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <label className={`${labelCls} mb-0`} htmlFor="design-instruction">
                      声音描述 instruction
                    </label>
                    <span className="font-mono text-[11px] text-slate-500">
                      {designInstruction.length} 字符
                    </span>
                  </div>
                  <textarea
                    id="design-instruction"
                    value={designInstruction}
                    onChange={(e) => setDesignInstruction(e.target.value)}
                    disabled={designLoading}
                    rows={3}
                    placeholder="用自然语言描述想要的音色，例如：温柔自然略带微笑的年轻女声，语速适中，吐字清晰。"
                    className={`${inputCls} resize-y leading-relaxed`}
                  />
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <span className="text-[11px] text-slate-500">一键预设</span>
                    {DESIGN_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setDesignInstruction(preset)}
                        disabled={designLoading}
                        className={btnChip}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </section>

                <section className={cardCls}>
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <label className={`${labelCls} mb-0`} htmlFor="design-input">
                      试听文本 input
                    </label>
                    <span className="font-mono text-[11px] text-slate-500">
                      {designInput.length} 字符
                    </span>
                  </div>
                  <textarea
                    id="design-input"
                    value={designInput}
                    onChange={(e) => setDesignInput(e.target.value)}
                    disabled={designLoading}
                    rows={4}
                    placeholder="输入用于试听新音色的文本…"
                    className={`${inputCls} resize-y leading-relaxed`}
                  />
                  <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
                    <label className="flex cursor-pointer items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={designCreateVoice}
                        onChange={(e) => setDesignCreateVoice(e.target.checked)}
                        disabled={designLoading}
                        className="mt-0.5 h-4 w-4 accent-sky-500"
                      />
                      <span>
                        <span className="block text-sm font-medium text-slate-200">
                          保存为私有音色 (create_voice=true)
                        </span>
                        <span className="mt-0.5 block text-xs leading-relaxed text-slate-500">
                          开启后自动使用同步 URL 交付模式（delivery_method: 'url'），生成完成后返回可复用的
                          voice_id，可直接用于单人语音合成。
                        </span>
                      </span>
                    </label>
                  </div>
                </section>

                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      void handleDesignSynthesize();
                    }}
                    disabled={designLoading}
                    className={`${btnPrimary} min-w-[180px]`}
                  >
                    {designLoading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Sparkles className="h-4 w-4" />
                    )}
                    {designLoading ? '正在生成音色…' : '生成音色并试听'}
                  </button>
                  <span className="text-xs text-slate-500">
                    目标接口：
                    <code className="font-mono text-slate-400">/v1/audio/voice/generations</code>
                  </span>
                </div>

                {designError && (
                  <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-sm text-rose-300">
                    {designError}
                  </div>
                )}

                {designLoading && (
                  <div className="rounded-xl border border-sky-500/30 bg-sky-500/5 p-4 text-sm text-sky-300">
                    <div className="flex items-center gap-2">
                      <Loader2 className="h-4 w-4 animate-spin" />
                      正在根据描述生成音色{designCreateVoice ? '并保存私有音色' : '试听音频'}…
                    </div>
                  </div>
                )}

                {designResult && (
                  <section className="rounded-2xl border border-sky-500/30 bg-slate-900/80 p-4 sm:p-5">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <h2 className="text-sm font-semibold text-white">音色设计结果</h2>
                      <Badge tone="sky">
                        {(designResult.format || designFormat).toUpperCase()} · {designSampleRate} Hz
                      </Badge>
                    </div>

                    {designResult.voiceId && (
                      <div className="mb-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-4">
                        <div className="flex items-center gap-2 text-sm font-medium text-emerald-300">
                          <Sparkles className="h-4 w-4" />
                          新音色已保存
                        </div>
                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                          <code className="min-w-0 flex-1 break-all rounded-lg border border-emerald-500/20 bg-slate-950/60 px-3 py-2 font-mono text-xs text-emerald-200">
                            {designResult.voiceId}
                          </code>
                          <button
                            type="button"
                            onClick={() => {
                              void handleCopy(
                                designResult.voiceId || '',
                                'design-voice-id',
                                '已复制 voice_id'
                              );
                            }}
                            className={`${btnSecondary} shrink-0 py-2`}
                          >
                            {copiedKey === 'design-voice-id' ? (
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedKey === 'design-voice-id' ? '已复制' : '复制 voice_id'}
                          </button>
                          <button
                            type="button"
                            onClick={useDesignedVoice}
                            className={`${btnPrimary} shrink-0 px-3 py-2 text-xs`}
                          >
                            <Mic className="h-3.5 w-3.5" />
                            立即用于单人语音合成
                          </button>
                        </div>
                      </div>
                    )}

                    {designSrc ? (
                      <AudioPlayer
                        src={designSrc}
                        title="音色设计试听"
                        subtitle={`${designModel} · ${designInstruction.trim().slice(0, 40)}`}
                        format={designResult.format || designFormat}
                        downloadFileName={`moss-voice-design-${Date.now()}.${designResult.format || designFormat}`}
                      />
                    ) : (
                      <p className="text-sm text-slate-400">接口未返回可播放的音频地址。</p>
                    )}

                    <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <Metric label="总延迟" value={formatLatency(designResult.latencyMs)} />
                      <Metric label="采样率" value={`${designSampleRate} Hz`} />
                      <Metric
                        label="输出格式"
                        value={(designResult.format || designFormat).toUpperCase()}
                      />
                      <Metric
                        label="voice_id"
                        value={designResult.voiceId ? designResult.voiceId : '未保存'}
                      />
                    </div>

                    {designResult.remoteUrl && (
                      <div className="mt-4">
                        <div className="mb-1.5 text-xs font-medium text-slate-400">远端音频 URL</div>
                        <div className="flex items-center gap-2">
                          <input
                            readOnly
                            value={designResult.remoteUrl}
                            className={`${inputCls} font-mono text-xs`}
                            onFocus={(e) => e.currentTarget.select()}
                          />
                          <button
                            type="button"
                            onClick={() => {
                              void handleCopy(
                                designResult.remoteUrl || '',
                                'design-remote-url',
                                '已复制音频 URL'
                              );
                            }}
                            className={`${btnSecondary} shrink-0 py-2`}
                          >
                            {copiedKey === 'design-remote-url' ? (
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            {copiedKey === 'design-remote-url' ? '已复制' : '复制 URL'}
                          </button>
                        </div>
                      </div>
                    )}
                  </section>
                )}
              </div>
            )}
          </main>

          {/* ================= GENERATION HISTORY ================= */}
          <aside className="min-w-0 xl:sticky xl:top-4 xl:self-start">
            <div className={`${cardCls} flex max-h-[560px] flex-col xl:max-h-[calc(100vh-2rem)]`}>
              <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <div className="flex items-center gap-2">
                  <History className="h-4 w-4 text-sky-400" />
                  <h2 className="text-sm font-semibold text-white">生成历史</h2>
                  <span className="rounded-full border border-slate-700/80 bg-slate-950/60 px-2 py-0.5 font-mono text-[10px] text-slate-400">
                    {history.length}/20
                  </span>
                </div>
                <button
                  type="button"
                  onClick={clearHistory}
                  disabled={history.length === 0}
                  className={`${btnSecondary} px-2.5 py-1.5`}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  清空
                </button>
              </div>

              <div className="mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
                {history.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-800 bg-slate-950/30 px-4 py-8 text-center">
                    <History className="mx-auto h-6 w-6 text-slate-700" />
                    <p className="mt-2 text-sm text-slate-400">暂无生成记录</p>
                    <p className="mt-1 text-xs leading-relaxed text-slate-600">
                      在左侧完成一次单人语音、多人对话或音色设计后，结果会自动保存在这里，最多保留 20 条。
                    </p>
                  </div>
                ) : (
                  history.map((item) => (
                    <div
                      key={item.id}
                      className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/50 p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <Badge
                          tone={
                            item.mode === 'single'
                              ? 'sky'
                              : item.mode === 'dialogue'
                                ? 'emerald'
                                : 'violet'
                          }
                        >
                          {item.modeLabel}
                        </Badge>
                        <span className="font-mono text-[10px] text-slate-500">
                          {formatDateTime(item.timestamp)}
                        </span>
                      </div>
                      <p className="line-clamp-2 break-words text-xs leading-relaxed text-slate-300">
                        {item.summary}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[10px] text-slate-500">
                        <span className="truncate">{item.model}</span>
                        <span>·</span>
                        <span>{formatLatency(item.latencyMs)}</span>
                        {item.usage?.total_tokens !== undefined && (
                          <>
                            <span>·</span>
                            <span>{formatNumber(item.usage.total_tokens)} tokens</span>
                          </>
                        )}
                      </div>

                      <AudioPlayer
                        src={item.src}
                        compact
                        format={item.format}
                        title={item.modeLabel}
                        subtitle={`${item.model} · ${item.format.toUpperCase()}`}
                        downloadFileName={item.fileName}
                      />

                      <div className="flex items-center justify-between gap-2">
                        <span className="min-w-0 truncate font-mono text-[10px] text-slate-600">
                          {item.fileName}
                        </span>
                        <a
                          href={item.src}
                          download={item.fileName}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-300 transition hover:border-slate-600 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/50"
                        >
                          <Download className="h-3 w-3" />
                          下载
                        </a>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </aside>
        </div>
      </div>

      <VoicePickerModal
        open={pickerTarget !== null}
        onClose={() => setPickerTarget(null)}
        onSelect={handleVoiceSelected}
        selectedVoiceId={pickerSelectedVoiceId}
      />
    </div>
  );
}
