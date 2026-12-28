import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import type { DatabaseSync } from 'node:sqlite';
import type { ServerConfig } from './config.js';
import { KeysRepo } from './db/keys-repo.js';
import { UpstreamsRepo } from './db/upstreams-repo.js';
import { SettingsRepo } from './db/settings-repo.js';
import { LogsRepo } from './db/logs-repo.js';
import { AnalyticsRepo } from './db/analytics-repo.js';
import {
  RpmLimiter,
  createAdminAuthMiddleware,
  createProxyAuthMiddleware,
  type AppVariables,
} from './middleware/auth.js';
import { createProxyRoutes } from './routes/proxy.js';
import { createAdminAuthRoutes } from './routes/admin-auth.js';
import { createAdminStatsRoutes } from './routes/admin-stats.js';
import { createAdminLogsRoutes } from './routes/admin-logs.js';
import { createAdminKeysRoutes } from './routes/admin-keys.js';
import { createAdminUpstreamsRoutes } from './routes/admin-upstreams.js';
import { createAdminSettingsRoutes } from './routes/admin-settings.js';
import { createAdminPlaygroundRoutes } from './routes/admin-playground.js';

export interface AppContext {
  app: Hono<{ Variables: AppVariables }>;
  keysRepo: KeysRepo;
  upstreamsRepo: UpstreamsRepo;
  settingsRepo: SettingsRepo;
  logsRepo: LogsRepo;
  analyticsRepo: AnalyticsRepo;
  rpmLimiter: RpmLimiter;
  stopBackgroundJobs: () => void;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

function resolvePublicDir(): string {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(process.cwd(), 'dist/public'),
    path.resolve(__dirname, '../public'),
    path.resolve(__dirname, '../../dist/public'),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, 'index.html'))) {
      return dir;
    }
  }
  return candidates[0];
}

export function createApp(
  db: DatabaseSync,
  config: ServerConfig,
  options?: { fetchImpl?: typeof fetch; enableRetentionJob?: boolean }
): AppContext {
  const keysRepo = new KeysRepo(db);
  const upstreamsRepo = new UpstreamsRepo(db);
  const settingsRepo = new SettingsRepo(db);
  const logsRepo = new LogsRepo(db);
  const analyticsRepo = new AnalyticsRepo(db);
  const rpmLimiter = new RpmLimiter();

  const app = new Hono<{ Variables: AppVariables }>();

  // Dynamic CORS based on proxy settings
  app.use(
    '*',
    cors({
      origin: (origin) => {
        const configured = settingsRepo.getSettings().corsOrigins.trim();
        if (!configured || configured === '*') return origin || '*';
        const allowed = configured.split(',').map((s) => s.trim()).filter(Boolean);
        if (origin && allowed.includes(origin)) return origin;
        return allowed[0] || '';
      },
      allowMethods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowHeaders: ['Authorization', 'Content-Type', 'Accept', 'Platform', 'X-API-Key', 'x-api-key'],
      exposeHeaders: [
        'Content-Type',
        'Content-Disposition',
        'X-Moss-Proxy-Request-Id',
        'X-Moss-Proxy-Upstream',
        'X-Audio-Sample-Rate',
        'X-Audio-Channels',
        'X-Audio-Bit-Depth',
        'Retry-After',
      ],
      credentials: true,
    })
  );

  // Health endpoint (always accessible for Docker / K8s / load balancers)
  app.get('/health', (c) => {
    const upstreams = upstreamsRepo.listUpstreams();
    const activeUpstreams = upstreams.filter((u) => u.enabled);
    return c.json({
      status: 'ok',
      service: 'moss-tts-proxy',
      version: config.version,
      uptimeSec: Math.floor(process.uptime()),
      upstreams: {
        total: upstreams.length,
        active: activeUpstreams.length,
        healthy: activeUpstreams.filter((u) => u.lastStatus !== 'error').length,
      },
    });
  });

  // Public admin auth endpoints
  app.route('/api/admin/auth', createAdminAuthRoutes(settingsRepo));

  // Protected admin management & playground endpoints
  const adminAuth = createAdminAuthMiddleware(settingsRepo);
  const proxyDeps = {
    keysRepo,
    upstreamsRepo,
    logsRepo,
    settingsRepo,
    fetchImpl: options?.fetchImpl,
  };

  app.use('/api/admin/stats/*', adminAuth);
  app.use('/api/admin/logs/*', adminAuth);
  app.use('/api/admin/logs', adminAuth);
  app.use('/api/admin/keys/*', adminAuth);
  app.use('/api/admin/keys', adminAuth);
  app.use('/api/admin/upstreams/*', adminAuth);
  app.use('/api/admin/upstreams', adminAuth);
  app.use('/api/admin/settings/*', adminAuth);
  app.use('/api/admin/settings', adminAuth);
  app.use('/api/admin/playground/*', adminAuth);

  app.route('/api/admin/stats', createAdminStatsRoutes({ analyticsRepo, logsRepo, config }));
  app.route('/api/admin/logs', createAdminLogsRoutes(logsRepo));
  app.route('/api/admin/keys', createAdminKeysRoutes(keysRepo));
  app.route('/api/admin/upstreams', createAdminUpstreamsRoutes(upstreamsRepo, options?.fetchImpl));
  app.route('/api/admin/settings', createAdminSettingsRoutes(settingsRepo));
  app.route('/api/admin/playground', createAdminPlaygroundRoutes(proxyDeps));

  // Intranet MOSS reverse proxy (/v1/*)
  app.use('/v1/*', createProxyAuthMiddleware({ keysRepo, settingsRepo, rpmLimiter }));
  app.route('/v1', createProxyRoutes(proxyDeps));

  // Embedded Web Dashboard static SPA serving
  const publicDir = resolvePublicDir();
  app.get('*', (c) => {
    const reqPath = new URL(c.req.url).pathname;
    if (reqPath.startsWith('/api/') || reqPath.startsWith('/v1/')) {
      return c.json({ error: { message: 'Not Found', type: 'not_found_error', code: 'not_found' } }, 404);
    }

    const safeRel = path.normalize(reqPath).replace(/^(\.\.(\/|\\|$))+/, '').replace(/^\/+/, '');
    const candidate = safeRel ? path.join(publicDir, safeRel) : path.join(publicDir, 'index.html');

    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      const ext = path.extname(candidate).toLowerCase();
      const mime = MIME_TYPES[ext] || 'application/octet-stream';
      const content = fs.readFileSync(candidate);
      const cacheControl = safeRel.startsWith('assets/')
        ? 'public, max-age=31536000, immutable'
        : 'no-cache';
      return new Response(content, {
        status: 200,
        headers: {
          'Content-Type': mime,
          'Cache-Control': cacheControl,
        },
      });
    }

    const indexPath = path.join(publicDir, 'index.html');
    if (fs.existsSync(indexPath)) {
      return new Response(fs.readFileSync(indexPath), {
        status: 200,
        headers: {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-cache',
        },
      });
    }

    return c.html(
      `<html><body style="font-family:sans-serif;background:#020617;color:#e2e8f0;padding:40px">
        <h1>MOSS-TTS-Proxy Server Running</h1>
        <p>Web Dashboard assets not built yet. Run <code>pnpm run build:web</code> or start Vite dev server with <code>pnpm run dev</code>.</p>
      </body></html>`,
      200
    );
  });

  // Periodic log retention cleanup (every 6 hours)
  let retentionTimer: ReturnType<typeof setInterval> | null = null;
  if (options?.enableRetentionJob !== false) {
    retentionTimer = setInterval(() => {
      try {
        const days = settingsRepo.getSettings().logRetentionDays;
        if (days > 0) {
          logsRepo.cleanupOldLogs(days);
        }
      } catch {
        // Ignore periodic cleanup errors
      }
    }, 6 * 3600 * 1000);
    retentionTimer.unref();
  }

  return {
    app,
    keysRepo,
    upstreamsRepo,
    settingsRepo,
    logsRepo,
    analyticsRepo,
    rpmLimiter,
    stopBackgroundJobs: () => {
      if (retentionTimer) clearInterval(retentionTimer);
    },
  };
}
