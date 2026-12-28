import { Hono, type Context } from 'hono';
import type { SettingsRepo } from '../db/settings-repo.js';
import type { ProxySettings } from '../../shared/types.js';

async function readJsonObject(c: Context): Promise<Record<string, unknown> | null> {
  try {
    const body: unknown = await c.req.json();
    if (body !== null && typeof body === 'object' && !Array.isArray(body)) {
      return body as Record<string, unknown>;
    }
  } catch {
    // Ignore malformed JSON
  }
  return null;
}

interface ValidationOutcome {
  patch: Partial<ProxySettings>;
  error?: string;
}

function validateSettings(body: Record<string, unknown>): ValidationOutcome {
  const patch: Partial<ProxySettings> = {};

  if (body.defaultUpstreamBaseUrl !== undefined) {
    if (typeof body.defaultUpstreamBaseUrl !== 'string') {
      return { patch, error: 'defaultUpstreamBaseUrl must be a string' };
    }
    const trimmed = body.defaultUpstreamBaseUrl.trim();
    if (trimmed === '') {
      return { patch, error: 'defaultUpstreamBaseUrl must not be empty' };
    }
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { patch, error: 'defaultUpstreamBaseUrl must be an http(s) URL' };
      }
    } catch {
      return { patch, error: 'defaultUpstreamBaseUrl must be a valid URL' };
    }
    patch.defaultUpstreamBaseUrl = trimmed;
  }

  if (body.requireClientKey !== undefined) {
    if (typeof body.requireClientKey !== 'boolean') {
      return { patch, error: 'requireClientKey must be a boolean' };
    }
    patch.requireClientKey = body.requireClientKey;
  }

  if (body.ipAllowlist !== undefined) {
    if (typeof body.ipAllowlist !== 'string') {
      return { patch, error: 'ipAllowlist must be a string' };
    }
    patch.ipAllowlist = body.ipAllowlist;
  }

  if (body.upstreamTimeoutMs !== undefined) {
    if (
      typeof body.upstreamTimeoutMs !== 'number' ||
      !Number.isFinite(body.upstreamTimeoutMs) ||
      body.upstreamTimeoutMs <= 0
    ) {
      return { patch, error: 'upstreamTimeoutMs must be a positive number' };
    }
    patch.upstreamTimeoutMs = body.upstreamTimeoutMs;
  }

  if (body.logInputText !== undefined) {
    if (typeof body.logInputText !== 'boolean') {
      return { patch, error: 'logInputText must be a boolean' };
    }
    patch.logInputText = body.logInputText;
  }

  if (body.logRetentionDays !== undefined) {
    if (
      typeof body.logRetentionDays !== 'number' ||
      !Number.isFinite(body.logRetentionDays) ||
      body.logRetentionDays < 0
    ) {
      return { patch, error: 'logRetentionDays must be a number greater than or equal to 0' };
    }
    patch.logRetentionDays = body.logRetentionDays;
  }

  if (body.corsOrigins !== undefined) {
    if (typeof body.corsOrigins !== 'string') {
      return { patch, error: 'corsOrigins must be a string' };
    }
    patch.corsOrigins = body.corsOrigins;
  }

  // adminAuthEnabled is derived from the stored password and cannot be toggled here.
  return { patch };
}

export function createAdminSettingsRoutes(settingsRepo: SettingsRepo): Hono {
  const app = new Hono();

  app.get('/', (c) => {
    return c.json(settingsRepo.getSettings());
  });

  app.put('/', async (c) => {
    const body = await readJsonObject(c);
    if (!body) {
      return c.json(
        {
          error: {
            message: 'Invalid JSON body',
            type: 'invalid_request_error',
            code: 'invalid_body',
          },
        },
        400
      );
    }

    const { patch, error } = validateSettings(body);
    if (error) {
      return c.json(
        {
          error: {
            message: error,
            type: 'invalid_request_error',
            code: 'invalid_settings',
          },
        },
        400
      );
    }

    const updated = settingsRepo.updateSettings(patch);
    return c.json(updated);
  });

  return app;
}
