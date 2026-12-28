import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  CreateUpstreamInput,
  UpdateUpstreamInput,
  UpstreamRecord,
} from '../../shared/types.js';
import { maskApiKey } from './database.js';

export interface UpstreamWithSecret extends UpstreamRecord {
  apiKey: string;
}

interface UpstreamRow {
  id: string;
  name: string;
  base_url: string;
  api_key: string;
  enabled: number;
  priority: number;
  weight: number;
  timeout_ms: number;
  notes: string;
  last_status: 'unknown' | 'healthy' | 'degraded' | 'error';
  last_error: string | null;
  last_checked_at: number | null;
  total_requests: number;
  failed_requests: number;
  created_at: number;
  updated_at: number;
}

const DEFAULT_BASE_URL = 'https://api.moss.cn';

function normalizeBaseUrl(baseUrl: string | undefined): string {
  const trimmed = baseUrl?.trim() ?? '';
  if (!trimmed) return DEFAULT_BASE_URL;
  return trimmed.replace(/\/+$/, '');
}

function mapUpstreamRow(row: UpstreamRow): UpstreamRecord {
  return {
    id: row.id,
    name: row.name,
    baseUrl: row.base_url,
    apiKeyMasked: maskApiKey(row.api_key),
    enabled: row.enabled === 1,
    priority: row.priority,
    weight: row.weight,
    timeoutMs: row.timeout_ms,
    notes: row.notes,
    lastStatus: row.last_status,
    lastError: row.last_error,
    lastCheckedAt: row.last_checked_at,
    totalRequests: row.total_requests,
    failedRequests: row.failed_requests,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapUpstreamWithSecret(row: UpstreamRow): UpstreamWithSecret {
  return {
    ...mapUpstreamRow(row),
    apiKey: row.api_key,
  };
}

export class UpstreamsRepo {
  private roundRobinCounter = 0;

  constructor(private db: DatabaseSync) {}

  listUpstreams(): UpstreamRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM upstreams ORDER BY priority ASC, created_at ASC')
      .all() as unknown as UpstreamRow[];
    return rows.map(mapUpstreamRow);
  }

  getById(id: string): UpstreamRecord | null {
    const row = this.db
      .prepare('SELECT * FROM upstreams WHERE id = ?')
      .get(id) as unknown as UpstreamRow | undefined;
    return row ? mapUpstreamRow(row) : null;
  }

  getByIdWithSecret(id: string): UpstreamWithSecret | null {
    const row = this.db
      .prepare('SELECT * FROM upstreams WHERE id = ?')
      .get(id) as unknown as UpstreamRow | undefined;
    return row ? mapUpstreamWithSecret(row) : null;
  }

  getOrderedActiveUpstreams(): UpstreamWithSecret[] {
    const rows = this.db
      .prepare(
        'SELECT * FROM upstreams WHERE enabled = 1 ORDER BY priority ASC, created_at ASC'
      )
      .all() as unknown as UpstreamRow[];

    if (rows.length === 0) return [];

    const ordered: UpstreamWithSecret[] = [];
    const offset = this.roundRobinCounter;
    this.roundRobinCounter = (this.roundRobinCounter + 1) % Number.MAX_SAFE_INTEGER;

    // Group contiguous rows by priority tier and rotate within each tier.
    let index = 0;
    while (index < rows.length) {
      const tierPriority = rows[index].priority;
      let end = index + 1;
      while (end < rows.length && rows[end].priority === tierPriority) {
        end += 1;
      }
      const tier = rows.slice(index, end).map(mapUpstreamWithSecret);
      const start = offset % tier.length;
      for (let i = 0; i < tier.length; i += 1) {
        ordered.push(tier[(start + i) % tier.length]);
      }
      index = end;
    }

    return ordered;
  }

  createUpstream(input: CreateUpstreamInput): UpstreamRecord {
    const id = `up_${crypto.randomUUID().slice(0, 8)}`;
    const now = Date.now();

    this.db
      .prepare(
        `INSERT INTO upstreams (
          id, name, base_url, api_key, enabled, priority, weight, timeout_ms, notes,
          last_status, last_error, last_checked_at, total_requests, failed_requests,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'unknown', NULL, NULL, 0, 0, ?, ?)`
      )
      .run(
        id,
        input.name,
        normalizeBaseUrl(input.baseUrl),
        input.apiKey,
        input.enabled === false ? 0 : 1,
        input.priority ?? 10,
        input.weight ?? 1,
        input.timeoutMs ?? 180000,
        input.notes ?? '',
        now,
        now
      );

    const record = this.getById(id);
    if (!record) {
      throw new Error(`Failed to load newly created upstream ${id}`);
    }
    return record;
  }

  updateUpstream(id: string, input: UpdateUpstreamInput): UpstreamRecord | null {
    const existing = this.getById(id);
    if (!existing) return null;

    const sets: string[] = [];
    const params: Array<string | number> = [];

    if (input.name !== undefined) {
      sets.push('name = ?');
      params.push(input.name);
    }
    if (input.baseUrl !== undefined) {
      sets.push('base_url = ?');
      params.push(normalizeBaseUrl(input.baseUrl));
    }
    if (input.apiKey !== undefined && input.apiKey.trim() !== '') {
      sets.push('api_key = ?');
      params.push(input.apiKey.trim());
    }
    if (input.enabled !== undefined) {
      sets.push('enabled = ?');
      params.push(input.enabled ? 1 : 0);
    }
    if (input.priority !== undefined) {
      sets.push('priority = ?');
      params.push(input.priority);
    }
    if (input.weight !== undefined) {
      sets.push('weight = ?');
      params.push(input.weight);
    }
    if (input.timeoutMs !== undefined) {
      sets.push('timeout_ms = ?');
      params.push(input.timeoutMs);
    }
    if (input.notes !== undefined) {
      sets.push('notes = ?');
      params.push(input.notes);
    }

    if (sets.length === 0) {
      return existing;
    }

    sets.push('updated_at = ?');
    params.push(Date.now());
    params.push(id);

    this.db
      .prepare(`UPDATE upstreams SET ${sets.join(', ')} WHERE id = ?`)
      .run(...params);

    return this.getById(id);
  }

  deleteUpstream(id: string): boolean {
    const result = this.db.prepare('DELETE FROM upstreams WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }

  recordUpstreamResult(id: string, ok: boolean, error?: string | null): void {
    const now = Date.now();
    this.db
      .prepare(
        `UPDATE upstreams
         SET
           total_requests = total_requests + 1,
           failed_requests = failed_requests + ?,
           last_status = ?,
           last_error = ?,
           last_checked_at = ?
         WHERE id = ?`
      )
      .run(
        ok ? 0 : 1,
        ok ? 'healthy' : 'error',
        ok ? null : (error ?? null),
        now,
        id
      );
  }
}
