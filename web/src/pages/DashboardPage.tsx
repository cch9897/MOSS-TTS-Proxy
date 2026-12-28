import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CheckCircle2,
  Clock,
  Coins,
  KeyRound,
  Network,
  Play,
  RefreshCw,
  Server,
  Timer,
  Type,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  BreakdownItem,
  OverviewStats,
  PaginatedLogsResponse,
  StatsBreakdown,
  StatsRange,
  SystemInfo,
  TimeSeriesPoint,
} from '@shared/types';
import { api } from '../lib/api';
import {
  formatBytes,
  formatCompact,
  formatDateTime,
  formatLatency,
  formatNumber,
  formatPercent,
  formatUptime,
} from '../lib/format';

type DashboardTab = 'playground' | 'logs' | 'keys' | 'settings';
type ChartMetric = 'requests' | 'characters' | 'tokens';

interface DashboardPageProps {
  onNavigate?: (tab: DashboardTab) => void;
}

const RANGE_OPTIONS: Array<{ value: StatsRange; label: string }> = [
  { value: '24h', label: '近24小时' },
  { value: '7d', label: '近7天' },
  { value: '30d', label: '近30天' },
  { value: 'all', label: '全部' },
];

const METRIC_OPTIONS: Array<{ value: ChartMetric; label: string }> = [
  { value: 'requests', label: '请求数' },
  { value: 'characters', label: '合成字符数' },
  { value: 'tokens', label: 'Token 用量' },
];

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function formatClock(ts: number): string {
  const d = new Date(ts);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function formatShortTime(ts: number): string {
  const d = new Date(ts);
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function formatBucketLabel(ts: number, range: StatsRange): string {
  const d = new Date(ts);
  if (range === '24h') return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  if (range === '7d') {
    return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())} ${pad2(d.getHours())}:00`;
  }
  if (range === '30d') return `${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`;
  return `${d.getFullYear()}/${pad2(d.getMonth() + 1)}/${pad2(d.getDate())}`;
}

function statusTone(statusCode: number): string {
  if (statusCode >= 500) return 'border-rose-500/30 bg-rose-500/10 text-rose-300';
  if (statusCode >= 400) return 'border-amber-500/30 bg-amber-500/10 text-amber-300';
  if (statusCode >= 300) return 'border-sky-500/30 bg-sky-500/10 text-sky-300';
  return 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';
}

function statusBarTone(statusCode: number): string {
  if (statusCode >= 500) return 'bg-rose-500';
  if (statusCode >= 400) return 'bg-amber-500';
  if (statusCode >= 300) return 'bg-sky-500';
  return 'bg-emerald-500';
}

function KpiCard({
  icon: Icon,
  label,
  value,
  sub,
  accent,
}: {
  icon: LucideIcon;
  label: string;
  value: ReactNode;
  sub: ReactNode;
  accent: string;
}) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-900 p-4 shadow-sm transition-colors hover:border-slate-700">
      <div className="flex items-start justify-between gap-3">
        <span className="text-xs font-medium text-slate-400">{label}</span>
        <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${accent}`}>
          <Icon className="h-4 w-4" />
        </span>
      </div>
      <div className="mt-2 text-2xl font-semibold tracking-tight text-slate-50">{value}</div>
      <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400">
        {sub}
      </div>
    </div>
  );
}

function SectionCard({
  title,
  subtitle,
  action,
  children,
  className = '',
}: {
  title: string;
  subtitle?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`rounded-xl border border-slate-800 bg-slate-900 p-4 shadow-sm ${className}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-100">{title}</h2>
          {subtitle ? <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p> : null}
        </div>
        {action}
      </div>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function EmptyHint({ text }: { text: string }) {
  return (
    <div className="flex h-36 items-center justify-center rounded-lg border border-dashed border-slate-800 text-xs text-slate-500">
      {text}
    </div>
  );
}

interface ChartTooltipEntry {
  name?: string;
  value?: number | string;
  color?: string;
}

function ChartTooltip({
  active,
  payload,
  label,
  metric,
}: {
  active?: boolean;
  payload?: ChartTooltipEntry[];
  label?: string | number;
  metric: ChartMetric;
}) {
  if (!active || !payload || payload.length === 0) return null;
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-950/95 px-3 py-2 text-xs shadow-xl">
      <div className="mb-1.5 font-medium text-slate-300">{String(label ?? '')}</div>
      <div className="space-y-1">
        {payload.map((entry, idx) => {
          const numeric = Number(entry.value) || 0;
          const display =
            metric === 'requests'
              ? `${formatNumber(numeric)} 次`
              : metric === 'characters'
                ? `${formatCompact(numeric)} 字`
                : `${formatCompact(numeric)} tokens`;
          return (
            <div key={`${entry.name ?? 'item'}-${idx}`} className="flex items-center justify-between gap-5">
              <span className="flex items-center gap-1.5 text-slate-400">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: entry.color ?? '#94a3b8' }}
                />
                {entry.name ?? ''}
              </span>
              <span className="font-mono text-slate-100">{display}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-5" aria-hidden="true">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {Array.from({ length: 6 }).map((_, idx) => (
          <div key={idx} className="rounded-xl border border-slate-800 bg-slate-900 p-4">
            <div className="flex items-start justify-between">
              <div className="h-3 w-20 animate-pulse rounded bg-slate-800" />
              <div className="h-8 w-8 animate-pulse rounded-lg bg-slate-800" />
            </div>
            <div className="mt-3 h-7 w-28 animate-pulse rounded bg-slate-800" />
            <div className="mt-3 h-3 w-36 animate-pulse rounded bg-slate-800/70" />
          </div>
        ))}
      </div>
      <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <div className="flex items-center justify-between gap-4">
          <div className="h-4 w-24 animate-pulse rounded bg-slate-800" />
          <div className="h-7 w-56 animate-pulse rounded-lg bg-slate-800" />
        </div>
        <div className="mt-5 h-[300px] animate-pulse rounded-lg bg-slate-800/50" />
      </div>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {Array.from({ length: 2 }).map((_, idx) => (
          <div key={idx} className="rounded-xl border border-slate-800 bg-slate-900 p-4">
            <div className="h-4 w-28 animate-pulse rounded bg-slate-800" />
            <div className="mt-4 space-y-3">
              {Array.from({ length: 4 }).map((__, row) => (
                <div key={row} className="h-11 animate-pulse rounded-lg bg-slate-800/60" />
              ))}
            </div>
          </div>
        ))}
      </div>
      <div className="rounded-xl border border-slate-800 bg-slate-900 p-4">
        <div className="flex items-center justify-between">
          <div className="h-4 w-24 animate-pulse rounded bg-slate-800" />
          <div className="h-7 w-28 animate-pulse rounded-lg bg-slate-800" />
        </div>
        <div className="mt-4 space-y-2">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div key={idx} className="h-9 animate-pulse rounded bg-slate-800/50" />
          ))}
        </div>
      </div>
    </div>
  );
}

export function DashboardPage({ onNavigate }: DashboardPageProps) {
  const [range, setRange] = useState<StatsRange>('24h');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [chartMetric, setChartMetric] = useState<ChartMetric>('requests');

  const [overview, setOverview] = useState<OverviewStats | null>(null);
  const [timeSeries, setTimeSeries] = useState<{ points: TimeSeriesPoint[] } | null>(null);
  const [breakdown, setBreakdown] = useState<StatsBreakdown | null>(null);
  const [logs, setLogs] = useState<PaginatedLogsResponse | null>(null);
  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<number | null>(null);

  const seqRef = useRef(0);
  const hasLoadedRef = useRef(false);

  const fetchAll = useCallback(async () => {
    const seq = ++seqRef.current;
    const background = hasLoadedRef.current;
    if (background) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    setError(null);

    try {
      const [overviewRes, timeSeriesRes, breakdownRes, logsRes, systemInfoRes] = await Promise.all([
        api.getOverview(range),
        api.getTimeSeries(range),
        api.getBreakdown(range),
        api.getLogs({ page: 1, pageSize: 8 }),
        api.getSystemInfo(),
      ]);

      if (seq !== seqRef.current) return;

      setOverview(overviewRes);
      setTimeSeries(timeSeriesRes);
      setBreakdown(breakdownRes);
      setLogs(logsRes);
      setSystemInfo(systemInfoRes);
      setLastUpdated(Date.now());
      hasLoadedRef.current = true;
    } catch (err) {
      if (seq !== seqRef.current) return;
      setError(err instanceof Error ? err.message : '加载仪表盘数据失败，请稍后重试');
    } finally {
      if (seq === seqRef.current) {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, [range]);

  // Initial load and range changes.
  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  // Auto-refresh every 15 seconds.
  useEffect(() => {
    if (!autoRefresh) return;
    const timer = window.setInterval(() => {
      void fetchAll();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [autoRefresh, fetchAll]);

  // Invalidate in-flight requests on unmount.
  useEffect(() => {
    return () => {
      seqRef.current += 1;
    };
  }, []);

  const chartData = useMemo(() => {
    const points = [...(timeSeries?.points ?? [])].sort((a, b) => a.timestamp - b.timestamp);
    return points.map((point) => ({
      label: formatBucketLabel(point.timestamp, range),
      requests: point.requests,
      success: point.successRequests,
      error: point.errorRequests,
      characters: point.inputCharacters,
      tokens: point.totalTokens,
    }));
  }, [timeSeries, range]);

  const models = useMemo<BreakdownItem[]>(() => {
    return [...(breakdown?.byModel ?? [])].sort((a, b) => b.requests - a.requests);
  }, [breakdown]);

  const clientKeys = useMemo<BreakdownItem[]>(() => {
    return [...(breakdown?.byClientKey ?? [])].sort((a, b) => b.requests - a.requests);
  }, [breakdown]);

  const endpoints = useMemo<BreakdownItem[]>(() => {
    return [...(breakdown?.byEndpoint ?? [])].sort((a, b) => b.requests - a.requests);
  }, [breakdown]);

  const statuses = useMemo(() => {
    return [...(breakdown?.byStatus ?? [])].sort((a, b) => b.count - a.count);
  }, [breakdown]);

  const maxModelRequests = Math.max(1, ...models.map((item) => item.requests));
  const maxEndpointRequests = Math.max(1, ...endpoints.map((item) => item.requests));
  const totalStatusCount = statuses.reduce((sum, item) => sum + item.count, 0);
  const recentLogs = logs?.items ?? [];

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 p-4 text-slate-100 sm:p-6">
      {/* Header & Controls */}
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold text-slate-100">总览仪表盘</h1>
          <p className="mt-1 text-sm text-slate-400">
            实时监控 MOSS-TTS 代理流量、延迟与上游健康状态
          </p>
          {systemInfo ? (
            <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-500">
              <span>版本 v{systemInfo.version}</span>
              <span>Node {systemInfo.nodeVersion}</span>
              <span>运行 {formatUptime(systemInfo.uptimeSec)}</span>
              <span>日志 {formatNumber(systemInfo.totalLogsCount)} 条</span>
              <span>数据库 {formatBytes(systemInfo.databaseSizeBytes)}</span>
            </div>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="flex rounded-lg border border-slate-800 bg-slate-900 p-0.5"
            role="group"
            aria-label="统计时间范围"
          >
            {RANGE_OPTIONS.map((option) => {
              const active = range === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => setRange(option.value)}
                  aria-pressed={active}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? 'bg-indigo-500/20 text-indigo-200 shadow-sm'
                      : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => void fetchAll()}
            disabled={loading || refreshing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-slate-700 hover:bg-slate-800 hover:text-slate-100 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading || refreshing ? 'animate-spin' : ''}`} />
            刷新
          </button>

          <button
            type="button"
            onClick={() => setAutoRefresh((prev) => !prev)}
            aria-pressed={autoRefresh}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
              autoRefresh
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/15'
                : 'border-slate-800 bg-slate-900 text-slate-400 hover:border-slate-700 hover:text-slate-200'
            }`}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${
                autoRefresh ? 'bg-emerald-400' : 'bg-slate-600'
              }`}
            />
            自动刷新 15s
          </button>

          {lastUpdated ? (
            <span className="ml-0.5 text-[11px] text-slate-500">
              更新于 {formatClock(lastUpdated)}
            </span>
          ) : null}
        </div>
      </div>

      {/* Error Banner */}
      {error ? (
        <div className="flex flex-col gap-3 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-300" />
            <div>
              <div className="text-sm font-semibold text-rose-200">数据加载失败</div>
              <p className="mt-0.5 text-xs text-rose-200/70">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void fetchAll()}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-1.5 text-xs font-medium text-rose-100 transition-colors hover:bg-rose-500/30"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            重试
          </button>
        </div>
      ) : null}

      {loading && !overview ? (
        <DashboardSkeleton />
      ) : overview ? (
        <>
          {/* First-run Setup Banner */}
          {overview.totalUpstreams === 0 ? (
            <div className="overflow-hidden rounded-xl border border-amber-500/30 bg-gradient-to-r from-amber-500/10 via-slate-900 to-slate-900 p-4 sm:p-5">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-300">
                    <KeyRound className="h-5 w-5" />
                  </div>
                  <div>
                    <h2 className="text-sm font-semibold text-amber-100">
                      尚未配置 MOSS 上游服务
                    </h2>
                    <p className="mt-1 text-xs leading-relaxed text-slate-400">
                      请前往「密钥与上游」添加 MOSS API Key，代理与 Playground 才能正常转发请求并统计用量。
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate?.('keys')}
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-amber-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400"
                >
                  <KeyRound className="h-3.5 w-3.5" />
                  前往添加 API Key
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ) : null}

          {/* 6 KPI Stat Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <KpiCard
              icon={Activity}
              label="总请求数"
              value={formatNumber(overview.totalRequests)}
              accent="bg-indigo-500/10 text-indigo-300"
              sub={
                <span className="inline-flex items-center gap-1 rounded-md bg-indigo-500/10 px-1.5 py-0.5 font-medium text-indigo-300">
                  <Clock className="h-3 w-3" />
                  近1小时 +{formatNumber(overview.requestsLastHour)}
                </span>
              }
            />
            <KpiCard
              icon={CheckCircle2}
              label="请求成功率"
              value={formatPercent(overview.successRate)}
              accent="bg-emerald-500/10 text-emerald-300"
              sub={
                <>
                  <span>
                    失败次数{' '}
                    <span className="font-mono text-rose-300">
                      {formatNumber(overview.errorRequests)}
                    </span>
                  </span>
                  <span className="text-slate-600">·</span>
                  <span>成功 {formatNumber(overview.successRequests)}</span>
                </>
              }
            />
            <KpiCard
              icon={Type}
              label="合成字符数"
              value={
                <span title={formatNumber(overview.totalInputCharacters)}>
                  {formatCompact(overview.totalInputCharacters)}
                </span>
              }
              accent="bg-sky-500/10 text-sky-300"
              sub={<span>累计送入 TTS 的输入字符总数</span>}
            />
            <KpiCard
              icon={Coins}
              label="Token 总消耗"
              value={
                <span title={formatNumber(overview.totalTokens)}>
                  {formatCompact(overview.totalTokens)}
                </span>
              }
              accent="bg-amber-500/10 text-amber-300"
              sub={
                <>
                  <span>
                    Prompt{' '}
                    <span className="font-mono text-slate-300">
                      {formatCompact(overview.totalPromptTokens)}
                    </span>
                  </span>
                  <span className="text-slate-600">·</span>
                  <span>
                    Completion{' '}
                    <span className="font-mono text-slate-300">
                      {formatCompact(overview.totalCompletionTokens)}
                    </span>
                  </span>
                </>
              }
            />
            <KpiCard
              icon={Timer}
              label="平均响应延迟"
              value={formatLatency(overview.avgLatencyMs)}
              accent="bg-violet-500/10 text-violet-300"
              sub={
                <>
                  <span>
                    P95{' '}
                    <span className="font-mono text-slate-300">
                      {formatLatency(overview.p95LatencyMs)}
                    </span>
                  </span>
                  <span className="text-slate-600">·</span>
                  <span>
                    Avg TTFB{' '}
                    <span className="font-mono text-slate-300">
                      {formatLatency(overview.avgTtfbMs)}
                    </span>
                  </span>
                </>
              }
            />
            <KpiCard
              icon={Network}
              label="流量与节点"
              value={formatBytes(overview.totalResponseBytes)}
              accent="bg-teal-500/10 text-teal-300"
              sub={
                <>
                  <span className="inline-flex items-center gap-1">
                    <Server className="h-3 w-3 text-slate-500" />
                    健康上游{' '}
                    <span className="font-mono text-slate-300">
                      {overview.healthyUpstreams}/{overview.totalUpstreams}
                    </span>
                  </span>
                  <span className="text-slate-600">·</span>
                  <span className="inline-flex items-center gap-1">
                    <KeyRound className="h-3 w-3 text-slate-500" />
                    活跃密钥{' '}
                    <span className="font-mono text-slate-300">
                      {overview.activeClientKeys}/{overview.totalClientKeys}
                    </span>
                  </span>
                </>
              }
            />
          </div>

          {/* Main Trend Chart */}
          <SectionCard
            title="请求趋势"
            subtitle={
              chartMetric === 'requests'
                ? '成功与失败请求随时间的变化'
                : chartMetric === 'characters'
                  ? '合成字符数随时间的变化'
                  : 'Token 用量随时间的变化'
            }
            action={
              <div
                className="flex w-fit rounded-lg border border-slate-800 bg-slate-950/60 p-0.5"
                role="group"
                aria-label="趋势指标"
              >
                {METRIC_OPTIONS.map((option) => {
                  const active = chartMetric === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => setChartMetric(option.value)}
                      aria-pressed={active}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                        active
                          ? 'bg-slate-700/70 text-slate-100'
                          : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
            }
          >
            {chartData.length === 0 ? (
              <EmptyHint text="当前时间范围内暂无趋势数据" />
            ) : (
              <div className="h-[320px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={chartData} margin={{ top: 8, right: 12, left: 0, bottom: 0 }}>
                    <defs>
                      <linearGradient id="dashGradSuccess" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#34d399" stopOpacity={0.45} />
                        <stop offset="95%" stopColor="#34d399" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="dashGradError" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#f87171" stopOpacity={0.4} />
                        <stop offset="95%" stopColor="#f87171" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="dashGradCharacters" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#818cf8" stopOpacity={0.45} />
                        <stop offset="95%" stopColor="#818cf8" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="dashGradTokens" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#fbbf24" stopOpacity={0.45} />
                        <stop offset="95%" stopColor="#fbbf24" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fill: '#64748b', fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                      interval="preserveStartEnd"
                      minTickGap={24}
                    />
                    <YAxis
                      tick={{ fill: '#64748b', fontSize: 11 }}
                      tickLine={false}
                      axisLine={false}
                      width={52}
                      tickFormatter={(value: number) => formatCompact(Number(value) || 0)}
                      allowDecimals={false}
                    />
                    <Tooltip
                      content={<ChartTooltip metric={chartMetric} />}
                      cursor={{ stroke: '#334155', strokeDasharray: '3 3' }}
                    />
                    <Legend
                      iconType="circle"
                      iconSize={8}
                      wrapperStyle={{ fontSize: 12, color: '#94a3b8', paddingTop: 8 }}
                    />
                    {chartMetric === 'requests' ? (
                      <>
                        <Area
                          type="monotone"
                          dataKey="success"
                          name="成功"
                          stackId="requests"
                          stroke="#34d399"
                          strokeWidth={2}
                          fill="url(#dashGradSuccess)"
                          dot={false}
                          activeDot={{ r: 3.5, strokeWidth: 0 }}
                        />
                        <Area
                          type="monotone"
                          dataKey="error"
                          name="失败"
                          stackId="requests"
                          stroke="#f87171"
                          strokeWidth={2}
                          fill="url(#dashGradError)"
                          dot={false}
                          activeDot={{ r: 3.5, strokeWidth: 0 }}
                        />
                      </>
                    ) : chartMetric === 'characters' ? (
                      <Area
                        type="monotone"
                        dataKey="characters"
                        name="合成字符数"
                        stroke="#818cf8"
                        strokeWidth={2}
                        fill="url(#dashGradCharacters)"
                        dot={false}
                        activeDot={{ r: 3.5, strokeWidth: 0 }}
                      />
                    ) : (
                      <Area
                        type="monotone"
                        dataKey="tokens"
                        name="Token 用量"
                        stroke="#fbbf24"
                        strokeWidth={2}
                        fill="url(#dashGradTokens)"
                        dot={false}
                        activeDot={{ r: 3.5, strokeWidth: 0 }}
                      />
                    )}
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}
          </SectionCard>

          {/* Model Usage + Client Key Leaderboard */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <SectionCard
              title="模型用量分布"
              subtitle={`共 ${models.length} 个模型被调用`}
              action={<BarChart3 className="h-4 w-4 text-slate-500" />}
            >
              {models.length === 0 ? (
                <EmptyHint text="暂无模型用量数据" />
              ) : (
                <div className="space-y-4">
                  {models.map((item) => {
                    const width = Math.max(
                      item.requests > 0 ? 3 : 0,
                      (item.requests / maxModelRequests) * 100
                    );
                    return (
                      <div key={item.key} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-sm">
                          <span
                            className="truncate font-medium text-slate-200"
                            title={item.label || item.key}
                          >
                            {item.label || item.key || '未知模型'}
                          </span>
                          <span className="shrink-0 font-mono text-xs text-slate-300">
                            {formatNumber(item.requests)} 次
                          </span>
                        </div>
                        <div className="h-2 overflow-hidden rounded-full bg-slate-800">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-indigo-500 to-sky-400 transition-all"
                            style={{ width: `${Math.min(100, width)}%` }}
                          />
                        </div>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400">
                          <span>
                            字符{' '}
                            <span className="font-mono text-slate-300">
                              {formatCompact(item.inputCharacters)}
                            </span>
                          </span>
                          <span>
                            Token{' '}
                            <span className="font-mono text-slate-300">
                              {formatCompact(item.totalTokens)}
                            </span>
                          </span>
                          <span>
                            平均延迟{' '}
                            <span className="font-mono text-slate-300">
                              {formatLatency(item.avgLatencyMs)}
                            </span>
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </SectionCard>

            <SectionCard
              title="客户端密钥 / 来源排行"
              subtitle="内网客户端密钥与 Web Playground 用量"
              action={<KeyRound className="h-4 w-4 text-slate-500" />}
            >
              {clientKeys.length === 0 ? (
                <EmptyHint text="暂无客户端来源数据" />
              ) : (
                <div className="max-h-[360px] space-y-2.5 overflow-y-auto pr-1">
                  {clientKeys.map((item) => {
                    const isPlayground =
                      item.key === 'playground' ||
                      item.label.toLowerCase().includes('playground');
                    const rate = item.requests > 0 ? item.successRequests / item.requests : 0;
                    const barTone =
                      item.requests === 0
                        ? 'bg-slate-600'
                        : rate >= 0.95
                          ? 'bg-emerald-500'
                          : rate >= 0.8
                            ? 'bg-amber-500'
                            : 'bg-rose-500';
                    return (
                      <div
                        key={item.key}
                        className="rounded-lg border border-slate-800/80 bg-slate-950/40 p-3"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${
                                isPlayground
                                  ? 'bg-sky-500/15 text-sky-300'
                                  : 'bg-indigo-500/15 text-indigo-300'
                              }`}
                            >
                              {isPlayground ? (
                                <Play className="h-3.5 w-3.5" />
                              ) : (
                                <KeyRound className="h-3.5 w-3.5" />
                              )}
                            </span>
                            <div className="min-w-0">
                              <div
                                className="truncate text-sm font-medium text-slate-200"
                                title={item.label || item.key}
                              >
                                {item.label || item.key || '未知来源'}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {isPlayground ? 'Web Playground 调用' : '内网客户端密钥'}
                              </div>
                            </div>
                          </div>
                          <div className="shrink-0 text-right">
                            <div className="font-mono text-sm text-slate-100">
                              {formatNumber(item.requests)}{' '}
                              <span className="text-[11px] text-slate-500">次</span>
                            </div>
                            <div className="text-[11px] text-slate-400">
                              成功率 {item.requests > 0 ? formatPercent(rate) : '—'}
                            </div>
                          </div>
                        </div>
                        <div className="mt-2.5 h-1.5 overflow-hidden rounded-full bg-slate-800">
                          <div
                            className={`h-full rounded-full transition-all ${barTone}`}
                            style={{ width: `${Math.min(100, rate * 100)}%` }}
                          />
                        </div>
                        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400">
                          <span>
                            字符{' '}
                            <span className="font-mono text-slate-300">
                              {formatCompact(item.inputCharacters)}
                            </span>
                          </span>
                          <span>
                            Token{' '}
                            <span className="font-mono text-slate-300">
                              {formatCompact(item.totalTokens)}
                            </span>
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </SectionCard>
          </div>

          {/* Endpoint & Status Distribution */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <SectionCard
              title="接口端点分布"
              subtitle={`共 ${endpoints.length} 个接口`}
              action={<Network className="h-4 w-4 text-slate-500" />}
            >
              {endpoints.length === 0 ? (
                <EmptyHint text="暂无接口调用数据" />
              ) : (
                <div className="space-y-3">
                  {endpoints.map((item) => {
                    const width = Math.max(
                      item.requests > 0 ? 3 : 0,
                      (item.requests / maxEndpointRequests) * 100
                    );
                    return (
                      <div key={item.key} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span
                            className="truncate font-mono text-slate-300"
                            title={item.label || item.key}
                          >
                            {item.label || item.key || '未知接口'}
                          </span>
                          <span className="shrink-0 font-mono text-slate-400">
                            {formatNumber(item.requests)} 次
                            {item.errorRequests > 0 ? (
                              <span className="ml-2 text-rose-400">
                                失败 {formatNumber(item.errorRequests)}
                              </span>
                            ) : null}
                          </span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                          <div
                            className="h-full rounded-full bg-sky-500/80 transition-all"
                            style={{ width: `${Math.min(100, width)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </SectionCard>

            <SectionCard
              title="状态码分布"
              subtitle={`共 ${formatNumber(totalStatusCount)} 条响应`}
              action={<CheckCircle2 className="h-4 w-4 text-slate-500" />}
            >
              {statuses.length === 0 ? (
                <EmptyHint text="暂无状态码数据" />
              ) : (
                <div className="space-y-3">
                  {statuses.map((item) => {
                    const pct = totalStatusCount > 0 ? item.count / totalStatusCount : 0;
                    return (
                      <div key={item.statusCode} className="space-y-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span
                            className={`inline-flex min-w-[52px] items-center justify-center rounded-md border px-1.5 py-0.5 font-mono text-[11px] font-medium ${statusTone(
                              item.statusCode
                            )}`}
                          >
                            {item.statusCode}
                          </span>
                          <span className="shrink-0 font-mono text-slate-300">
                            {formatNumber(item.count)}{' '}
                            <span className="text-slate-500">({formatPercent(pct)})</span>
                          </span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                          <div
                            className={`h-full rounded-full transition-all ${statusBarTone(
                              item.statusCode
                            )}`}
                            style={{ width: `${Math.min(100, pct * 100)}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </SectionCard>
          </div>

          {/* Recent Requests */}
          <SectionCard
            title="最近请求"
            subtitle={`最新 ${recentLogs.length} 条请求记录`}
            action={
              <button
                type="button"
                onClick={() => onNavigate?.('logs')}
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-indigo-300 transition-colors hover:bg-indigo-500/10 hover:text-indigo-200"
              >
                查看全部日志
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            }
          >
            {recentLogs.length === 0 ? (
              <EmptyHint text="暂无请求日志" />
            ) : (
              <div className="-mx-4 overflow-x-auto px-4">
                <table className="w-full min-w-[820px] border-collapse text-left">
                  <thead>
                    <tr className="border-b border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
                      <th className="px-2 py-2 font-medium">时间</th>
                      <th className="px-2 py-2 font-medium">来源 / 密钥</th>
                      <th className="px-2 py-2 font-medium">接口</th>
                      <th className="px-2 py-2 font-medium">模型</th>
                      <th className="px-2 py-2 font-medium">状态</th>
                      <th className="px-2 py-2 text-right font-medium">延迟</th>
                      <th className="px-2 py-2 text-right font-medium">字符 / Token</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/60 text-xs">
                    {recentLogs.map((log) => (
                      <tr key={log.id} className="transition-colors hover:bg-slate-800/25">
                        <td className="whitespace-nowrap px-2 py-2.5">
                          <span
                            className="font-mono text-slate-400"
                            title={formatDateTime(log.createdAt)}
                          >
                            {formatShortTime(log.createdAt)}
                          </span>
                        </td>
                        <td className="px-2 py-2.5">
                          {log.source === 'playground' ? (
                            <span className="inline-flex items-center gap-1 rounded-md bg-sky-500/10 px-1.5 py-0.5 text-[11px] font-medium text-sky-300">
                              <Play className="h-3 w-3" />
                              Web Playground
                            </span>
                          ) : (
                            <div className="min-w-0">
                              <div
                                className="max-w-[150px] truncate text-slate-200"
                                title={log.clientKeyName || log.clientIp}
                              >
                                {log.clientKeyName || '未命名密钥'}
                              </div>
                              <div
                                className="max-w-[150px] truncate font-mono text-[10px] text-slate-500"
                                title={log.clientIp}
                              >
                                {log.clientIp}
                              </div>
                            </div>
                          )}
                        </td>
                        <td className="px-2 py-2.5">
                          <span
                            className="block max-w-[190px] truncate font-mono text-slate-300"
                            title={log.endpoint}
                          >
                            {log.endpoint}
                          </span>
                        </td>
                        <td className="px-2 py-2.5">
                          <span
                            className="block max-w-[130px] truncate text-slate-300"
                            title={log.model || ''}
                          >
                            {log.model || '—'}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-2 py-2.5">
                          <span
                            title={log.errorMessage || undefined}
                            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                              log.success
                                ? 'border-emerald-500/20 bg-emerald-500/10 text-emerald-300'
                                : 'border-rose-500/20 bg-rose-500/10 text-rose-300'
                            }`}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${
                                log.success ? 'bg-emerald-400' : 'bg-rose-400'
                              }`}
                            />
                            {log.statusCode} {log.success ? '成功' : '失败'}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-2 py-2.5 text-right">
                          <span className="font-mono text-slate-300">
                            {formatLatency(log.latencyMs)}
                          </span>
                        </td>
                        <td className="whitespace-nowrap px-2 py-2.5 text-right">
                          <span className="font-mono text-slate-300">
                            {formatNumber(log.inputCharacters)} 字
                          </span>
                          <span className="mx-1 text-slate-600">/</span>
                          <span className="font-mono text-slate-400">
                            {formatCompact(log.totalTokens)} tok
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </SectionCard>
        </>
      ) : null}
    </div>
  );
}
