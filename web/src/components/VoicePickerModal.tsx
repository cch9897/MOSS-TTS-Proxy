import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  CircleAlert,
  Globe,
  LoaderCircle,
  Lock,
  MicVocal,
  Play,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import type { MossVoice } from '@shared/types';
import {
  VOICE_FILTER_ACCENTS,
  VOICE_FILTER_AGE_RANGES,
  VOICE_FILTER_GENDERS,
  VOICE_FILTER_LANGUAGES,
  VOICE_FILTER_SCENES,
  VOICE_FILTER_STYLES,
} from '@shared/moss-catalog';
import { ApiError, api } from '../lib/api';

type VoiceTab = 'public' | 'private';

interface FilterState {
  language: string;
  gender: string;
  ageRange: string;
  sceneTag: string;
  styleTag: string;
}

const EMPTY_FILTERS: FilterState = {
  language: '',
  gender: '',
  ageRange: '',
  sceneTag: '',
  styleTag: '',
};

const FILTER_GROUPS: Array<{
  key: keyof FilterState;
  title: string;
  options: ReadonlyArray<{ key: string; label: string }>;
}> = [
  { key: 'language', title: '语言', options: VOICE_FILTER_LANGUAGES },
  { key: 'gender', title: '性别', options: VOICE_FILTER_GENDERS },
  { key: 'ageRange', title: '年龄', options: VOICE_FILTER_AGE_RANGES },
  { key: 'sceneTag', title: '场景标签', options: VOICE_FILTER_SCENES },
  { key: 'styleTag', title: '风格标签', options: VOICE_FILTER_STYLES },
];

function toLabelMap(options: ReadonlyArray<{ key: string; label: string }>): Record<string, string> {
  const map: Record<string, string> = {};
  for (const option of options) map[option.key] = option.label;
  return map;
}

const LANGUAGE_LABELS = toLabelMap(VOICE_FILTER_LANGUAGES);
const GENDER_LABELS = toLabelMap(VOICE_FILTER_GENDERS);
const AGE_LABELS = toLabelMap(VOICE_FILTER_AGE_RANGES);
const ACCENT_LABELS = toLabelMap(VOICE_FILTER_ACCENTS);
const SCENE_LABELS = toLabelMap(VOICE_FILTER_SCENES);
const STYLE_LABELS = toLabelMap(VOICE_FILTER_STYLES);

function getVoiceId(voice: MossVoice): string {
  return voice.voice_id || voice.id;
}

function getVoiceName(voice: MossVoice): string {
  return voice.voice_name || voice.name || getVoiceId(voice);
}

function getVoiceGender(voice: MossVoice): string | undefined {
  return voice.gender || voice.characteristics?.gender;
}

function getVoiceLanguage(voice: MossVoice): string | undefined {
  return voice.language || voice.characteristics?.language;
}

function getVoiceAccent(voice: MossVoice): string | undefined {
  return voice.accent || voice.characteristics?.accent;
}

function getVoiceAgeRange(voice: MossVoice): string | undefined {
  return voice.age_range || voice.characteristics?.age_range;
}

function getVoicePreviewUrl(voice: MossVoice): string | null {
  return (
    voice.preview_audio_url ||
    voice.display_assets?.preview_audio_url ||
    voice.audio_sample_url ||
    voice.display_assets?.audio_sample_url ||
    null
  );
}

function getVoiceCoverUrl(voice: MossVoice): string | null {
  return voice.cover_image_url || voice.display_assets?.cover_image_url || null;
}

function getVoiceTagLabels(voice: MossVoice): string[] {
  const labels: string[] = [];

  if (Array.isArray(voice.tags)) {
    for (const tag of voice.tags) {
      if (!tag) continue;
      labels.push(STYLE_LABELS[tag] || SCENE_LABELS[tag] || tag);
    }
  }

  if (Array.isArray(voice.voice_tags)) {
    for (const tag of voice.voice_tags) {
      const label = tag.label_zh || tag.label || tag.label_en || tag.tag_key;
      if (label) labels.push(label);
    }
  }

  return Array.from(new Set(labels));
}

interface PickerError {
  message: string;
  configHint: boolean;
}

function toPickerError(err: unknown): PickerError {
  const message =
    err instanceof Error && err.message ? err.message : '加载音色列表失败，请稍后重试';
  const status = err instanceof ApiError ? err.status : 0;
  const code = err instanceof ApiError ? err.code || '' : '';
  const combined = `${message} ${code}`;
  const configHint =
    status === 503 ||
    /upstream|api[_ -]?key|moss_api|not configured|no.*provider|未配置|上游|密钥/i.test(combined);
  return { message, configHint };
}

function VoiceAvatar({ voice }: { voice: MossVoice }) {
  const [imageFailed, setImageFailed] = useState(false);
  const coverUrl = getVoiceCoverUrl(voice);
  const name = getVoiceName(voice);

  if (coverUrl && !imageFailed) {
    return (
      <img
        src={coverUrl}
        alt={name}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setImageFailed(true)}
        className="h-11 w-11 shrink-0 rounded-xl border border-slate-800/80 object-cover"
      />
    );
  }

  return (
    <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-sky-500/25 bg-gradient-to-br from-sky-500/20 to-cyan-400/10 text-sm font-semibold text-sky-300">
      {name.trim().charAt(0).toUpperCase() || '音'}
    </div>
  );
}

interface VoiceCardProps {
  voice: MossVoice;
  selected: boolean;
  previewVoiceId: string | null;
  previewLoadingId: string | null;
  onPreview: (voice: MossVoice) => void;
  onSelect: (voice: MossVoice) => void;
}

function VoiceCard({
  voice,
  selected,
  previewVoiceId,
  previewLoadingId,
  onPreview,
  onSelect,
}: VoiceCardProps) {
  const id = getVoiceId(voice);
  const name = getVoiceName(voice);
  const previewUrl = getVoicePreviewUrl(voice);
  const isPreviewActive = previewVoiceId === id;
  const isPreviewLoading = previewLoadingId === id;

  const gender = getVoiceGender(voice);
  const language = getVoiceLanguage(voice);
  const accent = getVoiceAccent(voice);
  const ageRange = getVoiceAgeRange(voice);
  const tags = getVoiceTagLabels(voice);
  const description = voice.description?.trim();

  const genderLabel = gender ? GENDER_LABELS[gender] || gender : null;
  const languageLabel = language ? LANGUAGE_LABELS[language] || language : null;
  const accentLabel = accent ? ACCENT_LABELS[accent] || accent : null;
  const ageLabel = ageRange ? AGE_LABELS[ageRange] || ageRange : null;

  return (
    <div
      className={`flex flex-col rounded-2xl border p-3.5 transition-all duration-150 ${
        selected
          ? 'border-sky-500/60 bg-sky-500/10 ring-1 ring-sky-500/30'
          : 'border-slate-800/80 bg-slate-900/70 hover:border-slate-700 hover:bg-slate-900'
      }`}
    >
      <div className="flex items-start gap-3">
        <VoiceAvatar voice={voice} />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="truncate text-sm font-semibold text-slate-100" title={name}>
                  {name}
                </span>
                {selected && (
                  <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full border border-sky-400/40 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                    <Check className="h-2.5 w-2.5" />
                    已选
                  </span>
                )}
              </div>
              <div
                className="mt-0.5 truncate font-mono text-[11px] text-slate-500"
                title={id}
              >
                {id}
              </div>
            </div>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            {genderLabel && (
              <span className="inline-flex items-center rounded-md border border-sky-500/25 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
                {genderLabel}
              </span>
            )}
            {languageLabel && (
              <span className="inline-flex items-center rounded-md border border-cyan-500/25 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-medium text-cyan-300">
                {languageLabel}
              </span>
            )}
            {accentLabel && (
              <span className="inline-flex items-center rounded-md border border-slate-700/80 bg-slate-800/60 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                {accentLabel}
              </span>
            )}
            {ageLabel && (
              <span className="inline-flex items-center rounded-md border border-slate-700/80 bg-slate-800/60 px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
                {ageLabel}
              </span>
            )}
          </div>
        </div>
      </div>

      {description && (
        <p className="mt-2.5 line-clamp-2 text-xs leading-relaxed text-slate-500" title={description}>
          {description}
        </p>
      )}

      {tags.length > 0 && (
        <div className="mt-2.5 flex flex-wrap items-center gap-1">
          {tags.slice(0, 7).map((tag) => (
            <span
              key={tag}
              className="inline-flex max-w-full items-center truncate rounded-full border border-slate-800 bg-slate-950/60 px-2 py-0.5 text-[10px] text-slate-400"
            >
              {tag}
            </span>
          ))}
          {tags.length > 7 && (
            <span className="text-[10px] text-slate-600">+{tags.length - 7}</span>
          )}
        </div>
      )}

      <div className="mt-auto flex items-center gap-2 pt-3">
        <button
          type="button"
          onClick={() => onPreview(voice)}
          disabled={!previewUrl}
          title={!previewUrl ? '该音色暂无试听音频' : isPreviewActive ? '停止试听' : '试听该音色'}
          className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition focus:outline-none focus:ring-2 focus:ring-cyan-400/30 disabled:cursor-not-allowed disabled:opacity-40 ${
            isPreviewActive
              ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-300'
              : 'border-slate-700/80 bg-slate-950/60 text-slate-300 hover:border-cyan-400/40 hover:bg-cyan-500/10 hover:text-cyan-300'
          }`}
        >
          {isPreviewLoading ? (
            <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
          ) : isPreviewActive ? (
            <Square className="h-3 w-3 fill-current" />
          ) : (
            <Play className="h-3.5 w-3.5 fill-current" />
          )}
          <span>{isPreviewLoading ? '加载中' : isPreviewActive ? '停止' : '试听'}</span>
        </button>

        <button
          type="button"
          onClick={() => onSelect(voice)}
          className={`inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-sky-400/40 ${
            selected
              ? 'border border-sky-500/50 bg-sky-500/20 text-sky-200 hover:bg-sky-500/25'
              : 'bg-gradient-to-r from-sky-500 to-cyan-400 text-slate-950 shadow-lg shadow-sky-500/15 hover:brightness-110'
          }`}
        >
          {selected ? (
            <Check className="h-3.5 w-3.5" />
          ) : (
            <Sparkles className="h-3.5 w-3.5" />
          )}
          选择此音色
        </button>
      </div>
    </div>
  );
}

export interface VoicePickerModalProps {
  open: boolean;
  onClose: () => void;
  onSelect: (voice: MossVoice) => void;
  selectedVoiceId?: string;
}

export function VoicePickerModal({
  open,
  onClose,
  onSelect,
  selectedVoiceId,
}: VoicePickerModalProps) {
  const [tab, setTab] = useState<VoiceTab>('public');
  const [keyword, setKeyword] = useState('');
  const [debouncedKeyword, setDebouncedKeyword] = useState('');
  const [filters, setFilters] = useState<FilterState>(EMPTY_FILTERS);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [voices, setVoices] = useState<MossVoice[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<PickerError | null>(null);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);

  const [previewVoiceId, setPreviewVoiceId] = useState<string | null>(null);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const requestSeqRef = useRef(0);

  const stopPreview = useCallback(() => {
    const audio = previewAudioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.onplaying = null;
      audio.pause();
      previewAudioRef.current = null;
    }
    setPreviewVoiceId(null);
    setPreviewLoadingId(null);
  }, []);

  // Debounce keyword input.
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedKeyword(keyword.trim());
    }, 280);
    return () => window.clearTimeout(timer);
  }, [keyword]);

  // Escape to close + lock background scroll while open.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [open, onClose]);

  // Stop preview / invalidate pending requests when modal closes.
  useEffect(() => {
    if (!open) {
      requestSeqRef.current += 1;
      stopPreview();
      setPreviewError(null);
    }
  }, [open, stopPreview]);

  // Cleanup preview audio on unmount.
  useEffect(() => {
    return () => {
      const audio = previewAudioRef.current;
      if (audio) {
        audio.onended = null;
        audio.onerror = null;
        audio.onplaying = null;
        audio.pause();
        previewAudioRef.current = null;
      }
    };
  }, []);

  const buildParams = useCallback(
    (cursor?: string): URLSearchParams => {
      const params = new URLSearchParams();
      params.set('limit', '24');
      if (debouncedKeyword.trim()) params.set('keyword', debouncedKeyword.trim());
      if (filters.language) params.set('language', filters.language);
      if (filters.gender) params.set('gender', filters.gender);
      if (filters.ageRange) params.set('age_range', filters.ageRange);
      if (filters.sceneTag) params.set('scene_tags', filters.sceneTag);
      if (filters.styleTag) params.set('style_tags', filters.styleTag);
      if (cursor) params.set('cursor', cursor);
      return params;
    },
    [debouncedKeyword, filters]
  );

  // Fetch first page whenever query/filters/tab changes (or retry is requested).
  useEffect(() => {
    if (!open) return;
    const seq = ++requestSeqRef.current;

    stopPreview();
    setPreviewError(null);
    setLoading(true);
    setError(null);
    setLoadMoreError(null);
    setVoices([]);
    setHasMore(false);
    setNextCursor(null);

    const params = buildParams();
    const request =
      tab === 'public'
        ? api.playgroundPublicVoices(params)
        : api.playgroundPrivateVoices(params);

    request
      .then((res) => {
        if (seq !== requestSeqRef.current) return;
        setVoices(Array.isArray(res.data) ? res.data : []);
        setHasMore(Boolean(res.has_more));
        setNextCursor(res.next_cursor ?? null);
      })
      .catch((err: unknown) => {
        if (seq !== requestSeqRef.current) return;
        setError(toPickerError(err));
      })
      .finally(() => {
        if (seq !== requestSeqRef.current) return;
        setLoading(false);
      });
  }, [open, tab, buildParams, retryNonce, stopPreview]);

  const togglePreview = (voice: MossVoice) => {
    const id = getVoiceId(voice);
    const url = getVoicePreviewUrl(voice);

    if (previewVoiceId === id) {
      stopPreview();
      return;
    }

    stopPreview();
    setPreviewError(null);

    if (!url) {
      setPreviewError('该音色暂无可用的试听音频');
      return;
    }

    const audio = new Audio(url);
    audio.preload = 'auto';
    previewAudioRef.current = audio;
    setPreviewVoiceId(id);
    setPreviewLoadingId(id);

    audio.onplaying = () => {
      if (previewAudioRef.current === audio) setPreviewLoadingId(null);
    };
    audio.onended = () => {
      if (previewAudioRef.current === audio) {
        previewAudioRef.current = null;
        setPreviewVoiceId(null);
        setPreviewLoadingId(null);
      }
    };
    audio.onerror = () => {
      if (previewAudioRef.current === audio) {
        previewAudioRef.current = null;
        setPreviewVoiceId(null);
        setPreviewLoadingId(null);
        setPreviewError('试听音频加载失败，链接可能已过期或音频源不可用');
      }
    };

    const playPromise = audio.play();
    if (playPromise) {
      playPromise.catch(() => {
        if (previewAudioRef.current === audio) {
          previewAudioRef.current = null;
          setPreviewVoiceId(null);
          setPreviewLoadingId(null);
          setPreviewError(
            audio.error
              ? '试听音频加载失败，链接可能已过期或音频源不可用'
              : '浏览器阻止了试听播放，请再次点击试听'
          );
        }
      });
    }
  };

  const handleLoadMore = async () => {
    if (loading || loadingMore || !hasMore || !nextCursor) return;
    const seq = requestSeqRef.current;
    setLoadingMore(true);
    setLoadMoreError(null);
    try {
      const params = buildParams(nextCursor);
      const res =
        tab === 'public'
          ? await api.playgroundPublicVoices(params)
          : await api.playgroundPrivateVoices(params);
      if (seq !== requestSeqRef.current) return;
      const incoming = Array.isArray(res.data) ? res.data : [];
      setVoices((prev) => {
        const seen = new Set(prev.map((v) => getVoiceId(v)));
        const additions = incoming.filter((v) => !seen.has(getVoiceId(v)));
        return [...prev, ...additions];
      });
      setHasMore(Boolean(res.has_more));
      setNextCursor(res.next_cursor ?? null);
    } catch (err) {
      if (seq !== requestSeqRef.current) return;
      setLoadMoreError(err instanceof Error && err.message ? err.message : '加载更多音色失败');
    } finally {
      if (seq === requestSeqRef.current) setLoadingMore(false);
    }
  };

  const handleSelectVoice = (voice: MossVoice) => {
    stopPreview();
    onSelect(voice);
    onClose();
  };

  const activeFilterCount = [
    filters.language,
    filters.gender,
    filters.ageRange,
    filters.sceneTag,
    filters.styleTag,
  ].filter(Boolean).length;

  const resetSearchAndFilters = () => {
    setKeyword('');
    setDebouncedKeyword('');
    setFilters(EMPTY_FILTERS);
  };

  const isSelected = (voice: MossVoice): boolean => {
    if (!selectedVoiceId) return false;
    return voice.voice_id === selectedVoiceId || voice.id === selectedVoiceId;
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-3 backdrop-blur-md sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="voice-picker-title"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-950/95 shadow-2xl shadow-black/70">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-800/80 px-4 py-4 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-cyan-400 text-slate-950 shadow-lg shadow-sky-500/20">
              <MicVocal className="h-5 w-5" strokeWidth={2.2} />
            </div>
            <div className="min-w-0">
              <h2 id="voice-picker-title" className="text-base font-semibold tracking-tight text-white">
                选择 MOSS 音色
              </h2>
              <p className="mt-0.5 truncate text-xs text-slate-500">
                浏览公开音色库与私有克隆音色，支持关键词搜索与多维筛选
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭音色选择器"
            className="shrink-0 rounded-lg border border-transparent p-2 text-slate-500 transition hover:border-slate-700 hover:bg-slate-900 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs + search + filter toggle */}
        <div className="space-y-3 border-b border-slate-800/80 px-4 py-3 sm:px-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            {/* Tabs */}
            <div className="inline-flex w-fit rounded-xl border border-slate-800/80 bg-slate-900/70 p-1">
              <button
                type="button"
                onClick={() => setTab('public')}
                aria-pressed={tab === 'public'}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  tab === 'public'
                    ? 'bg-gradient-to-r from-sky-500/25 to-cyan-500/15 text-sky-200 shadow-sm ring-1 ring-sky-500/30'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Globe className="h-3.5 w-3.5" />
                公开音色
              </button>
              <button
                type="button"
                onClick={() => setTab('private')}
                aria-pressed={tab === 'private'}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  tab === 'private'
                    ? 'bg-gradient-to-r from-sky-500/25 to-cyan-500/15 text-sky-200 shadow-sm ring-1 ring-sky-500/30'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Lock className="h-3.5 w-3.5" />
                私有音色
              </button>
            </div>

            <div className="flex flex-1 items-center gap-2 sm:flex-none">
              {/* Search */}
              <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
                <input
                  type="text"
                  value={keyword}
                  onChange={(event) => setKeyword(event.target.value)}
                  placeholder="搜索名称、voice_id 或标签"
                  aria-label="搜索音色"
                  className="h-9 w-full rounded-xl border border-slate-800/90 bg-slate-900/70 pl-9 pr-8 text-xs text-slate-100 placeholder:text-slate-600 outline-none transition focus:border-sky-500/60 focus:ring-2 focus:ring-sky-500/20"
                />
                {keyword && (
                  <button
                    type="button"
                    onClick={() => setKeyword('')}
                    aria-label="清空搜索"
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-500 transition hover:bg-slate-800 hover:text-slate-300"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>

              {/* Filter toggle */}
              <button
                type="button"
                onClick={() => setFiltersOpen((prev) => !prev)}
                aria-expanded={filtersOpen}
                className={`inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition ${
                  filtersOpen || activeFilterCount > 0
                    ? 'border-sky-500/40 bg-sky-500/10 text-sky-200'
                    : 'border-slate-800/90 bg-slate-900/70 text-slate-300 hover:border-slate-700 hover:text-slate-100'
                }`}
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                筛选
                {activeFilterCount > 0 && (
                  <span className="inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-sky-500 px-1 text-[10px] font-semibold text-slate-950">
                    {activeFilterCount}
                  </span>
                )}
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform ${filtersOpen ? 'rotate-180' : ''}`}
                />
              </button>
            </div>
          </div>

          {/* Collapsible quick filters */}
          {filtersOpen && (
            <div className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-slate-400">快速筛选</span>
                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setFilters(EMPTY_FILTERS)}
                    className="inline-flex items-center gap-1 text-[11px] text-sky-400 transition hover:text-sky-300"
                  >
                    <RefreshCw className="h-3 w-3" />
                    重置筛选
                  </button>
                )}
              </div>
              <div className="max-h-64 space-y-3 overflow-y-auto pr-1">
                {FILTER_GROUPS.map((group) => (
                  <div key={group.key} className="space-y-1.5">
                    <div className="text-[11px] font-medium text-slate-500">{group.title}</div>
                    <div className="flex flex-wrap gap-1.5">
                      {group.options.map((option) => {
                        const active = filters[group.key] === option.key;
                        return (
                          <button
                            key={`${group.key}-${option.key}`}
                            type="button"
                            aria-pressed={active}
                            onClick={() =>
                              setFilters((prev) => ({
                                ...prev,
                                [group.key]: prev[group.key] === option.key ? '' : option.key,
                              }))
                            }
                            className={`rounded-full border px-2.5 py-1 text-[11px] transition ${
                              active
                                ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                                : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700 hover:text-slate-200'
                            }`}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Scrollable content */}
        <div className="min-h-[260px] flex-1 overflow-y-auto px-4 py-4 sm:px-6">
          {previewError && (
            <div
              role="alert"
              className="mb-3 flex items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
            >
              <span className="flex min-w-0 items-center gap-2">
                <CircleAlert className="h-3.5 w-3.5 shrink-0" />
                <span className="break-words">{previewError}</span>
              </span>
              <button
                type="button"
                onClick={() => setPreviewError(null)}
                aria-label="关闭试听错误提示"
                className="shrink-0 rounded p-1 text-amber-300/80 transition hover:bg-amber-500/15 hover:text-amber-200"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          {loading ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {Array.from({ length: 6 }).map((_, index) => (
                <div
                  key={index}
                  className="animate-pulse rounded-2xl border border-slate-800/80 bg-slate-900/60 p-3.5"
                >
                  <div className="flex items-start gap-3">
                    <div className="h-11 w-11 shrink-0 rounded-xl bg-slate-800/80" />
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="h-3.5 w-2/3 rounded bg-slate-800/80" />
                      <div className="h-2.5 w-1/2 rounded bg-slate-800/60" />
                      <div className="flex gap-1.5">
                        <div className="h-4 w-10 rounded bg-slate-800/60" />
                        <div className="h-4 w-12 rounded bg-slate-800/60" />
                      </div>
                    </div>
                  </div>
                  <div className="mt-3 h-2 w-full rounded bg-slate-800/50" />
                  <div className="mt-4 flex gap-2">
                    <div className="h-9 w-20 rounded-lg bg-slate-800/60" />
                    <div className="h-9 flex-1 rounded-lg bg-slate-800/80" />
                  </div>
                </div>
              ))}
            </div>
          ) : error ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-800/80 bg-slate-900/40 px-6 py-12 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-rose-500/30 bg-rose-500/10 text-rose-300">
                <CircleAlert className="h-5 w-5" />
              </div>
              <div className="mt-4 text-sm font-semibold text-slate-200">
                {tab === 'public' ? '公开音色列表加载失败' : '私有音色列表加载失败'}
              </div>
              <p className="mt-1 max-w-md break-words text-xs leading-relaxed text-slate-400">
                {error.message}
              </p>
              {error.configHint && (
                <div className="mt-4 max-w-md rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-left text-xs leading-relaxed text-amber-200">
                  尚未配置可用的 MOSS 上游 API Key。请前往左侧导航的「密钥与上游」页面添加并启用至少一个上游节点，测试连接成功后返回重试。
                </div>
              )}
              <button
                type="button"
                onClick={() => setRetryNonce((n) => n + 1)}
                className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 px-3 py-1.5 text-xs font-medium text-sky-300 transition hover:bg-sky-500/20"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                重新加载
              </button>
            </div>
          ) : voices.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-800/80 bg-slate-900/40 px-6 py-12 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-700/80 bg-slate-800/60 text-slate-400">
                <Search className="h-5 w-5" />
              </div>
              <div className="mt-4 text-sm font-semibold text-slate-200">没有找到匹配的音色</div>
              <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-500">
                {tab === 'public'
                  ? '尝试更换关键词或重置筛选条件，浏览更多公开音色。'
                  : '当前账号下暂无可用的私有音色，或没有符合筛选条件的私有音色。可先在「音色库与克隆」中上传音频样本注册。'}
              </p>
              {(keyword || activeFilterCount > 0) && (
                <button
                  type="button"
                  onClick={resetSearchAndFilters}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-sky-500/40 hover:text-sky-300"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  清除搜索与筛选
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="mb-3 flex items-center justify-between gap-2 text-[11px] text-slate-500">
                <span>
                  已加载 {voices.length} 个{tab === 'public' ? '公开' : '私有'}音色
                  {hasMore ? ' · 还有更多' : ''}
                </span>
                <span className="hidden text-slate-600 sm:inline">
                  点击「试听」可预览音色，点击「选择此音色」即可使用
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
                {voices.map((voice, index) => (
                  <VoiceCard
                    key={`${getVoiceId(voice)}-${voice.id}-${index}`}
                    voice={voice}
                    selected={isSelected(voice)}
                    previewVoiceId={previewVoiceId}
                    previewLoadingId={previewLoadingId}
                    onPreview={togglePreview}
                    onSelect={handleSelectVoice}
                  />
                ))}
              </div>

              {loadMoreError && (
                <div
                  role="alert"
                  className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <CircleAlert className="h-3.5 w-3.5 shrink-0" />
                    <span className="break-words">{loadMoreError}</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleLoadMore}
                    disabled={loadingMore}
                    className="shrink-0 rounded-lg border border-rose-400/30 bg-rose-500/10 px-2 py-1 text-[11px] font-medium text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-50"
                  >
                    重试加载
                  </button>
                </div>
              )}

              {hasMore && nextCursor ? (
                <div className="mt-5 flex flex-col items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleLoadMore}
                    disabled={loadingMore}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700/80 bg-slate-900/70 px-4 py-2 text-xs font-medium text-slate-200 transition hover:border-sky-500/40 hover:bg-sky-500/10 hover:text-sky-200 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {loadingMore ? (
                      <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                    {loadingMore ? '正在加载...' : '加载更多'}
                  </button>
                  <span className="text-[11px] text-slate-600">按游标分页加载更多音色</span>
                </div>
              ) : (
                !hasMore &&
                voices.length > 0 && (
                  <div className="mt-5 text-center text-[11px] text-slate-600">
                    已加载全部 {voices.length} 个音色
                  </div>
                )
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export default VoicePickerModal;
