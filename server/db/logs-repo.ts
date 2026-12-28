import crypto from 'node:crypto';
import type { DatabaseSync, SQLInputValue, SQLOutputValue } from 'node:sqlite';
import type {
  MossUsage,
  PaginatedLogsResponse,
  RequestLogQuery,
  RequestLogRecord,
  RequestMode,
  RequestSource,
} from '../../shared/types.js';

export interface InsertRequestLogInput extends Omit<RequestLogRecord, 'id' | 'createdAt'> {
  id?: string;
  createdAt?: number;
}

const LOG_COLUMNS = [
  'id',
  'created_at',
  'source',
  'client_key_id',
  'client_key_name',
  'client_ip',
  'upstream_id',
  'upstream_name',
  'method',
  'endpoint',
  'query_string',
  'model',
  'voice_id',
  'mode',
  'response_format',
  'status_code',
  'success',
  'latency_ms',
  'ttfb_ms',
  'input_characters',
  'prompt_tokens',
  'completion_tokens',
  'total_tokens',
  'request_bytes',
  'response_bytes',
  'task_id',
  'input_preview',
  'request_meta',
  'error_code',
  'error_message',
] as const;

const CSV_COLUMNS = [
  'id',
  'createdAt',
  'source',
  'clientKeyId',
  'clientKeyName',
  'clientIp',
  'upstreamId',
  'upstreamName',
  'method',
  'endpoint',
  'queryString',
  'model',
  'voiceId',
  'mode',
  'responseFormat',
  'statusCode',
  'success',
  'latencyMs',
  'ttfbMs',
  'inputCharacters',
  'promptTokens',
  'completionTokens',
  'totalTokens',
  'requestBytes',
  'responseBytes',
  'taskId',
  'inputPreview',
  'requestMeta',
  'errorCode',
  'errorMessage',
] as const;

function nullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
}

function nullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  return Number(value);
}

function rowToLog(row: Record<string, SQLOutputValue>): RequestLogRecord {
  let requestMeta: Record<string, unknown> | null = null;
  const rawMeta = row.request_meta;
  if (typeof rawMeta === 'string' && rawMeta.length > 0) {
    try {
      const parsed: unknown = JSON.parse(rawMeta);
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        requestMeta = parsed as Record<string, unknown>;
      }
    } catch {
      requestMeta = null;
    }
  }

  return {
    id: String(row.id ?? ''),
    createdAt: Number(row.created_at ?? 0),
    source: (row.source === 'playground' ? 'playground' : 'proxy') as RequestSource,
    clientKeyId: nullableString(row.client_key_id),
    clientKeyName: nullableString(row.client_key_name),
    clientIp: String(row.client_ip ?? ''),
    upstreamId: nullableString(row.upstream_id),
    upstreamName: nullableString(row.upstream_name),
    method: String(row.method ?? ''),
    endpoint: String(row.endpoint ?? ''),
    queryString: nullableString(row.query_string),
    model: nullableString(row.model),
    voiceId: nullableString(row.voice_id),
    mode: String(row.mode ?? 'other') as RequestMode,
    responseFormat: nullableString(row.response_format),
    statusCode: Number(row.status_code ?? 0),
    success: Number(row.success ?? 0) === 1,
    latencyMs: Number(row.latency_ms ?? 0),
    ttfbMs: nullableNumber(row.ttfb_ms),
    inputCharacters: Number(row.input_characters ?? 0),
    promptTokens: Number(row.prompt_tokens ?? 0),
    completionTokens: Number(row.completion_tokens ?? 0),
    totalTokens: Number(row.total_tokens ?? 0),
    requestBytes: Number(row.request_bytes ?? 0),
    responseBytes: Number(row.response_bytes ?? 0),
    taskId: nullableString(row.task_id),
    inputPreview: nullableString(row.input_preview),
    requestMeta,
    errorCode: nullableString(row.error_code),
    errorMessage: nullableString(row.error_message),
  };
}

function isFailedTaskStatus(status: string): boolean {
  const normalized = status.trim().toUpperCase();
  if (
    normalized === 'SUCCESS' ||
    normalized === 'SUCCEEDED' ||
    normalized === 'COMPLETED' ||
    normalized === 'PENDING' ||
    normalized === 'PROCESSING' ||
    normalized === 'QUEUED' ||
    normalized === 'RUNNING'
  ) {
    return false;
  }
  return (
    normalized.includes('FAIL') ||
    normalized.includes('ERROR') ||
    normalized === 'CANCELLED' ||
    normalized === 'CANCELED' ||
    normalized === 'TIMEOUT'
  );
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

interface FilterResult {
  whereSql: string;
  params: SQLInputValue[];
}

function buildLogFilters(query: RequestLogQuery): FilterResult {
  const clauses: string[] = [];
  const params: SQLInputValue[] = [];

  const search = query.search?.trim();
  if (search) {
    const like = `%${escapeLike(search)}%`;
    const searchableColumns = [
      'id',
      'endpoint',
      'model',
      'voice_id',
      'client_key_name',
      'client_ip',
      'input_preview',
      'error_message',
      'task_id',
    ];
    clauses.push(
      `(${searchableColumns.map((col) => `${col} LIKE ? ESCAPE '\\'`).join(' OR ')})`
    );
    for (let i = 0; i < searchableColumns.length; i++) {
      params.push(like);
    }
  }

  if (query.status === 'success') {
    clauses.push('success = 1');
  } else if (query.status === 'error') {
    clauses.push('success = 0');
  }

  if (query.source === 'proxy' || query.source === 'playground') {
    clauses.push('source = ?');
    params.push(query.source);
  }

  if (query.model) {
    clauses.push('model = ?');
    params.push(query.model);
  }

  if (query.endpoint) {
    clauses.push('endpoint = ?');
    params.push(query.endpoint);
  }

  if (query.clientKeyId) {
    clauses.push('client_key_id = ?');
    params.push(query.clientKeyId);
  }

  if (typeof query.from === 'number' && Number.isFinite(query.from)) {
    clauses.push('created_at >= ?');
    params.push(query.from);
  }

  if (typeof query.to === 'number' && Number.isFinite(query.to)) {
    clauses.push('created_at <= ?');
    params.push(query.to);
  }

  return {
    whereSql: clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '',
    params,
  };
}

function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str: string;
  if (typeof value === 'object') {
    str = JSON.stringify(value);
  } else {
    str = String(value);
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export class LogsRepo {
  constructor(private db: DatabaseSync) {}

  insertLog(input: InsertRequestLogInput): RequestLogRecord {
    const id = input.id || `req_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    const createdAt = input.createdAt || Date.now();

    const record: RequestLogRecord = {
      ...input,
      id,
      createdAt,
      clientIp: input.clientIp ?? '',
      requestMeta: input.requestMeta ?? null,
    };

    const placeholders = LOG_COLUMNS.map(() => '?').join(', ');
    const stmt = this.db.prepare(
      `INSERT INTO request_logs (${LOG_COLUMNS.join(', ')}) VALUES (${placeholders})`
    );

    stmt.run(
      record.id,
      record.createdAt,
      record.source,
      record.clientKeyId,
      record.clientKeyName,
      record.clientIp,
      record.upstreamId,
      record.upstreamName,
      record.method,
      record.endpoint,
      record.queryString,
      record.model,
      record.voiceId,
      record.mode,
      record.responseFormat,
      record.statusCode,
      record.success ? 1 : 0,
      record.latencyMs,
      record.ttfbMs,
      record.inputCharacters,
      record.promptTokens,
      record.completionTokens,
      record.totalTokens,
      record.requestBytes,
      record.responseBytes,
      record.taskId,
      record.inputPreview,
      record.requestMeta ? JSON.stringify(record.requestMeta) : null,
      record.errorCode,
      record.errorMessage
    );

    return record;
  }

  updateLogByTaskId(
    taskId: string,
    patch: {
      usage?: MossUsage;
      status?: string;
      errorCode?: string | null;
      errorMessage?: string | null;
    }
  ): boolean {
    const row = this.db
      .prepare('SELECT * FROM request_logs WHERE task_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(taskId);
    if (!row) return false;

    const existing = rowToLog(row);
    const usage = patch.usage ?? {};

    const inputCharacters =
      typeof usage.input_characters === 'number' && usage.input_characters > 0
        ? usage.input_characters
        : existing.inputCharacters;

    const promptTokens =
      typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : existing.promptTokens;
    const completionTokens =
      typeof usage.completion_tokens === 'number'
        ? usage.completion_tokens
        : existing.completionTokens;

    let totalTokens = existing.totalTokens;
    if (typeof usage.total_tokens === 'number') {
      totalTokens = usage.total_tokens;
    } else if (
      typeof usage.prompt_tokens === 'number' ||
      typeof usage.completion_tokens === 'number'
    ) {
      totalTokens = promptTokens + completionTokens;
    }

    const failed =
      patch.status !== undefined
        ? isFailedTaskStatus(patch.status)
        : patch.errorCode !== undefined || patch.errorMessage !== undefined;

    const errorCode = failed
      ? patch.errorCode !== undefined
        ? patch.errorCode
        : existing.errorCode
      : existing.errorCode;
    const errorMessage = failed
      ? patch.errorMessage !== undefined
        ? patch.errorMessage
        : existing.errorMessage
      : existing.errorMessage;
    const success = failed ? 0 : existing.success ? 1 : 0;

    this.db
      .prepare(
        `UPDATE request_logs
         SET input_characters = ?,
             prompt_tokens = ?,
             completion_tokens = ?,
             total_tokens = ?,
             success = ?,
             error_code = ?,
             error_message = ?
         WHERE id = ?`
      )
      .run(
        inputCharacters,
        promptTokens,
        completionTokens,
        totalTokens,
        success,
        errorCode,
        errorMessage,
        existing.id
      );

    return true;
  }

  getLogById(id: string): RequestLogRecord | null {
    const row = this.db.prepare('SELECT * FROM request_logs WHERE id = ?').get(id);
    return row ? rowToLog(row) : null;
  }

  queryLogs(query: RequestLogQuery): PaginatedLogsResponse {
    const page =
      typeof query.page === 'number' && Number.isFinite(query.page) && query.page >= 1
        ? Math.floor(query.page)
        : 1;
    const requestedPageSize =
      typeof query.pageSize === 'number' && Number.isFinite(query.pageSize)
        ? Math.floor(query.pageSize)
        : 25;
    const pageSize = Math.min(200, Math.max(1, requestedPageSize));

    const { whereSql, params } = buildLogFilters(query);

    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM request_logs ${whereSql}`)
      .get(...params);
    const total = Number(countRow?.cnt ?? 0);
    const totalPages = Math.ceil(total / pageSize);

    const offset = (page - 1) * pageSize;
    const rows = this.db
      .prepare(
        `SELECT * FROM request_logs
         ${whereSql}
         ORDER BY created_at DESC
         LIMIT ? OFFSET ?`
      )
      .all(...params, pageSize, offset);

    return {
      items: rows.map(rowToLog),
      total,
      page,
      pageSize,
      totalPages,
    };
  }

  exportLogs(query: RequestLogQuery, limit = 5000): RequestLogRecord[] {
    const safeLimit =
      typeof limit === 'number' && Number.isFinite(limit)
        ? Math.max(0, Math.floor(limit))
        : 5000;
    if (safeLimit === 0) return [];

    const { whereSql, params } = buildLogFilters(query);
    const rows = this.db
      .prepare(
        `SELECT * FROM request_logs
         ${whereSql}
         ORDER BY created_at DESC
         LIMIT ?`
      )
      .all(...params, safeLimit);

    return rows.map(rowToLog);
  }

  toCsv(rows: RequestLogRecord[]): string {
    const lines: string[] = [CSV_COLUMNS.join(',')];
    for (const row of rows) {
      lines.push(CSV_COLUMNS.map((col) => csvCell(row[col])).join(','));
    }
    return lines.join('\r\n');
  }

  cleanupOldLogs(olderThanDays: number): number {
    if (!Number.isFinite(olderThanDays) || olderThanDays <= 0) {
      const result = this.db.prepare('DELETE FROM request_logs').run();
      return Number(result.changes ?? 0);
    }

    const cutoff = Date.now() - olderThanDays * 86_400_000;
    const result = this.db
      .prepare('DELETE FROM request_logs WHERE created_at < ?')
      .run(cutoff);
    return Number(result.changes ?? 0);
  }

  getTotalCount(): number {
    const row = this.db.prepare('SELECT COUNT(*) AS cnt FROM request_logs').get();
    return Number(row?.cnt ?? 0);
  }
}
