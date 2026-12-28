import { Hono, type Context } from 'hono';
import type { UpstreamsRepo } from '../db/upstreams-repo.js';
import type {
  CreateUpstreamInput,
  UpdateUpstreamInput,
  UpstreamTestResult,
} from '../../shared/types.js';

const TEST_TIMEOUT_MS = 15000;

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

function asFiniteNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function extractModels(payload: unknown): string[] {
  let items: unknown[] = [];
  if (Array.isArray(payload)) {
    items = payload;
  } else if (payload !== null && typeof payload === 'object') {
    const data = (payload as { data?: unknown }).data;
    if (Array.isArray(data)) items = data;
  }

  const models: string[] = [];
  for (const item of items) {
    if (typeof item === 'string') {
      if (item.length > 0) models.push(item);
      continue;
    }
    if (item !== null && typeof item === 'object') {
      const id = (item as { id?: unknown }).id;
      if (typeof id === 'string' && id.length > 0) {
        models.push(id);
      }
    }
  }
  return models;
}

function extractErrorMessage(payload: unknown, fallback: string): string {
  if (payload !== null && typeof payload === 'object') {
    const obj = payload as Record<string, unknown>;
    const err = obj.error;
    if (typeof err === 'string' && err.length > 0) return err;
    if (err !== null && typeof err === 'object') {
      const errObj = err as Record<string, unknown>;
      for (const key of ['message', 'error_msg', 'error']) {
        const value = errObj[key];
        if (typeof value === 'string' && value.length > 0) return value;
      }
    }
    if (typeof obj.message === 'string' && obj.message.length > 0) return obj.message;
  }
  return fallback;
}

function describeError(err: unknown): string {
  if (err instanceof Error) {
    return err.message || err.name || 'Unknown error';
  }
  if (typeof err === 'string' && err.length > 0) return err;
  return 'Unknown error';
}

async function readJsonSafe(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

export function createAdminUpstreamsRoutes(
  upstreamsRepo: UpstreamsRepo,
  fetchImpl?: typeof fetch
): Hono {
  const app = new Hono();

  app.get('/', (c) => {
    return c.json({ items: upstreamsRepo.listUpstreams() });
  });

  app.post('/', async (c) => {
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

    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : '';
    if (!name || !apiKey) {
      return c.json(
        {
          error: {
            message: 'name and apiKey are required',
            type: 'invalid_request_error',
            code: 'invalid_upstream',
          },
        },
        400
      );
    }

    const input: CreateUpstreamInput = { name, apiKey };
    if (typeof body.baseUrl === 'string') input.baseUrl = body.baseUrl;
    if (typeof body.enabled === 'boolean') input.enabled = body.enabled;
    const priority = asFiniteNumber(body.priority);
    if (priority !== undefined) input.priority = priority;
    const weight = asFiniteNumber(body.weight);
    if (weight !== undefined) input.weight = weight;
    const timeoutMs = asFiniteNumber(body.timeoutMs);
    if (timeoutMs !== undefined) input.timeoutMs = timeoutMs;
    if (typeof body.notes === 'string') input.notes = body.notes;

    const created = upstreamsRepo.createUpstream(input);
    return c.json(created, 201);
  });

  app.patch('/:id', async (c) => {
    const id = c.req.param('id');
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

    const patch: UpdateUpstreamInput = {};
    if (typeof body.name === 'string') patch.name = body.name.trim();
    if (typeof body.baseUrl === 'string') patch.baseUrl = body.baseUrl;
    if (typeof body.apiKey === 'string' && body.apiKey.trim() !== '') {
      patch.apiKey = body.apiKey.trim();
    }
    if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
    const priority = asFiniteNumber(body.priority);
    if (priority !== undefined) patch.priority = priority;
    const weight = asFiniteNumber(body.weight);
    if (weight !== undefined) patch.weight = weight;
    const timeoutMs = asFiniteNumber(body.timeoutMs);
    if (timeoutMs !== undefined) patch.timeoutMs = timeoutMs;
    if (typeof body.notes === 'string') patch.notes = body.notes;

    const updated = upstreamsRepo.updateUpstream(id, patch);
    if (!updated) {
      return c.json(
        {
          error: {
            message: 'Upstream not found',
            type: 'not_found_error',
            code: 'upstream_not_found',
          },
        },
        404
      );
    }
    return c.json(updated);
  });

  app.delete('/:id', (c) => {
    const id = c.req.param('id');
    const deleted = upstreamsRepo.deleteUpstream(id);
    if (!deleted) {
      return c.json(
        {
          error: {
            message: 'Upstream not found',
            type: 'not_found_error',
            code: 'upstream_not_found',
          },
        },
        404
      );
    }
    return c.json({ ok: true });
  });

  app.post('/:id/test', async (c) => {
    const id = c.req.param('id');
    const upstream = upstreamsRepo.getByIdWithSecret(id);
    if (!upstream) {
      return c.json(
        {
          error: {
            message: 'Upstream not found',
            type: 'not_found_error',
            code: 'upstream_not_found',
          },
        },
        404
      );
    }

    const baseUrl = upstream.baseUrl.replace(/\/+$/, '');
    const url = `${baseUrl}/v1/models`;
    const startedAt = Date.now();
    const controller = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, TEST_TIMEOUT_MS);

    const doFetch = fetchImpl ?? globalThis.fetch;
    let result: UpstreamTestResult;

    try {
      const res = await doFetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${upstream.apiKey}`,
          Accept: 'application/json',
        },
        signal: controller.signal,
      });
      const latencyMs = Math.max(0, Date.now() - startedAt);

      if (res.ok) {
        const payload = await readJsonSafe(res);
        if (payload === null) {
          result = {
            ok: false,
            statusCode: res.status,
            latencyMs,
            modelsCount: 0,
            models: [],
            error: 'Upstream returned an invalid JSON response',
          };
        } else {
          const models = extractModels(payload);
          result = {
            ok: true,
            statusCode: res.status,
            latencyMs,
            modelsCount: models.length,
            models,
          };
        }
      } else {
        const payload = await readJsonSafe(res);
        const error = extractErrorMessage(payload, `HTTP ${res.status}`);
        result = {
          ok: false,
          statusCode: res.status,
          latencyMs,
          modelsCount: 0,
          models: [],
          error,
        };
      }
    } catch (err) {
      const latencyMs = Math.max(0, Date.now() - startedAt);
      const aborted =
        timedOut ||
        (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError'));
      result = {
        ok: false,
        statusCode: 0,
        latencyMs,
        modelsCount: 0,
        models: [],
        error: aborted
          ? `Upstream request timed out after ${TEST_TIMEOUT_MS}ms`
          : describeError(err),
      };
    } finally {
      clearTimeout(timer);
    }

    upstreamsRepo.recordUpstreamResult(
      upstream.id,
      result.ok,
      result.ok ? null : (result.error ?? 'Unknown error')
    );

    return c.json(result);
  });

  return app;
}
