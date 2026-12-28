import fs from 'node:fs';
import { Hono } from 'hono';
import { getIntranetUrls, type ServerConfig } from '../config.js';
import type { AnalyticsRepo } from '../db/analytics-repo.js';
import type { LogsRepo } from '../db/logs-repo.js';
import type { StatsRange, SystemInfo } from '../../shared/types.js';

function parseRange(raw: string | undefined): StatsRange {
  if (raw === '24h' || raw === '7d' || raw === '30d' || raw === 'all') {
    return raw;
  }
  return '24h';
}

export function createAdminStatsRoutes(deps: {
  analyticsRepo: AnalyticsRepo;
  logsRepo: LogsRepo;
  config: ServerConfig;
}): Hono {
  const { analyticsRepo, logsRepo, config } = deps;
  const app = new Hono();

  app.get('/overview', (c) => {
    const range = parseRange(c.req.query('range'));
    return c.json(analyticsRepo.getOverview(range));
  });

  app.get('/timeseries', (c) => {
    const range = parseRange(c.req.query('range'));
    return c.json({ points: analyticsRepo.getTimeSeries(range) });
  });

  app.get('/breakdown', (c) => {
    const range = parseRange(c.req.query('range'));
    return c.json(analyticsRepo.getBreakdown(range));
  });

  app.get('/system', (c) => {
    let databaseSizeBytes = 0;
    try {
      if (config.databasePath !== ':memory:') {
        databaseSizeBytes = fs.statSync(config.databasePath).size;
      }
    } catch {
      databaseSizeBytes = 0;
    }

    const systemInfo: SystemInfo = {
      version: config.version,
      nodeVersion: process.version,
      uptimeSec: Math.floor(process.uptime()),
      host: config.host,
      port: config.port,
      intranetUrls: getIntranetUrls(config.host, config.port),
      databasePath: config.databasePath,
      databaseSizeBytes,
      totalLogsCount: logsRepo.getTotalCount(),
    };

    return c.json(systemInfo);
  });

  return app;
}
