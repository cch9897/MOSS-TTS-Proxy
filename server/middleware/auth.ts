import crypto from 'node:crypto';
import type { Context, MiddlewareHandler } from 'hono';
import type { ClientKeyRecord } from '../../shared/types.js';
import type { KeysRepo } from '../db/keys-repo.js';
import type { SettingsRepo } from '../db/settings-repo.js';

export const ADMIN_COOKIE_NAME = 'moss_proxy_session';

const RPM_WINDOW_MS = 60_000;
const DEFAULT_SESSION_TTL_MS = 7 * 24 * 3600 * 1000;

export type AppVariables = {
  clientKey: ClientKeyRecord | null;
  clientIp: string;
};

interface AdminSessionPayload {
  iat: number;
  exp: number;
}

interface ErrorResponse {
  error: {
    message: string;
    type: string;
    code: string;
  };
}

function errorResponse(message: string, type: string, code: string): ErrorResponse {
  return { error: { message, type, code } };
}

function stripIpPrefix(value: string): string {
  const trimmed = value.trim();
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('::ffff:')) {
    return trimmed.slice(7);
  }
  return trimmed;
}

export function getClientIp(c: Context): string {
  const forwarded = c.req.header('x-forwarded-for');
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim() ?? '';
    if (first.length > 0) {
      return stripIpPrefix(first);
    }
  }

  const realIp = c.req.header('x-real-ip')?.trim();
  if (realIp) {
    return stripIpPrefix(realIp);
  }

  const env = c.env as
    | { incoming?: { socket?: { remoteAddress?: string } } }
    | undefined;
  const remoteAddress = env?.incoming?.socket?.remoteAddress;
  if (remoteAddress) {
    const stripped = stripIpPrefix(remoteAddress);
    if (stripped.length > 0) {
      return stripped;
    }
  }

  return '127.0.0.1';
}

function normalizeIp(raw: string): string {
  let ip = stripIpPrefix(raw);
  if (ip.startsWith('[')) {
    const closing = ip.indexOf(']');
    if (closing !== -1) {
      ip = ip.slice(1, closing);
    }
  }
  const zoneIndex = ip.indexOf('%');
  if (zoneIndex !== -1) {
    ip = ip.slice(0, zoneIndex);
  }
  ip = ip.toLowerCase();
  if (ip === '::1') {
    return '127.0.0.1';
  }
  return ip;
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet < 0 || octet > 255) return null;
    value = ((value << 8) | octet) >>> 0;
  }
  return value >>> 0;
}

function matchesCidr(ip: string, entry: string): boolean {
  const slashIndex = entry.indexOf('/');
  if (slashIndex === -1) return false;

  const rawBase = entry.slice(0, slashIndex).trim();
  const prefixStr = entry.slice(slashIndex + 1).trim();
  if (!/^\d{1,3}$/.test(prefixStr)) return false;

  let prefix = Number(prefixStr);
  let base = normalizeIp(rawBase);

  // Normalize IPv6 loopback CIDR forms onto IPv4 loopback.
  if (rawBase.toLowerCase() === '::1') {
    if (prefix === 128) {
      base = '127.0.0.1';
      prefix = 32;
    } else {
      return false;
    }
  }

  const prefixBits = prefix;
  if (!Number.isInteger(prefixBits) || prefixBits < 0 || prefixBits > 32) {
    return false;
  }

  const ipInt = ipv4ToInt(ip);
  const baseInt = ipv4ToInt(base);
  if (ipInt === null || baseInt === null) return false;

  const mask = prefixBits === 0 ? 0 : prefixBits === 32
    ? 0xffffffff
    : ((0xffffffff << (32 - prefixBits)) >>> 0);

  return ((ipInt & mask) >>> 0) === ((baseInt & mask) >>> 0);
}

export function isIpAllowed(ip: string, allowlistStr: string): boolean {
  const trimmed = allowlistStr.trim();
  if (trimmed === '' || trimmed === '*') {
    return true;
  }

  const normalizedIp = normalizeIp(ip);
  const entries = trimmed.split(/[\s,]+/).filter((entry) => entry.length > 0);

  for (const rawEntry of entries) {
    const entry = rawEntry.trim();
    if (entry === '*' || entry === '') {
      return true;
    }

    if (entry.includes('/')) {
      if (matchesCidr(normalizedIp, entry)) {
        return true;
      }
      continue;
    }

    const normalizedEntry = normalizeIp(entry);
    if (normalizedIp === normalizedEntry) {
      return true;
    }
  }

  return false;
}

export class RpmLimiter {
  private readonly windows = new Map<string, number[]>();

  checkAndRecord(
    keyId: string,
    rpmLimit: number
  ): { allowed: boolean; current: number; retryAfterSec: number } {
    if (rpmLimit <= 0) {
      return { allowed: true, current: 0, retryAfterSec: 0 };
    }

    const now = Date.now();
    const cutoff = now - RPM_WINDOW_MS;
    const existing = this.windows.get(keyId) ?? [];
    const timestamps = existing.filter((ts) => ts > cutoff);
    this.windows.set(keyId, timestamps);

    if (timestamps.length >= rpmLimit) {
      const oldest = timestamps[0] ?? now;
      const retryAfterMs = Math.max(1000, oldest + RPM_WINDOW_MS - now);
      return {
        allowed: false,
        current: timestamps.length,
        retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1000)),
      };
    }

    timestamps.push(now);
    return {
      allowed: true,
      current: timestamps.length,
      retryAfterSec: 0,
    };
  }
}

function signPayload(payloadPart: string, secret: string): string {
  return crypto.createHmac('sha256', secret).update(payloadPart).digest('hex');
}

export function createAdminSessionToken(
  secret: string,
  ttlMs = DEFAULT_SESSION_TTL_MS
): string {
  const iat = Date.now();
  const exp = iat + ttlMs;
  const payload: AdminSessionPayload = { iat, exp };
  const payloadPart = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const signature = signPayload(payloadPart, secret);
  return `${payloadPart}.${signature}`;
}

export function verifyAdminSessionToken(
  token: string | undefined,
  secret: string
): boolean {
  if (!token || !secret) return false;

  const parts = token.split('.');
  if (parts.length !== 2) return false;

  const payloadPart = parts[0];
  const signaturePart = parts[1];
  if (!payloadPart || !signaturePart) return false;

  const expected = signPayload(payloadPart, secret);
  const provided = signaturePart.toLowerCase();

  if (provided.length !== expected.length) return false;

  const expectedBuf = Buffer.from(expected, 'utf8');
  const providedBuf = Buffer.from(provided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) return false;
  if (!crypto.timingSafeEqual(expectedBuf, providedBuf)) return false;

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
  } catch {
    return false;
  }

  if (typeof parsed !== 'object' || parsed === null) return false;
  const payload = parsed as Partial<AdminSessionPayload>;
  if (typeof payload.exp !== 'number' || typeof payload.iat !== 'number') {
    return false;
  }
  if (!Number.isFinite(payload.exp) || !Number.isFinite(payload.iat)) {
    return false;
  }

  return Date.now() < payload.exp;
}

export function getAdminCookieToken(c: Context): string | undefined {
  const cookieHeader = c.req.header('cookie');
  if (!cookieHeader) return undefined;

  const segments = cookieHeader.split(';');
  for (const segment of segments) {
    const eqIndex = segment.indexOf('=');
    if (eqIndex === -1) continue;
    const name = segment.slice(0, eqIndex).trim();
    if (name !== ADMIN_COOKIE_NAME) continue;

    const rawValue = segment.slice(eqIndex + 1).trim();
    if (rawValue.length === 0) return undefined;

    try {
      const decoded = decodeURIComponent(rawValue);
      return decoded.length > 0 ? decoded : undefined;
    } catch {
      return rawValue;
    }
  }

  return undefined;
}

function extractBearerToken(headerValue: string | undefined): string | undefined {
  if (!headerValue) return undefined;
  const match = /^Bearer\s+(.+)$/i.exec(headerValue.trim());
  if (!match) return undefined;
  const token = match[1]?.trim();
  return token && token.length > 0 ? token : undefined;
}

export function createAdminAuthMiddleware(
  settingsRepo: SettingsRepo
): MiddlewareHandler {
  return async (c, next) => {
    if (!settingsRepo.isAdminAuthEnabled()) {
      await next();
      return;
    }

    const cookieToken = getAdminCookieToken(c);
    const bearerToken = extractBearerToken(c.req.header('authorization'));
    const token = bearerToken ?? cookieToken;
    const secret = settingsRepo.getSessionSecret();

    if (!verifyAdminSessionToken(token, secret)) {
      return c.json(
        errorResponse('Unauthorized', 'authentication_error', 'unauthorized'),
        401
      );
    }

    await next();
  };
}

export function createProxyAuthMiddleware(deps: {
  keysRepo: KeysRepo;
  settingsRepo: SettingsRepo;
  rpmLimiter: RpmLimiter;
}): MiddlewareHandler<{ Variables: AppVariables }> {
  const { keysRepo, settingsRepo, rpmLimiter } = deps;

  return async (c, next) => {
    const settings = settingsRepo.getSettings();
    const ip = getClientIp(c);
    c.set('clientIp', ip);

    if (!isIpAllowed(ip, settings.ipAllowlist)) {
      return c.json(
        errorResponse(
          'Client IP is not in proxy allowlist',
          'permission_error',
          'ip_not_allowed'
        ),
        403
      );
    }

    const authHeaderToken = extractBearerToken(c.req.header('authorization'));
    const apiKeyHeader = c.req.header('x-api-key')?.trim();
    const token = authHeaderToken ?? (apiKeyHeader && apiKeyHeader.length > 0 ? apiKeyHeader : undefined);

    if (token) {
      const key = keysRepo.verifyRawKey(token);

      if (!key) {
        if (settings.requireClientKey) {
          return c.json(
            errorResponse(
              'Invalid proxy API key',
              'authentication_error',
              'invalid_api_key'
            ),
            401
          );
        }
        c.set('clientKey', null);
        await next();
        return;
      }

      if (!key.enabled) {
        return c.json(
          errorResponse(
            'Proxy API key is disabled',
            'permission_error',
            'key_disabled'
          ),
          403
        );
      }

      const rpmResult = rpmLimiter.checkAndRecord(key.id, key.rpmLimit);
      if (!rpmResult.allowed) {
        c.header('Retry-After', String(rpmResult.retryAfterSec));
        return c.json(
          errorResponse(
            `Rate limit exceeded: ${key.rpmLimit} requests per minute`,
            'rate_limit_error',
            'rate_limit_exceeded'
          ),
          429
        );
      }

      const usage = keysRepo.getTodayUsage(key.id);
      if (key.dailyRequestLimit > 0 && usage.requests >= key.dailyRequestLimit) {
        return c.json(
          errorResponse(
            `Daily request limit exceeded: ${key.dailyRequestLimit} requests per day`,
            'rate_limit_error',
            'daily_quota_exceeded'
          ),
          429
        );
      }
      if (key.dailyCharLimit > 0 && usage.characters >= key.dailyCharLimit) {
        return c.json(
          errorResponse(
            `Daily character limit exceeded: ${key.dailyCharLimit} characters per day`,
            'rate_limit_error',
            'daily_quota_exceeded'
          ),
          429
        );
      }

      c.set('clientKey', key);
      await next();
      return;
    }

    if (settings.requireClientKey) {
      return c.json(
        errorResponse(
          'Missing Authorization Bearer API key',
          'authentication_error',
          'missing_api_key'
        ),
        401
      );
    }

    c.set('clientKey', null);
    await next();
  };
}
