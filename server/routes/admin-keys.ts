import { Hono, type Context } from 'hono';
import type { KeysRepo } from '../db/keys-repo.js';
import type {
  CreateClientKeyInput,
  UpdateClientKeyInput,
} from '../../shared/types.js';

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

function asStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.filter((item): item is string => typeof item === 'string');
}

export function createAdminKeysRoutes(keysRepo: KeysRepo): Hono {
  const app = new Hono();

  app.get('/', (c) => {
    return c.json({ items: keysRepo.listKeys() });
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
    if (!name) {
      return c.json(
        {
          error: {
            message: 'name is required',
            type: 'invalid_request_error',
            code: 'invalid_name',
          },
        },
        400
      );
    }

    const input: CreateClientKeyInput = { name };
    const rpmLimit = asFiniteNumber(body.rpmLimit);
    if (rpmLimit !== undefined) input.rpmLimit = rpmLimit;
    const dailyRequestLimit = asFiniteNumber(body.dailyRequestLimit);
    if (dailyRequestLimit !== undefined) input.dailyRequestLimit = dailyRequestLimit;
    const dailyCharLimit = asFiniteNumber(body.dailyCharLimit);
    if (dailyCharLimit !== undefined) input.dailyCharLimit = dailyCharLimit;
    const allowedModels = asStringArray(body.allowedModels);
    if (allowedModels !== undefined) input.allowedModels = allowedModels;
    if (typeof body.notes === 'string') input.notes = body.notes;

    const created = keysRepo.createKey(input);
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

    const patch: UpdateClientKeyInput = {};
    if (typeof body.name === 'string') patch.name = body.name.trim();
    if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
    const rpmLimit = asFiniteNumber(body.rpmLimit);
    if (rpmLimit !== undefined) patch.rpmLimit = rpmLimit;
    const dailyRequestLimit = asFiniteNumber(body.dailyRequestLimit);
    if (dailyRequestLimit !== undefined) patch.dailyRequestLimit = dailyRequestLimit;
    const dailyCharLimit = asFiniteNumber(body.dailyCharLimit);
    if (dailyCharLimit !== undefined) patch.dailyCharLimit = dailyCharLimit;
    const allowedModels = asStringArray(body.allowedModels);
    if (allowedModels !== undefined) patch.allowedModels = allowedModels;
    if (typeof body.notes === 'string') patch.notes = body.notes;

    const updated = keysRepo.updateKey(id, patch);
    if (!updated) {
      return c.json(
        {
          error: {
            message: 'Client key not found',
            type: 'not_found_error',
            code: 'key_not_found',
          },
        },
        404
      );
    }
    return c.json(updated);
  });

  app.delete('/:id', (c) => {
    const id = c.req.param('id');
    const deleted = keysRepo.deleteKey(id);
    if (!deleted) {
      return c.json(
        {
          error: {
            message: 'Client key not found',
            type: 'not_found_error',
            code: 'key_not_found',
          },
        },
        404
      );
    }
    return c.json({ ok: true });
  });

  return app;
}
