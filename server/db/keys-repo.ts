import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  ClientKeyRecord,
  CreateClientKeyInput,
  CreateClientKeyResponse,
  UpdateClientKeyInput,
} from '../../shared/types.js';

interface ClientKeyRow {
  id: string;
  name: string;
  key_prefix: string;
  key_hash: string;
  enabled: number;
  rpm_limit: number;
  daily_request_limit: number;
  daily_char_limit: number;
  allowed_models: string;
  notes: string;
  created_at: number;
  updated_at: number;
  last_used_at: number | null;
  total_requests?: number;
  total_characters?: number;
  total_tokens?: number;
  today_requests?: number;
  today_characters?: number;
}

function parseAllowedModels(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((item): item is string => typeof item === 'string');
    }
  } catch {
    // Ignore malformed JSON and fall back to empty list
  }
  return [];
}

function mapKeyRow(row: ClientKeyRow): ClientKeyRecord {
  const record: ClientKeyRecord = {
    id: row.id,
    name: row.name,
    keyPrefix: row.key_prefix,
    enabled: row.enabled === 1,
    rpmLimit: row.rpm_limit,
    dailyRequestLimit: row.daily_request_limit,
    dailyCharLimit: row.daily_char_limit,
    allowedModels: parseAllowedModels(row.allowed_models),
    notes: row.notes,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastUsedAt: row.last_used_at,
  };

  if (row.total_requests !== undefined) {
    record.totalRequests = row.total_requests;
  }
  if (row.total_characters !== undefined) {
    record.totalCharacters = row.total_characters;
  }
  if (row.total_tokens !== undefined) {
    record.totalTokens = row.total_tokens;
  }
  if (row.today_requests !== undefined) {
    record.todayRequests = row.today_requests;
  }
  if (row.today_characters !== undefined) {
    record.todayCharacters = row.today_characters;
  }

  return record;
}

function startOfLocalDay(now: Date = new Date()): number {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return start.getTime();
}

export class KeysRepo {
  constructor(private db: DatabaseSync) {}

  hashKey(rawKey: string): string {
    return crypto.createHash('sha256').update(rawKey).digest('hex');
  }

  listKeys(): ClientKeyRecord[] {
    const dayStart = startOfLocalDay();
    const rows = this.db
      .prepare(
        `SELECT
          k.*,
          COALESCE(u.total_requests, 0) AS total_requests,
          COALESCE(u.total_characters, 0) AS total_characters,
          COALESCE(u.total_tokens, 0) AS total_tokens,
          COALESCE(u.today_requests, 0) AS today_requests,
          COALESCE(u.today_characters, 0) AS today_characters
        FROM client_keys k
        LEFT JOIN (
          SELECT
            client_key_id,
            COUNT(*) AS total_requests,
            COALESCE(SUM(input_characters), 0) AS total_characters,
            COALESCE(SUM(total_tokens), 0) AS total_tokens,
            COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS today_requests,
            COALESCE(SUM(CASE WHEN created_at >= ? THEN input_characters ELSE 0 END), 0) AS today_characters
          FROM request_logs
          WHERE client_key_id IS NOT NULL
          GROUP BY client_key_id
        ) u ON u.client_key_id = k.id
        ORDER BY k.created_at DESC`
      )
      .all(dayStart, dayStart) as unknown as ClientKeyRow[];

    return rows.map(mapKeyRow);
  }

  getKeyById(id: string): ClientKeyRecord | null {
    const row = this.db
      .prepare('SELECT * FROM client_keys WHERE id = ?')
      .get(id) as unknown as ClientKeyRow | undefined;
    return row ? mapKeyRow(row) : null;
  }

  verifyRawKey(rawKey: string): ClientKeyRecord | null {
    const hash = this.hashKey(rawKey);
    const row = this.db
      .prepare('SELECT * FROM client_keys WHERE key_hash = ?')
      .get(hash) as unknown as ClientKeyRow | undefined;
    return row ? mapKeyRow(row) : null;
  }

  createKey(input: CreateClientKeyInput): CreateClientKeyResponse {
    const rawKey = `sk-moss-${crypto.randomBytes(18).toString('hex')}`;
    const keyPrefix = `${rawKey.slice(0, 14)}...`;
    const keyHash = this.hashKey(rawKey);
    const id = `ck_${crypto.randomUUID().slice(0, 8)}`;
    const now = Date.now();
    const allowedModels = input.allowedModels ?? [];

    this.db
      .prepare(
        `INSERT INTO client_keys (
          id, name, key_prefix, key_hash, enabled,
          rpm_limit, daily_request_limit, daily_char_limit,
          allowed_models, notes, created_at, updated_at, last_used_at
        ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, NULL)`
      )
      .run(
        id,
        input.name,
        keyPrefix,
        keyHash,
        input.rpmLimit ?? 0,
        input.dailyRequestLimit ?? 0,
        input.dailyCharLimit ?? 0,
        JSON.stringify(allowedModels),
        input.notes ?? '',
        now,
        now
      );

    const key = this.getKeyById(id);
    if (!key) {
      throw new Error(`Failed to load newly created client key ${id}`);
    }
    return { key, rawKey };
  }

  updateKey(id: string, input: UpdateClientKeyInput): ClientKeyRecord | null {
    const existing = this.getKeyById(id);
    if (!existing) return null;

    const sets: string[] = [];
    const params: Array<string | number> = [];

    if (input.name !== undefined) {
      sets.push('name = ?');
      params.push(input.name);
    }
    if (input.enabled !== undefined) {
      sets.push('enabled = ?');
      params.push(input.enabled ? 1 : 0);
    }
    if (input.rpmLimit !== undefined) {
      sets.push('rpm_limit = ?');
      params.push(input.rpmLimit);
    }
    if (input.dailyRequestLimit !== undefined) {
      sets.push('daily_request_limit = ?');
      params.push(input.dailyRequestLimit);
    }
    if (input.dailyCharLimit !== undefined) {
      sets.push('daily_char_limit = ?');
      params.push(input.dailyCharLimit);
    }
    if (input.allowedModels !== undefined) {
      sets.push('allowed_models = ?');
      params.push(JSON.stringify(input.allowedModels));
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
      .prepare(`UPDATE client_keys SET ${sets.join(', ')} WHERE id = ?`)
      .run(...params);

    return this.getKeyById(id);
  }

  deleteKey(id: string): boolean {
    const result = this.db.prepare('DELETE FROM client_keys WHERE id = ?').run(id);
    return Number(result.changes) > 0;
  }

  touchLastUsed(id: string): void {
    this.db
      .prepare('UPDATE client_keys SET last_used_at = ? WHERE id = ?')
      .run(Date.now(), id);
  }

  getTodayUsage(id: string): { requests: number; characters: number } {
    const dayStart = startOfLocalDay();
    const row = this.db
      .prepare(
        `SELECT
          COUNT(*) AS requests,
          COALESCE(SUM(input_characters), 0) AS characters
        FROM request_logs
        WHERE client_key_id = ? AND created_at >= ?`
      )
      .get(id, dayStart) as unknown as { requests: number; characters: number } | undefined;

    return {
      requests: row?.requests ?? 0,
      characters: row?.characters ?? 0,
    };
  }
}
