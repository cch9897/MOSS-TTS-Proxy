import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import type { ServerConfig } from '../config.js';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt:${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, originalHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const original = Buffer.from(originalHex, 'hex');
  if (derived.length !== original.length) return false;
  return crypto.timingSafeEqual(derived, original);
}

export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 6)}...${trimmed.slice(-4)}`;
}

export function initDatabase(config: ServerConfig): DatabaseSync {
  if (config.databasePath !== ':memory:') {
    const dir = path.dirname(config.databasePath);
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(config.databasePath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS upstreams (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      base_url TEXT NOT NULL,
      api_key TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      priority INTEGER NOT NULL DEFAULT 10,
      weight INTEGER NOT NULL DEFAULT 1,
      timeout_ms INTEGER NOT NULL DEFAULT 180000,
      notes TEXT NOT NULL DEFAULT '',
      last_status TEXT NOT NULL DEFAULT 'unknown',
      last_error TEXT,
      last_checked_at INTEGER,
      total_requests INTEGER NOT NULL DEFAULT 0,
      failed_requests INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS client_keys (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      key_prefix TEXT NOT NULL,
      key_hash TEXT NOT NULL UNIQUE,
      enabled INTEGER NOT NULL DEFAULT 1,
      rpm_limit INTEGER NOT NULL DEFAULT 0,
      daily_request_limit INTEGER NOT NULL DEFAULT 0,
      daily_char_limit INTEGER NOT NULL DEFAULT 0,
      allowed_models TEXT NOT NULL DEFAULT '[]',
      notes TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      last_used_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS request_logs (
      id TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      source TEXT NOT NULL DEFAULT 'proxy',
      client_key_id TEXT,
      client_key_name TEXT,
      client_ip TEXT NOT NULL DEFAULT '',
      upstream_id TEXT,
      upstream_name TEXT,
      method TEXT NOT NULL,
      endpoint TEXT NOT NULL,
      query_string TEXT,
      model TEXT,
      voice_id TEXT,
      mode TEXT NOT NULL DEFAULT 'other',
      response_format TEXT,
      status_code INTEGER NOT NULL,
      success INTEGER NOT NULL DEFAULT 0,
      latency_ms INTEGER NOT NULL DEFAULT 0,
      ttfb_ms INTEGER,
      input_characters INTEGER NOT NULL DEFAULT 0,
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      completion_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      request_bytes INTEGER NOT NULL DEFAULT 0,
      response_bytes INTEGER NOT NULL DEFAULT 0,
      task_id TEXT,
      input_preview TEXT,
      request_meta TEXT,
      error_code TEXT,
      error_message TEXT
    );

    CREATE INDEX IF NOT EXISTS idx_logs_created_at ON request_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_logs_client_key_created ON request_logs(client_key_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_logs_model_created ON request_logs(model, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_logs_endpoint_created ON request_logs(endpoint, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_logs_task_id ON request_logs(task_id);
    CREATE INDEX IF NOT EXISTS idx_logs_status_created ON request_logs(status_code, created_at DESC);
  `);

  const now = Date.now();
  const upsertDefaultSetting = db.prepare(
    'INSERT OR IGNORE INTO settings (key, value, updated_at) VALUES (?, ?, ?)'
  );

  upsertDefaultSetting.run('default_upstream_base_url', config.defaultUpstreamBaseUrl, now);
  upsertDefaultSetting.run('require_client_key', String(config.requireClientKey), now);
  upsertDefaultSetting.run('ip_allowlist', config.ipAllowlist, now);
  upsertDefaultSetting.run('upstream_timeout_ms', String(config.upstreamTimeoutMs), now);
  upsertDefaultSetting.run('log_input_text', String(config.logInputText), now);
  upsertDefaultSetting.run('log_retention_days', String(config.logRetentionDays), now);
  upsertDefaultSetting.run('cors_origins', config.corsOrigins, now);

  const sessionSecret = config.sessionSecret || crypto.randomBytes(32).toString('hex');
  upsertDefaultSetting.run('session_secret', sessionSecret, now);

  if (config.adminPassword) {
    upsertDefaultSetting.run('admin_password_hash', hashPassword(config.adminPassword), now);
  } else {
    upsertDefaultSetting.run('admin_password_hash', '', now);
  }

  // Seed initial upstream from MOSS_API_KEY env var if no upstreams exist yet
  if (config.initialMossApiKey) {
    const countRow = db.prepare('SELECT COUNT(*) as cnt FROM upstreams').get() as { cnt: number };
    if (countRow.cnt === 0) {
      db.prepare(
        `INSERT INTO upstreams (
          id, name, base_url, api_key, enabled, priority, weight, timeout_ms, notes,
          last_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, 1, 10, 1, ?, ?, 'unknown', ?, ?)`
      ).run(
        `up_${crypto.randomUUID().slice(0, 8)}`,
        'Default MOSS Upstream (Env)',
        config.defaultUpstreamBaseUrl,
        config.initialMossApiKey,
        config.upstreamTimeoutMs,
        'Auto-seeded from MOSS_API_KEY environment variable',
        now,
        now
      );
    }
  }

  return db;
}
