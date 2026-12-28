import fs from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { loadConfig, getIntranetUrls } from './config.js';
import { initDatabase } from './db/database.js';
import { createApp } from './app.js';

function loadDotEnv(): void {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf-8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

const config = loadConfig();
const db = initDatabase(config);
const { app, stopBackgroundJobs, upstreamsRepo } = createApp(db, config);

const server = serve(
  {
    fetch: app.fetch,
    hostname: config.host,
    port: config.port,
  },
  (info) => {
    const urls = getIntranetUrls(config.host, info.port);
    const upstreamCount = upstreamsRepo.listUpstreams().length;
    console.log('\n==============================================================');
    console.log(`  MOSS-TTS-Proxy v${config.version} started`);
    console.log('--------------------------------------------------------------');
    for (const url of urls) {
      console.log(`  Dashboard & Proxy : ${url}`);
    }
    console.log(`  MOSS Proxy Base   : ${urls[0]}/v1`);
    console.log(`  SQLite Database   : ${config.databasePath}`);
    console.log(`  Configured Upstreams: ${upstreamCount}`);
    console.log('==============================================================\n');
  }
);

function shutdown(signal: string) {
  console.log(`\nReceived ${signal}, shutting down MOSS-TTS-Proxy...`);
  stopBackgroundJobs();
  server.close(() => {
    try {
      db.close();
    } catch {
      // Ignore close error
    }
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
