import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { ProxySettings } from '../../shared/types.js';
import { hashPassword, verifyPassword } from './database.js';

interface SettingRow {
  key: string;
  value: string;
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
}

function parseIntSafe(value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export class SettingsRepo {
  constructor(private db: DatabaseSync) {}

  getRaw(key: string): string | null {
    const row = this.db
      .prepare('SELECT value FROM settings WHERE key = ?')
      .get(key) as unknown as { value: string } | undefined;
    return row ? row.value : null;
  }

  setRaw(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO settings (key, value, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           value = excluded.value,
           updated_at = excluded.updated_at`
      )
      .run(key, value, Date.now());
  }

  getSettings(): ProxySettings {
    const rows = this.db
      .prepare('SELECT key, value FROM settings')
      .all() as unknown as SettingRow[];
    const values = new Map<string, string>();
    for (const row of rows) {
      values.set(row.key, row.value);
    }

    return {
      defaultUpstreamBaseUrl:
        values.get('default_upstream_base_url') ?? 'https://api.moss.cn',
      requireClientKey: parseBool(values.get('require_client_key'), true),
      ipAllowlist: values.get('ip_allowlist') ?? '',
      upstreamTimeoutMs: parseIntSafe(values.get('upstream_timeout_ms'), 180000),
      logInputText: parseBool(values.get('log_input_text'), true),
      logRetentionDays: parseIntSafe(values.get('log_retention_days'), 30),
      adminAuthEnabled: this.isAdminAuthEnabled(),
      corsOrigins: values.get('cors_origins') ?? '*',
    };
  }

  updateSettings(patch: Partial<ProxySettings>): ProxySettings {
    if (patch.defaultUpstreamBaseUrl !== undefined) {
      this.setRaw('default_upstream_base_url', patch.defaultUpstreamBaseUrl);
    }
    if (patch.requireClientKey !== undefined) {
      this.setRaw('require_client_key', String(patch.requireClientKey));
    }
    if (patch.ipAllowlist !== undefined) {
      this.setRaw('ip_allowlist', patch.ipAllowlist);
    }
    if (patch.upstreamTimeoutMs !== undefined) {
      this.setRaw('upstream_timeout_ms', String(patch.upstreamTimeoutMs));
    }
    if (patch.logInputText !== undefined) {
      this.setRaw('log_input_text', String(patch.logInputText));
    }
    if (patch.logRetentionDays !== undefined) {
      this.setRaw('log_retention_days', String(patch.logRetentionDays));
    }
    if (patch.corsOrigins !== undefined) {
      this.setRaw('cors_origins', patch.corsOrigins);
    }

    return this.getSettings();
  }

  getSessionSecret(): string {
    const existing = this.getRaw('session_secret');
    if (existing && existing !== '') return existing;
    const generated = crypto.randomBytes(32).toString('hex');
    this.setRaw('session_secret', generated);
    return generated;
  }

  isAdminAuthEnabled(): boolean {
    const hash = this.getRaw('admin_password_hash');
    return hash !== null && hash !== '';
  }

  verifyAdminPassword(password: string): boolean {
    const hash = this.getRaw('admin_password_hash');
    if (!hash) return false;
    return verifyPassword(password, hash);
  }

  setAdminPassword(newPassword: string): void {
    if (newPassword === '') {
      this.setRaw('admin_password_hash', '');
      return;
    }
    this.setRaw('admin_password_hash', hashPassword(newPassword));
  }
}
