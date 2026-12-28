import type { DatabaseSync } from 'node:sqlite';
import type {
  BreakdownItem,
  OverviewStats,
  StatsBreakdown,
  StatsRange,
  TimeSeriesPoint,
} from '../../shared/types.js';

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function hourLabel(timestamp: number): string {
  const d = new Date(timestamp);
  return `${pad2(d.getHours())}:00`;
}

function dayLabel(timestamp: number): string {
  const d = new Date(timestamp);
  return `${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function findBucketIndex(starts: number[], timestamp: number): number {
  let lo = 0;
  let hi = starts.length - 1;
  let answer = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (starts[mid] <= timestamp) {
      answer = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return answer;
}

interface OverviewAggregateRow {
  total_requests: number;
  success_requests: number;
  latency_sum: number;
  ttfb_sum: number;
  ttfb_count: number;
  input_characters: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  response_bytes: number;
}

interface BreakdownRow {
  key: string | null;
  label: string | null;
  requests: number;
  success_requests: number;
  input_characters: number;
  total_tokens: number;
  avg_latency_ms: number;
}

interface StatusRow {
  status_code: number;
  count: number;
}

interface TimeSeriesLogRow {
  created_at: number;
  success: number;
  input_characters: number;
  total_tokens: number;
  latency_ms: number;
}

interface BucketAccumulator {
  requests: number;
  successRequests: number;
  inputCharacters: number;
  totalTokens: number;
  latencySum: number;
}

function mapBreakdownRow(row: BreakdownRow): BreakdownItem {
  const requests = Number(row.requests ?? 0);
  const successRequests = Number(row.success_requests ?? 0);
  return {
    key: String(row.key ?? ''),
    label: String(row.label ?? row.key ?? ''),
    requests,
    successRequests,
    errorRequests: requests - successRequests,
    inputCharacters: Number(row.input_characters ?? 0),
    totalTokens: Number(row.total_tokens ?? 0),
    avgLatencyMs: Number(row.avg_latency_ms ?? 0),
  };
}

export class AnalyticsRepo {
  constructor(private db: DatabaseSync) {}

  rangeToSinceMs(range: StatsRange): number {
    const now = Date.now();
    switch (range) {
      case '24h':
        return now - 24 * 3_600_000;
      case '7d':
        return now - 7 * 86_400_000;
      case '30d':
        return now - 30 * 86_400_000;
      case 'all':
        return 0;
      default:
        return now - 24 * 3_600_000;
    }
  }

  getOverview(range: StatsRange): OverviewStats {
    const now = Date.now();
    const since = this.rangeToSinceMs(range);

    const aggRow = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total_requests,
           COALESCE(SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END), 0) AS success_requests,
           COALESCE(SUM(latency_ms), 0) AS latency_sum,
           COALESCE(SUM(CASE WHEN ttfb_ms IS NOT NULL THEN ttfb_ms ELSE 0 END), 0) AS ttfb_sum,
           COALESCE(SUM(CASE WHEN ttfb_ms IS NOT NULL THEN 1 ELSE 0 END), 0) AS ttfb_count,
           COALESCE(SUM(input_characters), 0) AS input_characters,
           COALESCE(SUM(prompt_tokens), 0) AS prompt_tokens,
           COALESCE(SUM(completion_tokens), 0) AS completion_tokens,
           COALESCE(SUM(total_tokens), 0) AS total_tokens,
           COALESCE(SUM(response_bytes), 0) AS response_bytes
         FROM request_logs
         WHERE created_at >= ?`
      )
      .get(since) as unknown as OverviewAggregateRow | undefined;

    const totalRequests = Number(aggRow?.total_requests ?? 0);
    const successRequests = Number(aggRow?.success_requests ?? 0);
    const errorRequests = totalRequests - successRequests;
    const latencySum = Number(aggRow?.latency_sum ?? 0);
    const ttfbSum = Number(aggRow?.ttfb_sum ?? 0);
    const ttfbCount = Number(aggRow?.ttfb_count ?? 0);

    const latencyRows = this.db
      .prepare(
        `SELECT latency_ms
         FROM request_logs
         WHERE created_at >= ?
         ORDER BY latency_ms ASC`
      )
      .all(since) as unknown as Array<{ latency_ms: number }>;

    let p95LatencyMs = 0;
    if (latencyRows.length > 0) {
      const idx = Math.min(
        latencyRows.length - 1,
        Math.ceil(latencyRows.length * 0.95) - 1
      );
      p95LatencyMs = Number(latencyRows[idx]?.latency_ms ?? 0);
    }

    const totalClientKeysRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM client_keys')
      .get() as unknown as { cnt: number } | undefined;
    const activeClientKeysRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM client_keys WHERE enabled = 1')
      .get() as unknown as { cnt: number } | undefined;

    const upstreamsRow = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total,
           COALESCE(SUM(CASE WHEN enabled = 1 AND last_status != 'error' THEN 1 ELSE 0 END), 0) AS healthy
         FROM upstreams`
      )
      .get() as unknown as { total: number; healthy: number } | undefined;

    const lastHourRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM request_logs WHERE created_at >= ?')
      .get(now - 3_600_000) as unknown as { cnt: number } | undefined;

    return {
      range,
      totalRequests,
      successRequests,
      errorRequests,
      successRate: totalRequests > 0 ? successRequests / totalRequests : 0,
      avgLatencyMs: totalRequests > 0 ? latencySum / totalRequests : 0,
      p95LatencyMs,
      avgTtfbMs: ttfbCount > 0 ? ttfbSum / ttfbCount : 0,
      totalInputCharacters: Number(aggRow?.input_characters ?? 0),
      totalPromptTokens: Number(aggRow?.prompt_tokens ?? 0),
      totalCompletionTokens: Number(aggRow?.completion_tokens ?? 0),
      totalTokens: Number(aggRow?.total_tokens ?? 0),
      totalResponseBytes: Number(aggRow?.response_bytes ?? 0),
      activeClientKeys: Number(activeClientKeysRow?.cnt ?? 0),
      totalClientKeys: Number(totalClientKeysRow?.cnt ?? 0),
      healthyUpstreams: Number(upstreamsRow?.healthy ?? 0),
      totalUpstreams: Number(upstreamsRow?.total ?? 0),
      requestsLastHour: Number(lastHourRow?.cnt ?? 0),
    };
  }

  getTimeSeries(range: StatsRange): TimeSeriesPoint[] {
    const now = Date.now();
    const starts: number[] = [];
    let endMs: number;

    if (range === '24h') {
      const currentHour = new Date(now);
      currentHour.setMinutes(0, 0, 0);
      const hourMs = 3_600_000;
      const currentHourStart = currentHour.getTime();
      const firstHourStart = currentHourStart - 23 * hourMs;
      for (let i = 0; i < 24; i++) {
        starts.push(firstHourStart + i * hourMs);
      }
      endMs = currentHourStart + hourMs;
    } else if (range === 'all') {
      const bounds = this.db
        .prepare(
          'SELECT MIN(created_at) AS min_ts, MAX(created_at) AS max_ts FROM request_logs'
        )
        .get() as unknown as
        | { min_ts: number | null; max_ts: number | null }
        | undefined;

      if (!bounds || bounds.min_ts === null || bounds.max_ts === null) {
        return [];
      }

      const minDate = new Date(Number(bounds.min_ts));
      const maxDate = new Date(Number(bounds.max_ts));
      const firstDay = new Date(
        minDate.getFullYear(),
        minDate.getMonth(),
        minDate.getDate(),
        0,
        0,
        0,
        0
      );
      const lastDay = new Date(
        maxDate.getFullYear(),
        maxDate.getMonth(),
        maxDate.getDate(),
        0,
        0,
        0,
        0
      );

      let cursor = new Date(
        firstDay.getFullYear(),
        firstDay.getMonth(),
        firstDay.getDate(),
        0,
        0,
        0,
        0
      );
      while (cursor.getTime() <= lastDay.getTime()) {
        starts.push(cursor.getTime());
        cursor = new Date(
          cursor.getFullYear(),
          cursor.getMonth(),
          cursor.getDate() + 1,
          0,
          0,
          0,
          0
        );
      }
      endMs = new Date(
        lastDay.getFullYear(),
        lastDay.getMonth(),
        lastDay.getDate() + 1,
        0,
        0,
        0,
        0
      ).getTime();
    } else {
      const days = range === '7d' ? 7 : 30;
      const today = new Date(now);
      const baseYear = today.getFullYear();
      const baseMonth = today.getMonth();
      const baseDate = today.getDate();

      for (let i = days - 1; i >= 0; i--) {
        const d = new Date(baseYear, baseMonth, baseDate - i, 0, 0, 0, 0);
        starts.push(d.getTime());
      }
      endMs = new Date(baseYear, baseMonth, baseDate + 1, 0, 0, 0, 0).getTime();
    }

    const since = starts[0] ?? 0;
    const rows = this.db
      .prepare(
        `SELECT created_at, success, input_characters, total_tokens, latency_ms
         FROM request_logs
         WHERE created_at >= ? AND created_at < ?`
      )
      .all(since, endMs) as unknown as TimeSeriesLogRow[];

    const buckets: BucketAccumulator[] = starts.map(() => ({
      requests: 0,
      successRequests: 0,
      inputCharacters: 0,
      totalTokens: 0,
      latencySum: 0,
    }));

    for (const row of rows) {
      const ts = Number(row.created_at);
      const idx = findBucketIndex(starts, ts);
      if (idx < 0 || idx >= buckets.length) continue;
      const bucket = buckets[idx];
      bucket.requests += 1;
      if (Number(row.success ?? 0) === 1) bucket.successRequests += 1;
      bucket.inputCharacters += Number(row.input_characters ?? 0);
      bucket.totalTokens += Number(row.total_tokens ?? 0);
      bucket.latencySum += Number(row.latency_ms ?? 0);
    }

    return starts.map((startMs, i) => {
      const bucket = buckets[i];
      return {
        bucket: range === '24h' ? hourLabel(startMs) : dayLabel(startMs),
        timestamp: startMs,
        requests: bucket.requests,
        successRequests: bucket.successRequests,
        errorRequests: bucket.requests - bucket.successRequests,
        inputCharacters: bucket.inputCharacters,
        totalTokens: bucket.totalTokens,
        avgLatencyMs: bucket.requests > 0 ? bucket.latencySum / bucket.requests : 0,
      };
    });
  }

  getBreakdown(range: StatsRange): StatsBreakdown {
    const since = this.rangeToSinceMs(range);

    const byModelRows = this.db
      .prepare(
        `SELECT
           COALESCE(NULLIF(model, ''), 'unknown') AS key,
           COALESCE(NULLIF(model, ''), 'Unknown') AS label,
           COUNT(*) AS requests,
           COALESCE(SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END), 0) AS success_requests,
           COALESCE(SUM(input_characters), 0) AS input_characters,
           COALESCE(SUM(total_tokens), 0) AS total_tokens,
           COALESCE(AVG(latency_ms), 0) AS avg_latency_ms
         FROM request_logs
         WHERE created_at >= ?
         GROUP BY 1, 2
         ORDER BY requests DESC
         LIMIT 15`
      )
      .all(since) as unknown as BreakdownRow[];

    const byEndpointRows = this.db
      .prepare(
        `SELECT
           COALESCE(NULLIF(endpoint, ''), 'unknown') AS key,
           COALESCE(NULLIF(endpoint, ''), 'Unknown') AS label,
           COUNT(*) AS requests,
           COALESCE(SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END), 0) AS success_requests,
           COALESCE(SUM(input_characters), 0) AS input_characters,
           COALESCE(SUM(total_tokens), 0) AS total_tokens,
           COALESCE(AVG(latency_ms), 0) AS avg_latency_ms
         FROM request_logs
         WHERE created_at >= ?
         GROUP BY 1, 2
         ORDER BY requests DESC
         LIMIT 15`
      )
      .all(since) as unknown as BreakdownRow[];

    const byClientKeyRows = this.db
      .prepare(
        `SELECT
           CASE
             WHEN source = 'playground' THEN 'playground'
             WHEN client_key_id IS NULL OR client_key_id = '' THEN 'anonymous'
             ELSE client_key_id
           END AS key,
           CASE
             WHEN source = 'playground' THEN 'Web Playground'
             WHEN client_key_id IS NULL OR client_key_id = '' THEN 'Anonymous Intranet'
             ELSE COALESCE(NULLIF(MAX(client_key_name), ''), MAX(client_key_id), 'unknown')
           END AS label,
           COUNT(*) AS requests,
           COALESCE(SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END), 0) AS success_requests,
           COALESCE(SUM(input_characters), 0) AS input_characters,
           COALESCE(SUM(total_tokens), 0) AS total_tokens,
           COALESCE(AVG(latency_ms), 0) AS avg_latency_ms
         FROM request_logs
         WHERE created_at >= ?
         GROUP BY 1
         ORDER BY requests DESC`
      )
      .all(since) as unknown as BreakdownRow[];

    const byStatusRows = this.db
      .prepare(
        `SELECT status_code, COUNT(*) AS count
         FROM request_logs
         WHERE created_at >= ?
         GROUP BY status_code
         ORDER BY status_code ASC`
      )
      .all(since) as unknown as StatusRow[];

    const byModeRows = this.db
      .prepare(
        `SELECT
           COALESCE(NULLIF(mode, ''), 'other') AS key,
           COALESCE(NULLIF(mode, ''), 'other') AS label,
           COUNT(*) AS requests,
           COALESCE(SUM(CASE WHEN success = 1 THEN 1 ELSE 0 END), 0) AS success_requests,
           COALESCE(SUM(input_characters), 0) AS input_characters,
           COALESCE(SUM(total_tokens), 0) AS total_tokens,
           COALESCE(AVG(latency_ms), 0) AS avg_latency_ms
         FROM request_logs
         WHERE created_at >= ?
         GROUP BY 1, 2
         ORDER BY requests DESC`
      )
      .all(since) as unknown as BreakdownRow[];

    return {
      byModel: byModelRows.map(mapBreakdownRow),
      byEndpoint: byEndpointRows.map(mapBreakdownRow),
      byClientKey: byClientKeyRows.map(mapBreakdownRow),
      byStatus: byStatusRows.map((row) => ({
        statusCode: Number(row.status_code ?? 0),
        count: Number(row.count ?? 0),
      })),
      byMode: byModeRows.map(mapBreakdownRow),
    };
  }
}
