import { Hono, type Context } from 'hono';
import type { LogsRepo } from '../db/logs-repo.js';
import type { RequestLogQuery } from '../../shared/types.js';

function parseNumberParam(raw: string | undefined): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (trimmed === '') return undefined;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : undefined;
}

function parseLogQuery(c: Context): RequestLogQuery {
  const query: RequestLogQuery = {};

  const page = parseNumberParam(c.req.query('page'));
  if (page !== undefined) query.page = page;

  const pageSize = parseNumberParam(c.req.query('pageSize'));
  if (pageSize !== undefined) query.pageSize = pageSize;

  const search = c.req.query('search');
  if (search !== undefined && search.trim() !== '') query.search = search;

  const status = c.req.query('status');
  if (status === 'success' || status === 'error') query.status = status;

  const source = c.req.query('source');
  if (source === 'proxy' || source === 'playground') query.source = source;

  const model = c.req.query('model');
  if (model !== undefined && model !== '') query.model = model;

  const endpoint = c.req.query('endpoint');
  if (endpoint !== undefined && endpoint !== '') query.endpoint = endpoint;

  const clientKeyId = c.req.query('clientKeyId');
  if (clientKeyId !== undefined && clientKeyId !== '') query.clientKeyId = clientKeyId;

  const from = parseNumberParam(c.req.query('from'));
  if (from !== undefined) query.from = from;

  const to = parseNumberParam(c.req.query('to'));
  if (to !== undefined) query.to = to;

  return query;
}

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

export function createAdminLogsRoutes(logsRepo: LogsRepo): Hono {
  const app = new Hono();

  app.get('/', (c) => {
    const query = parseLogQuery(c);
    return c.json(logsRepo.queryLogs(query));
  });

  app.get('/export', (c) => {
    const format = c.req.query('format') === 'json' ? 'json' : 'csv';
    const query = parseLogQuery(c);
    const rows = logsRepo.exportLogs(query);
    const filename = `moss-proxy-logs.${format}`;
    const disposition = `attachment; filename="${filename}"`;

    if (format === 'json') {
      return c.body(JSON.stringify(rows, null, 2), 200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': disposition,
      });
    }

    return c.body(logsRepo.toCsv(rows), 200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': disposition,
    });
  });

  app.post('/cleanup', async (c) => {
    const body = await readJsonObject(c);
    const olderThanDays = body?.olderThanDays;

    if (
      typeof olderThanDays !== 'number' ||
      !Number.isFinite(olderThanDays) ||
      olderThanDays < 0
    ) {
      return c.json(
        {
          error: {
            message: 'olderThanDays must be a number greater than or equal to 0',
            type: 'invalid_request_error',
            code: 'invalid_older_than_days',
          },
        },
        400
      );
    }

    const deleted = logsRepo.cleanupOldLogs(olderThanDays);
    return c.json({ deleted });
  });

  app.get('/:id', (c) => {
    const id = c.req.param('id');
    const log = logsRepo.getLogById(id);
    if (!log) {
      return c.json(
        {
          error: {
            message: 'Log not found',
            type: 'not_found_error',
            code: 'log_not_found',
          },
        },
        404
      );
    }
    return c.json(log);
  });

  return app;
}
