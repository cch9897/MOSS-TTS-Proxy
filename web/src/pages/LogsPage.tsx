import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  FileJson,
  FileSpreadsheet,
  Inbox,
  Loader2,
  RefreshCw,
  Search,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ClientKeyRecord,
  PaginatedLogsResponse,
  RequestLogQuery,
  RequestLogRecord,
  RequestMode,
  RequestSource,
} from '@shared/types';
import { api } from '../lib/api';
import {
  formatBytes,
  formatCompact,
  formatDateTime,
  formatLatency,
  formatNumber,
  formatRelativeTime,
} from '../lib/format';

type StatusFilter = 'all' | 'success' | 'error';
type SourceFilter = 'all' | RequestSource;
type NotifyType = 'success' | 'error' | 'info';

interface LogsPageProps {
  onNotify?: (type: NotifyType, msg: string) => void;
}

const MODE_LABEL: Record<RequestMode, string> = {
  sync_audio: 'SYNC',
  sync_url: 'SYNC',
  stream_pcm: 'PCM',
  stream_sse: 'SSE',
  async: 'ASYNC',
  multipart: 'UPLOAD',
  query: 'QUERY',
  other: 'OTHER',
};

const MODE_STYLE: Record<RequestMode, string> = {
  sync_audio: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  sync_url: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  stream_pcm: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30',
  stream_sse: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  async: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  multipart: 'bg-violet-500/15 text-violet-300 border-violet-500/30',
  query: 'bg-teal-500/15 text-teal-300 border-teal-500/30',
  other: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
};

function statusBadgeClass(statusCode: number): string {
  if (statusCode >= 500) return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
  if (statusCode >= 400) return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
  if (statusCode >= 300) return 'bg-sky-500/15 text-sky-300 border-sky-500/30';
  if (statusCode >= 200) return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
  return 'bg-slate-500/15 text-slate-300 border-slate-500/30';
}

function sourceBadgeClass(source: RequestSource): string {
  if (source === 'playground') return 'bg-fuchsia-500/15 text-fuchsia-300 border-fuchsia-500/30';
  return 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30';
}

function buildExportQuery(filters: {
  search: string;
  status: StatusFilter;
  source: SourceFilter;
  model: string;
  clientKeyId: string;
}): RequestLogQuery {
  return {
    search: filters.search.trim() || undefined,
    status: filters.status === 'all' ? undefined : filters.status,
    source: filters.source === 'all' ? undefined : filters.source,
    model: filters.model.trim() || undefined,
    clientKeyId: filters.clientKeyId || undefined,
  };
}

function Field({
  label,
  children,
  mono,
  breakAll,
}: {
  label: string;
  children: ReactNode;
  mono?: boolean;
  breakAll?: boolean;
}) {
  return (
    <div>
      <div className="text-[11px] uppercase tracking-wide text-slate-500">{label}</div>
      <div
        className={[
          'mt-0.5 text-sm text-slate-200',
          mono ? 'font-mono text-xs' : '',
          breakAll ? 'break-all' : 'break-words',
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {children}
      </div>
    </div>
  );
}

function MetricCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-2.5">
      <div className="text-[11px] text-slate-500">{label}</div>
      <div className="mt-0.5 text-sm font-semibold text-slate-100 tabular-nums">{value}</div>
      {sub ? <div className="mt-0.5 truncate text-[11px] text-slate-500">{sub}</div> : null}
    </div>
  );
}

export function LogsPage({ onNotify }: LogsPageProps) {
  // Filters
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [source, setSource] = useState<SourceFilter>('all');
  const [clientKeyId, setClientKeyId] = useState('');
  const [model, setModel] = useState('');

  // Pagination
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  // Data
  const [data, setData] = useState<PaginatedLogsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [keys, setKeys] = useState<ClientKeyRecord[]>([]);

  // UI
  const [selected, setSelected] = useState<RequestLogRecord | null>(null);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [cleanupDays, setCleanupDays] = useState('30');
  const [cleanupBusy, setCleanupBusy] = useState(false);
  const [copiedText, setCopiedText] = useState<string | null>(null);
  const copyTimer = useRef<number | null>(null);

  // Debounce search input
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = searchInput.trim();
      if (next !== search) {
        setSearch(next);
        setPage(1);
      }
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput, search]);

  // Load client keys for dropdown
  useEffect(() => {
    let cancelled = false;
    void api
      .listKeys()
      .then((res) => {
        if (!cancelled) setKeys(res.items ?? []);
      })
      .catch(() => {
        // Non-fatal: filter dropdown simply stays empty
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Load logs
  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.getLogs({
          page,
          pageSize,
          search: search || undefined,
          status,
          source,
          model: model.trim() || undefined,
          clientKeyId: clientKeyId || undefined,
        });
        if (!cancelled) setData(res);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '加载请求日志失败');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };
    void run();
    return () => {
      cancelled = true;
    };
  }, [page, pageSize, search, status, source, model, clientKeyId, refreshTick]);

  // Close drawer / modal on Escape
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (cleanupOpen) {
        setCleanupOpen(false);
        return;
      }
      if (selected) setSelected(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cleanupOpen, selected]);

  useEffect(() => {
    return () => {
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
    };
  }, []);

  // Distinct models seen on current page for datalist suggestions
  const modelSuggestions = useMemo(() => {
    const set = new Set<string>();
    for (const item of data?.items ?? []) {
      if (item.model) set.add(item.model);
    }
    return Array.from(set).sort();
  }, [data]);

  const total = data?.total ?? 0;
  const totalPages = Math.max(1, data?.totalPages ?? Math.ceil(total / pageSize));

  const exportQuery = useMemo(
    () => buildExportQuery({ search, status, source, model, clientKeyId }),
    [search, status, source, model, clientKeyId]
  );
  const csvUrl = useMemo(() => api.getLogsExportUrl('csv', exportQuery), [exportQuery]);
  const jsonUrl = useMemo(() => api.getLogsExportUrl('json', exportQuery), [exportQuery]);

  const refresh = useCallback(() => {
    setRefreshTick((v) => v + 1);
  }, []);

  const handleStatusChange = (value: StatusFilter) => {
    setStatus(value);
    setPage(1);
  };
  const handleSourceChange = (value: SourceFilter) => {
    setSource(value);
    setPage(1);
  };
  const handleClientKeyChange = (value: string) => {
    setClientKeyId(value);
    setPage(1);
  };
  const handleModelChange = (value: string) => {
    setModel(value);
    setPage(1);
  };
  const handlePageSizeChange = (value: number) => {
    setPageSize(value);
    setPage(1);
  };
  const resetFilters = () => {
    setSearchInput('');
    setSearch('');
    setStatus('all');
    setSource('all');
    setClientKeyId('');
    setModel('');
    setPage(1);
  };

  const copyToClipboard = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedText(text);
      if (copyTimer.current !== null) window.clearTimeout(copyTimer.current);
      copyTimer.current = window.setTimeout(() => setCopiedText(null), 1600);
    } catch {
      onNotify?.('error', '复制到剪贴板失败');
    }
  };

  const handleCleanup = async () => {
    const days = Number(cleanupDays);
    if (!Number.isFinite(days) || days < 1) {
      onNotify?.('error', '请输入大于等于 1 的保留天数');
      return;
    }
    setCleanupBusy(true);
    try {
      const res = await api.cleanupLogs(Math.floor(days));
      onNotify?.('success', `已清理 ${res.deleted} 条超过 ${Math.floor(days)} 天的日志`);
      setCleanupOpen(false);
      setSelected(null);
      setPage(1);
      setRefreshTick((v) => v + 1);
    } catch (err) {
      onNotify?.('error', err instanceof Error ? err.message : '清理日志失败');
    } finally {
      setCleanupBusy(false);
    }
  };

  const hasActiveFilters =
    searchInput.trim() !== '' ||
    status !== 'all' ||
    source !== 'all' ||
    clientKeyId !== '' ||
    model.trim() !== '';

  const metaJson = useMemo(() => {
    if (!selected?.requestMeta) return null;
    try {
      return JSON.stringify(selected.requestMeta, null, 2);
    } catch {
      return String(selected.requestMeta);
    }
  }, [selected]);

  const selectedIsError =
    selected !== null && (!selected.success || Boolean(selected.errorCode) || Boolean(selected.errorMessage));

  const inputSelectClass =
    'h-9 rounded-lg border border-slate-700/80 bg-slate-950/70 px-2.5 text-xs text-slate-200 outline-none transition focus:border-indigo-500/70 focus:ring-2 focus:ring-indigo-500/20';

  return (
    <div className="flex min-h-full flex-col gap-4 text-slate-200">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <div className="flex items-center gap-2">
            <Database className="h-5 w-5 text-indigo-400" />
            <h1 className="text-lg font-semibold tracking-tight text-slate-50">请求日志</h1>
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            浏览、筛选并检查所有代理与 Playground 请求的完整链路记录
          </p>
        </div>
        <div className="text-xs text-slate-500">
          共 <span className="font-semibold text-slate-200 tabular-nums">{formatNumber(total)}</span> 条记录
          {loading ? (
            <span className="ml-2 inline-flex items-center gap-1 text-indigo-300">
              <Loader2 className="h-3 w-3 animate-spin" /> 加载中
            </span>
          ) : null}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-3">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center">
          <div className="relative min-w-0 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="搜索请求 ID、模型、音色、接口、密钥、客户端 IP、输入文本、错误信息、任务 ID…"
              className="h-9 w-full rounded-lg border border-slate-700/80 bg-slate-950/70 pl-9 pr-9 text-xs text-slate-200 placeholder:text-slate-600 outline-none transition focus:border-indigo-500/70 focus:ring-2 focus:ring-indigo-500/20"
              aria-label="搜索日志"
            />
            {searchInput ? (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-500 transition hover:bg-slate-800 hover:text-slate-200"
                aria-label="清空搜索"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={status}
              onChange={(e) => handleStatusChange(e.target.value as StatusFilter)}
              className={inputSelectClass}
              aria-label="状态筛选"
            >
              <option value="all">全部状态</option>
              <option value="success">成功 (2xx)</option>
              <option value="error">失败 (错误)</option>
            </select>

            <select
              value={source}
              onChange={(e) => handleSourceChange(e.target.value as SourceFilter)}
              className={inputSelectClass}
              aria-label="来源筛选"
            >
              <option value="all">全部来源</option>
              <option value="proxy">Proxy</option>
              <option value="playground">Playground</option>
            </select>

            <select
              value={clientKeyId}
              onChange={(e) => handleClientKeyChange(e.target.value)}
              className={`${inputSelectClass} max-w-[190px]`}
              aria-label="客户端密钥筛选"
            >
              <option value="">全部客户端密钥</option>
              {keys.map((k) => (
                <option key={k.id} value={k.id}>
                  {k.name} ({k.keyPrefix}…)
                </option>
              ))}
            </select>

            <div className="relative">
              <input
                type="text"
                list="logs-model-suggestions"
                value={model}
                onChange={(e) => handleModelChange(e.target.value)}
                placeholder="模型 ID"
                className={`${inputSelectClass} w-40 pr-2`}
                aria-label="模型筛选"
              />
              <datalist id="logs-model-suggestions">
                {modelSuggestions.map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </div>

            {hasActiveFilters ? (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-700/80 px-2.5 text-xs text-slate-400 transition hover:border-slate-600 hover:bg-slate-800 hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" /> 重置
              </button>
            ) : null}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-3">
          <div className="text-[11px] text-slate-500">点击任意行查看完整请求详情与元数据</div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={refresh}
              disabled={loading}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 text-xs font-medium text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              刷新
            </button>

            <a
              href={csvUrl}
              download
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 text-xs font-medium text-slate-300 transition hover:border-emerald-500/50 hover:bg-emerald-500/10 hover:text-emerald-200"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              导出 CSV
            </a>

            <a
              href={jsonUrl}
              download
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 text-xs font-medium text-slate-300 transition hover:border-sky-500/50 hover:bg-sky-500/10 hover:text-sky-200"
            >
              <FileJson className="h-3.5 w-3.5" />
              导出 JSON
            </a>

            <button
              type="button"
              onClick={() => setCleanupOpen(true)}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 text-xs font-medium text-rose-300 transition hover:border-rose-500/50 hover:bg-rose-500/20 hover:text-rose-200"
            >
              <Trash2 className="h-3.5 w-3.5" />
              清理日志
            </button>
          </div>
        </div>
      </div>

      {error ? (
        <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="font-medium">加载日志失败</div>
            <div className="mt-0.5 break-words text-rose-300/90">{error}</div>
          </div>
          <button
            type="button"
            onClick={refresh}
            className="shrink-0 rounded-md border border-rose-500/40 px-2 py-1 text-[11px] text-rose-200 transition hover:bg-rose-500/20"
          >
            重试
          </button>
        </div>
      ) : null}

      {/* Data Table */}
      <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/40">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1040px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-800 bg-slate-900/80 text-[11px] uppercase tracking-wide text-slate-500">
                <th className="px-3 py-2.5 font-medium">时间</th>
                <th className="px-3 py-2.5 font-medium">来源 / 客户端密钥</th>
                <th className="px-3 py-2.5 font-medium">接口与模式</th>
                <th className="px-3 py-2.5 font-medium">模型 &amp; 音色</th>
                <th className="px-3 py-2.5 font-medium">状态码</th>
                <th className="px-3 py-2.5 font-medium">延迟</th>
                <th className="px-3 py-2.5 font-medium">用量</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {!data && loading ? (
                <tr>
                  <td colSpan={7} className="px-3 py-16 text-center text-slate-500">
                    <Loader2 className="mx-auto h-6 w-6 animate-spin text-indigo-400" />
                    <div className="mt-2 text-xs">正在加载请求日志…</div>
                  </td>
                </tr>
              ) : null}

              {data && data.items.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 py-16 text-center text-slate-500">
                    <Inbox className="mx-auto h-7 w-7 text-slate-600" />
                    <div className="mt-2 text-sm text-slate-400">没有符合条件的日志</div>
                    <div className="mt-1 text-xs text-slate-600">
                      {hasActiveFilters ? '尝试调整搜索关键词或筛选条件' : '发起请求后日志将显示在这里'}
                    </div>
                    {hasActiveFilters ? (
                      <button
                        type="button"
                        onClick={resetFilters}
                        className="mt-3 rounded-md border border-slate-700 px-2.5 py-1 text-xs text-slate-300 transition hover:bg-slate-800"
                      >
                        清除筛选
                      </button>
                    ) : null}
                  </td>
                </tr>
              ) : null}

              {data?.items.map((log) => (
                <tr
                  key={log.id}
                  tabIndex={0}
                  onClick={() => setSelected(log)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      setSelected(log);
                    }
                  }}
                  className={`cursor-pointer transition hover:bg-slate-800/50 focus:bg-slate-800/60 focus:outline-none ${
                    selected?.id === log.id ? 'bg-indigo-500/10' : ''
                  }`}
                >
                  {/* 时间 */}
                  <td className="whitespace-nowrap px-3 py-2.5 align-top">
                    <div className="font-mono text-[11px] text-slate-200">
                      {formatDateTime(log.createdAt)}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      {formatRelativeTime(log.createdAt)}
                    </div>
                  </td>

                  {/* 来源 / 客户端密钥 */}
                  <td className="px-3 py-2.5 align-top">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px] font-medium leading-none ${sourceBadgeClass(
                          log.source
                        )}`}
                      >
                        {log.source}
                      </span>
                    </div>
                    <div className="mt-1 max-w-[160px] truncate text-[11px] text-slate-300" title={log.clientKeyName ?? '无客户端密钥'}>
                      {log.clientKeyName ?? '未鉴权 / 无密钥'}
                    </div>
                    <div className="mt-0.5 font-mono text-[10px] text-slate-500">{log.clientIp || '-'}</div>
                  </td>

                  {/* 接口与模式 */}
                  <td className="px-3 py-2.5 align-top">
                    <div className="flex items-center gap-1.5">
                      <span className="inline-flex shrink-0 items-center rounded border border-slate-700 bg-slate-800/70 px-1 py-0.5 font-mono text-[10px] font-semibold text-slate-300">
                        {log.method}
                      </span>
                      <span
                        className={`inline-flex shrink-0 items-center rounded-full border px-1.5 py-0.5 text-[10px] font-semibold leading-none ${
                          MODE_STYLE[log.mode] ?? MODE_STYLE.other
                        }`}
                      >
                        {MODE_LABEL[log.mode] ?? 'OTHER'}
                      </span>
                    </div>
                    <div
                      className="mt-1 max-w-[220px] truncate font-mono text-[11px] text-slate-300"
                      title={`${log.endpoint}${log.queryString ? `?${log.queryString}` : ''}`}
                    >
                      {log.endpoint || '-'}
                    </div>
                  </td>

                  {/* 模型 & 音色 */}
                  <td className="px-3 py-2.5 align-top">
                    <div
                      className="max-w-[180px] truncate text-[11px] font-medium text-slate-200"
                      title={log.model ?? undefined}
                    >
                      {log.model || <span className="text-slate-600">-</span>}
                    </div>
                    <div
                      className="mt-0.5 max-w-[180px] truncate font-mono text-[10px] text-slate-500"
                      title={log.voiceId ?? undefined}
                    >
                      {log.voiceId ? `voice: ${log.voiceId}` : 'voice: -'}
                    </div>
                  </td>

                  {/* 状态码 */}
                  <td className="px-3 py-2.5 align-top">
                    <span
                      className={`inline-flex items-center rounded-md border px-2 py-0.5 font-mono text-[11px] font-bold tabular-nums ${statusBadgeClass(
                        log.statusCode
                      )}`}
                    >
                      {log.statusCode || '-'}
                    </span>
                  </td>

                  {/* 延迟 */}
                  <td className="whitespace-nowrap px-3 py-2.5 align-top">
                    <div className="flex items-center gap-1 text-[11px] font-medium text-slate-200 tabular-nums">
                      <Timer className="h-3 w-3 text-slate-500" />
                      {formatLatency(log.latencyMs)}
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-500 tabular-nums">
                      TTFB {log.ttfbMs !== null ? formatLatency(log.ttfbMs) : '-'}
                    </div>
                  </td>

                  {/* 用量 */}
                  <td className="whitespace-nowrap px-3 py-2.5 align-top">
                    <div className="text-[11px] text-slate-200 tabular-nums">
                      {formatNumber(log.inputCharacters)} 字符
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-400 tabular-nums">
                      {formatNumber(log.totalTokens)} tokens
                    </div>
                    <div className="mt-0.5 text-[10px] text-slate-500 tabular-nums">
                      {formatBytes(log.responseBytes)}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Pagination Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 bg-slate-900/60 px-3 py-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-2 text-slate-500">
            <span>每页</span>
            <select
              value={pageSize}
              onChange={(e) => handlePageSizeChange(Number(e.target.value))}
              className="h-8 rounded-lg border border-slate-700/80 bg-slate-950/70 px-2 text-xs text-slate-200 outline-none focus:border-indigo-500/70"
              aria-label="每页条数"
            >
              <option value={25}>25 条</option>
              <option value={50}>50 条</option>
              <option value={100}>100 条</option>
            </select>
            <span className="hidden sm:inline">·</span>
            <span className="tabular-nums">
              共 {formatNumber(total)} 条，第 {page} / {totalPages} 页
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={loading || page <= 1}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 text-xs text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" /> 上一页
            </button>
            <span className="min-w-[64px] px-1 text-center font-mono text-[11px] text-slate-400 tabular-nums">
              {page} / {totalPages}
            </span>
            <button
              type="button"
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={loading || page >= totalPages}
              className="inline-flex h-8 items-center gap-1 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 text-xs text-slate-300 transition hover:border-slate-600 hover:bg-slate-800 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
            >
              下一页 <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Slide-over Detail Drawer */}
      {selected ? (
        <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="请求详情">
          <div
            className="fixed inset-0 bg-black/60 backdrop-blur-sm"
            onClick={() => setSelected(null)}
          />
          <aside className="relative flex h-full w-full max-w-xl flex-col border-l border-slate-800 bg-slate-950 shadow-2xl">
            {/* Drawer Header */}
            <div className="flex items-start justify-between gap-3 border-b border-slate-800 px-5 py-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-slate-100">请求详情</h2>
                  <span
                    className={`inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-bold ${statusBadgeClass(
                      selected.statusCode
                    )}`}
                  >
                    {selected.statusCode || '-'}
                  </span>
                  <span
                    className={`inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${
                      MODE_STYLE[selected.mode] ?? MODE_STYLE.other
                    }`}
                  >
                    {MODE_LABEL[selected.mode] ?? 'OTHER'}
                  </span>
                </div>
                <div className="mt-1 truncate font-mono text-[11px] text-slate-500" title={selected.id}>
                  {selected.id}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelected(null)}
                className="shrink-0 rounded-lg border border-slate-800 p-1.5 text-slate-400 transition hover:border-slate-700 hover:bg-slate-800 hover:text-slate-100"
                aria-label="关闭详情"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Drawer Body */}
            <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
              {/* Error Alert */}
              {selectedIsError ? (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-300">
                    <AlertTriangle className="h-4 w-4" />
                    请求失败
                  </div>
                  {selected.errorCode ? (
                    <div className="mt-2 text-[11px] text-rose-300/80">
                      错误码：
                      <span className="ml-1 rounded bg-rose-500/15 px-1.5 py-0.5 font-mono text-rose-200">
                        {selected.errorCode}
                      </span>
                    </div>
                  ) : null}
                  {selected.errorMessage ? (
                    <div className="mt-2 break-words rounded-lg bg-rose-950/40 px-3 py-2 font-mono text-[11px] text-rose-200">
                      {selected.errorMessage}
                    </div>
                  ) : null}
                  {!selected.errorCode && !selected.errorMessage ? (
                    <div className="mt-1.5 text-[11px] text-rose-300/80">未返回具体错误信息</div>
                  ) : null}
                </div>
              ) : null}

              {/* Basic Info */}
              <section>
                <h3 className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  基本信息
                </h3>
                <div className="grid grid-cols-1 gap-x-4 gap-y-3 rounded-xl border border-slate-800 bg-slate-900/40 p-3.5 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <Field label="Request ID" mono breakAll>
                      {selected.id}
                    </Field>
                  </div>
                  <Field label="时间">
                    <span className="font-mono text-xs">{formatDateTime(selected.createdAt)}</span>
                    <span className="ml-1.5 text-[11px] text-slate-500">
                      ({formatRelativeTime(selected.createdAt)})
                    </span>
                  </Field>
                  <Field label="来源">
                    <span
                      className={`inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px] font-medium ${sourceBadgeClass(
                        selected.source
                      )}`}
                    >
                      {selected.source}
                    </span>
                  </Field>
                  <Field label="客户端密钥">
                    {selected.clientKeyName ?? '未鉴权 / 无密钥'}
                    {selected.clientKeyId ? (
                      <span className="ml-1.5 font-mono text-[10px] text-slate-500">
                        #{selected.clientKeyId}
                      </span>
                    ) : null}
                  </Field>
                  <Field label="客户端 IP" mono>
                    {selected.clientIp || '-'}
                  </Field>
                  <Field label="上游名称">{selected.upstreamName ?? '-'}</Field>
                </div>
              </section>

              {/* HTTP Info */}
              <section>
                <h3 className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  接口与响应
                </h3>
                <div className="grid grid-cols-1 gap-x-4 gap-y-3 rounded-xl border border-slate-800 bg-slate-900/40 p-3.5 sm:grid-cols-2">
                  <Field label="HTTP 方法">
                    <span className="inline-flex items-center rounded border border-slate-700 bg-slate-800/70 px-1.5 py-0.5 font-mono text-[11px] font-semibold text-slate-300">
                      {selected.method}
                    </span>
                  </Field>
                  <Field label="状态码">
                    <span
                      className={`inline-flex items-center rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-bold ${statusBadgeClass(
                        selected.statusCode
                      )}`}
                    >
                      {selected.statusCode || '-'}
                    </span>
                  </Field>
                  <div className="sm:col-span-2">
                    <Field label="端点" mono breakAll>
                      {selected.endpoint || '-'}
                    </Field>
                  </div>
                  <div className="sm:col-span-2">
                    <Field label="查询字符串" mono breakAll>
                      {selected.queryString ? selected.queryString : <span className="text-slate-600">-</span>}
                    </Field>
                  </div>
                  <Field label="请求模式">
                    <span
                      className={`inline-flex items-center rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${
                        MODE_STYLE[selected.mode] ?? MODE_STYLE.other
                      }`}
                    >
                      {MODE_LABEL[selected.mode] ?? 'OTHER'}
                    </span>
                    <span className="ml-1.5 font-mono text-[10px] text-slate-500">{selected.mode}</span>
                  </Field>
                  <Field label="响应格式">{selected.responseFormat || '-'}</Field>
                  <div className="sm:col-span-2">
                    <Field label="Task ID">
                      {selected.taskId ? (
                        <span className="inline-flex max-w-full items-center gap-1.5">
                          <span className="break-all rounded bg-slate-800/80 px-1.5 py-0.5 font-mono text-[11px] text-slate-200">
                            {selected.taskId}
                          </span>
                          <button
                            type="button"
                            onClick={() => void copyToClipboard(selected.taskId as string)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-700 px-1.5 py-0.5 text-[10px] text-slate-400 transition hover:border-slate-600 hover:bg-slate-800 hover:text-slate-200"
                            aria-label="复制 Task ID"
                          >
                            {copiedText === selected.taskId ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-400" /> 已复制
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" /> 复制
                              </>
                            )}
                          </button>
                        </span>
                      ) : (
                        <span className="text-slate-600">-</span>
                      )}
                    </Field>
                  </div>
                </div>
              </section>

              {/* Timing Metrics */}
              <section>
                <h3 className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  耗时指标
                </h3>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <MetricCard label="总延迟" value={formatLatency(selected.latencyMs)} />
                  <MetricCard
                    label="TTFB"
                    value={selected.ttfbMs !== null ? formatLatency(selected.ttfbMs) : '-'}
                  />
                  <MetricCard label="请求大小" value={formatBytes(selected.requestBytes)} />
                  <MetricCard label="响应大小" value={formatBytes(selected.responseBytes)} />
                </div>
              </section>

              {/* Usage Metrics */}
              <section>
                <h3 className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  用量统计
                </h3>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <MetricCard label="输入字符" value={formatNumber(selected.inputCharacters)} />
                  <MetricCard label="Prompt Tokens" value={formatNumber(selected.promptTokens)} />
                  <MetricCard label="Completion Tokens" value={formatNumber(selected.completionTokens)} />
                  <MetricCard
                    label="Total Tokens"
                    value={formatNumber(selected.totalTokens)}
                    sub={formatCompact(selected.totalTokens)}
                  />
                </div>
              </section>

              {/* Input Text Preview */}
              {selected.inputPreview ? (
                <section>
                  <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    输入文本预览
                  </h3>
                  <div className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-xl border border-slate-800 bg-slate-900/60 p-3 text-xs leading-relaxed text-slate-200">
                    {selected.inputPreview}
                  </div>
                </section>
              ) : null}

              {/* Request Metadata */}
              {metaJson ? (
                <section>
                  <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    请求元数据 (JSON)
                  </h3>
                  <pre className="max-h-72 overflow-auto rounded-xl border border-slate-800 bg-slate-900/60 p-3 font-mono text-[11px] leading-relaxed text-slate-300">
                    {metaJson}
                  </pre>
                </section>
              ) : null}
            </div>
          </aside>
        </div>
      ) : null}

      {/* Cleanup Modal */}
      {cleanupOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="清理日志"
        >
          <div className="fixed inset-0 bg-black/60 backdrop-blur-sm" onClick={() => !cleanupBusy && setCleanupOpen(false)} />
          <div className="relative w-full max-w-sm rounded-xl border border-slate-800 bg-slate-900 p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-500/15 text-rose-300">
                  <Trash2 className="h-4 w-4" />
                </span>
                <div>
                  <h3 className="text-sm font-semibold text-slate-100">清理历史日志</h3>
                  <p className="text-[11px] text-slate-500">此操作不可恢复</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !cleanupBusy && setCleanupOpen(false)}
                className="rounded-lg p-1 text-slate-500 transition hover:bg-slate-800 hover:text-slate-200"
                aria-label="关闭清理弹窗"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4">
              <label htmlFor="cleanup-days" className="text-xs text-slate-400">
                删除早于多少天前的日志
              </label>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  id="cleanup-days"
                  type="number"
                  min={1}
                  max={3650}
                  step={1}
                  value={cleanupDays}
                  onChange={(e) => setCleanupDays(e.target.value)}
                  className="h-9 w-28 rounded-lg border border-slate-700 bg-slate-950/70 px-2.5 text-sm text-slate-100 outline-none focus:border-indigo-500/70 focus:ring-2 focus:ring-indigo-500/20"
                />
                <span className="text-xs text-slate-400">天前</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {[7, 30, 90, 180].map((d) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setCleanupDays(String(d))}
                    className={`rounded-md border px-2 py-0.5 text-[11px] transition ${
                      cleanupDays === String(d)
                        ? 'border-indigo-500/60 bg-indigo-500/15 text-indigo-200'
                        : 'border-slate-700 text-slate-400 hover:border-slate-600 hover:bg-slate-800 hover:text-slate-200'
                    }`}
                  >
                    {d} 天
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-4 rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200/90">
              将永久删除创建时间早于 {cleanupDays || '?'} 天前的请求日志，删除后无法找回。
            </div>

            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setCleanupOpen(false)}
                disabled={cleanupBusy}
                className="inline-flex h-9 items-center rounded-lg border border-slate-700 bg-slate-900 px-3 text-xs font-medium text-slate-300 transition hover:bg-slate-800 disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleCleanup()}
                disabled={cleanupBusy}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-rose-600 px-3 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {cleanupBusy ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> 清理中…
                  </>
                ) : (
                  <>
                    <Trash2 className="h-3.5 w-3.5" /> 确认清理
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      ) : null}

    </div>
  );
}
