import path from 'node:path';
import os from 'node:os';

export interface ServerConfig {
  host: string;
  port: number;
  databasePath: string;
  defaultUpstreamBaseUrl: string;
  initialMossApiKey: string;
  adminPassword: string;
  sessionSecret: string;
  requireClientKey: boolean;
  ipAllowlist: string;
  upstreamTimeoutMs: number;
  logInputText: boolean;
  logRetentionDays: number;
  corsOrigins: string;
  version: string;
}

function parseBool(val: string | undefined, fallback: boolean): boolean {
  if (val === undefined || val === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(val.trim().toLowerCase());
}

function parseIntSafe(val: string | undefined, fallback: number): number {
  if (val === undefined || val === '') return fallback;
  const n = Number.parseInt(val, 10);
  return Number.isFinite(n) ? n : fallback;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  return {
    host: env.HOST?.trim() || '0.0.0.0',
    port: parseIntSafe(env.PORT, 8787),
    databasePath: path.resolve(env.DATABASE_PATH?.trim() || './data/moss-proxy.db'),
    defaultUpstreamBaseUrl: (env.MOSS_UPSTREAM_BASE_URL?.trim() || 'https://api.moss.cn').replace(/\/+$/, ''),
    initialMossApiKey: env.MOSS_API_KEY?.trim() || '',
    adminPassword: env.ADMIN_PASSWORD?.trim() || '',
    sessionSecret: env.SESSION_SECRET?.trim() || '',
    requireClientKey: parseBool(env.REQUIRE_CLIENT_KEY, true),
    ipAllowlist: env.IP_ALLOWLIST?.trim() || '',
    upstreamTimeoutMs: parseIntSafe(env.UPSTREAM_TIMEOUT_MS, 180000),
    logInputText: parseBool(env.LOG_INPUT_TEXT, true),
    logRetentionDays: parseIntSafe(env.LOG_RETENTION_DAYS, 30),
    corsOrigins: env.CORS_ORIGINS?.trim() || '*',
    version: '1.0.0',
  };
}

export function getIntranetUrls(host: string, port: number): string[] {
  const urls: string[] = [];
  if (host !== '0.0.0.0' && host !== '::') {
    urls.push(`http://${host}:${port}`);
    return urls;
  }
  urls.push(`http://127.0.0.1:${port}`);
  const nets = os.networkInterfaces();
  for (const entries of Object.values(nets)) {
    if (!entries) continue;
    for (const net of entries) {
      if (net.family === 'IPv4' && !net.internal) {
        urls.push(`http://${net.address}:${port}`);
      }
    }
  }
  return Array.from(new Set(urls));
}
