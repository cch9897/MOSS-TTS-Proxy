import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { loadConfig, type ServerConfig } from '../server/config.js';
import {
  initDatabase,
  hashPassword,
  verifyPassword,
  maskApiKey,
} from '../server/db/database.js';
import { KeysRepo } from '../server/db/keys-repo.js';
import { UpstreamsRepo } from '../server/db/upstreams-repo.js';
import { SettingsRepo } from '../server/db/settings-repo.js';
import { LogsRepo, type InsertRequestLogInput } from '../server/db/logs-repo.js';
import { AnalyticsRepo } from '../server/db/analytics-repo.js';
import {
  isIpAllowed,
  RpmLimiter,
  createAdminSessionToken,
  verifyAdminSessionToken,
} from '../server/middleware/auth.js';

function makeConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return {
    ...loadConfig({}),
    databasePath: ':memory:',
    ...overrides,
  };
}

function makeLogInput(
  overrides: Partial<InsertRequestLogInput> = {}
): InsertRequestLogInput {
  return {
    source: 'proxy',
    clientKeyId: null,
    clientKeyName: null,
    clientIp: '127.0.0.1',
    upstreamId: null,
    upstreamName: null,
    method: 'POST',
    endpoint: '/v1/audio/speech',
    queryString: null,
    model: 'moss-tts',
    voiceId: null,
    mode: 'sync_audio',
    responseFormat: null,
    statusCode: 200,
    success: true,
    latencyMs: 100,
    ttfbMs: null,
    inputCharacters: 0,
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    requestBytes: 0,
    responseBytes: 0,
    taskId: null,
    inputPreview: null,
    requestMeta: null,
    errorCode: null,
    errorMessage: null,
    ...overrides,
  };
}

let db!: DatabaseSync;

function freshDb(overrides: Partial<ServerConfig> = {}): DatabaseSync {
  db = initDatabase(makeConfig(overrides));
  return db;
}

afterEach(() => {
  vi.useRealTimers();
  try {
    db?.close();
  } catch {
    // Already closed by an individual test.
  }
});

describe('database utilities', () => {
  it('hashes and verifies passwords', () => {
    const hash = hashPassword('s3cret-pass');
    expect(hash.startsWith('scrypt:')).toBe(true);
    expect(verifyPassword('s3cret-pass', hash)).toBe(true);
    expect(verifyPassword('wrong-pass', hash)).toBe(false);
    expect(verifyPassword('s3cret-pass', 'not-a-valid-hash')).toBe(false);
  });

  it('masks API keys', () => {
    expect(maskApiKey('short')).toBe('****');
    expect(maskApiKey('12345678')).toBe('****');
    expect(maskApiKey('123456789')).toBe('123456...6789');
    expect(maskApiKey('moss-secret-key-abcd')).toBe('moss-s...abcd');
  });
});

describe('KeysRepo', () => {
  let repo: KeysRepo;
  let logs: LogsRepo;

  beforeEach(() => {
    freshDb();
    repo = new KeysRepo(db);
    logs = new LogsRepo(db);
  });

  it('creates keys with the expected raw key and prefix format', () => {
    const { key, rawKey } = repo.createKey({
      name: 'Test Key',
      rpmLimit: 60,
      dailyRequestLimit: 1000,
      dailyCharLimit: 50000,
      allowedModels: ['moss-tts', 'moss-tts-2'],
      notes: 'some notes',
    });

    expect(rawKey).toMatch(/^sk-moss-[0-9a-f]{36}$/);
    expect(key.id).toMatch(/^ck_[0-9a-f]{8}$/);
    expect(key.keyPrefix).toBe(`${rawKey.slice(0, 14)}...`);
    expect(key.name).toBe('Test Key');
    expect(key.enabled).toBe(true);
    expect(key.rpmLimit).toBe(60);
    expect(key.dailyRequestLimit).toBe(1000);
    expect(key.dailyCharLimit).toBe(50000);
    expect(key.allowedModels).toEqual(['moss-tts', 'moss-tts-2']);
    expect(key.notes).toBe('some notes');
    expect(key.lastUsedAt).toBeNull();
    expect(key.createdAt).toBeGreaterThan(0);
    expect(key.updatedAt).toBe(key.createdAt);
  });

  it('applies defaults when optional fields are omitted', () => {
    const { key } = repo.createKey({ name: 'Defaults' });
    expect(key.rpmLimit).toBe(0);
    expect(key.dailyRequestLimit).toBe(0);
    expect(key.dailyCharLimit).toBe(0);
    expect(key.allowedModels).toEqual([]);
    expect(key.notes).toBe('');
    expect(key.enabled).toBe(true);
  });

  it('verifies raw keys and rejects unknown raw keys', () => {
    const { key, rawKey } = repo.createKey({ name: 'Verify Me' });
    const found = repo.verifyRawKey(rawKey);
    expect(found).not.toBeNull();
    expect(found?.id).toBe(key.id);
    expect(repo.verifyRawKey(`${rawKey}x`)).toBeNull();
    expect(repo.verifyRawKey('sk-moss-does-not-exist')).toBeNull();
  });

  it('updates and disables keys', () => {
    const { key } = repo.createKey({ name: 'Before' });
    const updated = repo.updateKey(key.id, {
      name: 'After',
      enabled: false,
      rpmLimit: 12,
      dailyRequestLimit: 34,
      dailyCharLimit: 56,
      allowedModels: ['only-this'],
      notes: 'updated notes',
    });

    expect(updated).not.toBeNull();
    expect(updated?.name).toBe('After');
    expect(updated?.enabled).toBe(false);
    expect(updated?.rpmLimit).toBe(12);
    expect(updated?.dailyRequestLimit).toBe(34);
    expect(updated?.dailyCharLimit).toBe(56);
    expect(updated?.allowedModels).toEqual(['only-this']);
    expect(updated?.notes).toBe('updated notes');
    expect(updated?.updatedAt).toBeGreaterThanOrEqual(key.updatedAt);

    const reEnabled = repo.updateKey(key.id, { enabled: true });
    expect(reEnabled?.enabled).toBe(true);

    expect(repo.updateKey('ck_missing', { name: 'Nope' })).toBeNull();
  });

  it('returns existing record when update has no fields', () => {
    const { key } = repo.createKey({ name: 'No-op' });
    const same = repo.updateKey(key.id, {});
    expect(same).toEqual(key);
  });

  it('lists keys with aggregated total and today usage from request_logs', () => {
    const { key: keyA } = repo.createKey({ name: 'Key A' });
    const { key: keyB } = repo.createKey({ name: 'Key B' });
    const now = Date.now();
    const threeDaysAgo = now - 3 * 86_400_000;

    logs.insertLog(
      makeLogInput({
        clientKeyId: keyA.id,
        clientKeyName: keyA.name,
        inputCharacters: 10,
        totalTokens: 5,
        createdAt: now,
      })
    );
    logs.insertLog(
      makeLogInput({
        clientKeyId: keyA.id,
        clientKeyName: keyA.name,
        inputCharacters: 20,
        totalTokens: 7,
        createdAt: now,
      })
    );
    logs.insertLog(
      makeLogInput({
        clientKeyId: keyA.id,
        clientKeyName: keyA.name,
        inputCharacters: 100,
        totalTokens: 50,
        createdAt: threeDaysAgo,
      })
    );

    const list = repo.listKeys();
    expect(list).toHaveLength(2);
    const a = list.find((k) => k.id === keyA.id);
    const b = list.find((k) => k.id === keyB.id);

    expect(a?.totalRequests).toBe(3);
    expect(a?.totalCharacters).toBe(130);
    expect(a?.totalTokens).toBe(62);
    expect(a?.todayRequests).toBe(2);
    expect(a?.todayCharacters).toBe(30);

    expect(b?.totalRequests).toBe(0);
    expect(b?.totalCharacters).toBe(0);
    expect(b?.totalTokens).toBe(0);
    expect(b?.todayRequests).toBe(0);
    expect(b?.todayCharacters).toBe(0);

    expect(repo.getTodayUsage(keyA.id)).toEqual({ requests: 2, characters: 30 });
    expect(repo.getTodayUsage(keyB.id)).toEqual({ requests: 0, characters: 0 });
  });

  it('touches lastUsedAt', () => {
    const { key } = repo.createKey({ name: 'Touch' });
    repo.touchLastUsed(key.id);
    const updated = repo.getKeyById(key.id);
    expect(updated?.lastUsedAt).toBeGreaterThan(0);
  });

  it('deletes keys', () => {
    const { key, rawKey } = repo.createKey({ name: 'Delete Me' });
    expect(repo.deleteKey(key.id)).toBe(true);
    expect(repo.deleteKey(key.id)).toBe(false);
    expect(repo.getKeyById(key.id)).toBeNull();
    expect(repo.verifyRawKey(rawKey)).toBeNull();
  });
});

describe('UpstreamsRepo', () => {
  let repo: UpstreamsRepo;

  beforeEach(() => {
    freshDb();
    repo = new UpstreamsRepo(db);
  });

  it('creates upstreams with URL normalization and masked api keys', () => {
    const record = repo.createUpstream({
      name: 'Main',
      baseUrl: 'https://api.example.com///',
      apiKey: 'moss-secret-api-key-1234',
      priority: 5,
      timeoutMs: 9000,
      notes: 'primary',
    });

    expect(record.id).toMatch(/^up_[0-9a-f]{8}$/);
    expect(record.name).toBe('Main');
    expect(record.baseUrl).toBe('https://api.example.com');
    expect(record.apiKeyMasked).toBe('moss-s...1234');
    expect(record.enabled).toBe(true);
    expect(record.priority).toBe(5);
    expect(record.weight).toBe(1);
    expect(record.timeoutMs).toBe(9000);
    expect(record.notes).toBe('primary');
    expect(record.lastStatus).toBe('unknown');
    expect(record.totalRequests).toBe(0);
    expect(record.failedRequests).toBe(0);

    const secret = repo.getByIdWithSecret(record.id);
    expect(secret?.apiKey).toBe('moss-secret-api-key-1234');
    expect(secret?.apiKeyMasked).toBe('moss-s...1234');
    expect(repo.getById(record.id)?.apiKeyMasked).toBe('moss-s...1234');
  });

  it('defaults base URL, priority, timeout, and enabled flag', () => {
    const record = repo.createUpstream({
      name: 'Defaults',
      apiKey: 'short',
      enabled: false,
    });
    expect(record.baseUrl).toBe('https://api.moss.cn');
    expect(record.priority).toBe(10);
    expect(record.timeoutMs).toBe(180000);
    expect(record.enabled).toBe(false);
    expect(record.apiKeyMasked).toBe('****');
  });

  it('lists upstreams sorted by priority then created_at', () => {
    const low = repo.createUpstream({ name: 'low', apiKey: 'key-1111111', priority: 20 });
    const high = repo.createUpstream({ name: 'high', apiKey: 'key-2222222', priority: 1 });
    const mid = repo.createUpstream({ name: 'mid', apiKey: 'key-3333333', priority: 10 });

    const listed = repo.listUpstreams();
    expect(listed.map((u) => u.id)).toEqual([high.id, mid.id, low.id]);
  });

  it('rotates equal-priority upstreams round-robin and orders priority tiers', () => {
    const a = repo.createUpstream({ name: 'A', apiKey: 'key-aaaaaaa1', priority: 1 });
    const b = repo.createUpstream({ name: 'B', apiKey: 'key-bbbbbbb2', priority: 1 });
    const c = repo.createUpstream({ name: 'C', apiKey: 'key-ccccccc3', priority: 5 });
    const disabled = repo.createUpstream({
      name: 'Disabled',
      apiKey: 'key-ddddddd4',
      priority: 0,
      enabled: false,
    });

    const first = repo.getOrderedActiveUpstreams();
    expect(first.map((u) => u.id)).toEqual([a.id, b.id, c.id]);
    expect(first.every((u) => u.id !== disabled.id)).toBe(true);

    const second = repo.getOrderedActiveUpstreams();
    expect(second.map((u) => u.id)).toEqual([b.id, a.id, c.id]);

    const third = repo.getOrderedActiveUpstreams();
    expect(third.map((u) => u.id)).toEqual([a.id, b.id, c.id]);
    expect(first[0].apiKey).toBe('key-aaaaaaa1');
  });

  it('records upstream results (success and failure)', () => {
    const record = repo.createUpstream({ name: 'Rec', apiKey: 'key-12345678' });

    repo.recordUpstreamResult(record.id, true);
    let updated = repo.getById(record.id);
    expect(updated?.totalRequests).toBe(1);
    expect(updated?.failedRequests).toBe(0);
    expect(updated?.lastStatus).toBe('healthy');
    expect(updated?.lastError).toBeNull();
    expect(updated?.lastCheckedAt).toBeGreaterThan(0);

    repo.recordUpstreamResult(record.id, false, 'connection refused');
    updated = repo.getById(record.id);
    expect(updated?.totalRequests).toBe(2);
    expect(updated?.failedRequests).toBe(1);
    expect(updated?.lastStatus).toBe('error');
    expect(updated?.lastError).toBe('connection refused');
    expect(updated?.lastCheckedAt).toBeGreaterThan(0);
  });

  it('updates upstream fields while preserving api key on empty input', () => {
    const record = repo.createUpstream({
      name: 'Old Name',
      baseUrl: 'https://old.example.com',
      apiKey: 'original-api-key-9876',
      priority: 10,
    });

    const updated = repo.updateUpstream(record.id, {
      name: 'New Name',
      baseUrl: 'https://new.example.com/path/',
      apiKey: '   ',
      enabled: false,
      priority: 3,
      weight: 4,
      timeoutMs: 1234,
      notes: 'changed',
    });

    expect(updated?.name).toBe('New Name');
    expect(updated?.baseUrl).toBe('https://new.example.com/path');
    expect(updated?.apiKeyMasked).toBe('origin...9876');
    expect(updated?.enabled).toBe(false);
    expect(updated?.priority).toBe(3);
    expect(updated?.weight).toBe(4);
    expect(updated?.timeoutMs).toBe(1234);
    expect(updated?.notes).toBe('changed');
    expect(repo.getByIdWithSecret(record.id)?.apiKey).toBe('original-api-key-9876');

    const replaced = repo.updateUpstream(record.id, {
      apiKey: '  rotated-api-key-5555  ',
    });
    expect(replaced?.apiKeyMasked).toBe('rotate...5555');
    expect(repo.getByIdWithSecret(record.id)?.apiKey).toBe('rotated-api-key-5555');

    expect(repo.updateUpstream('up_missing', { name: 'x' })).toBeNull();
  });

  it('deletes upstreams', () => {
    const record = repo.createUpstream({ name: 'Delete', apiKey: 'key-12345678' });
    expect(repo.deleteUpstream(record.id)).toBe(true);
    expect(repo.deleteUpstream(record.id)).toBe(false);
    expect(repo.getById(record.id)).toBeNull();
  });
});

describe('SettingsRepo', () => {
  it('returns defaults seeded from config', () => {
    freshDb({
      defaultUpstreamBaseUrl: 'https://custom.example.com',
      requireClientKey: false,
      ipAllowlist: '10.0.0.0/8',
      upstreamTimeoutMs: 12345,
      logInputText: false,
      logRetentionDays: 7,
      corsOrigins: 'https://console.example.com',
      adminPassword: '',
      sessionSecret: '',
    });
    const repo = new SettingsRepo(db);
    const settings = repo.getSettings();

    expect(settings.defaultUpstreamBaseUrl).toBe('https://custom.example.com');
    expect(settings.requireClientKey).toBe(false);
    expect(settings.ipAllowlist).toBe('10.0.0.0/8');
    expect(settings.upstreamTimeoutMs).toBe(12345);
    expect(settings.logInputText).toBe(false);
    expect(settings.logRetentionDays).toBe(7);
    expect(settings.adminAuthEnabled).toBe(false);
    expect(settings.corsOrigins).toBe('https://console.example.com');
  });

  it('updates settings and persists them', () => {
    freshDb();
    const repo = new SettingsRepo(db);

    const updated = repo.updateSettings({
      defaultUpstreamBaseUrl: 'https://updated.example.com',
      requireClientKey: false,
      ipAllowlist: '127.0.0.1, 10.0.0.0/8',
      upstreamTimeoutMs: 45000,
      logInputText: false,
      logRetentionDays: 14,
      corsOrigins: '*',
    });

    expect(updated.defaultUpstreamBaseUrl).toBe('https://updated.example.com');
    expect(updated.requireClientKey).toBe(false);
    expect(updated.ipAllowlist).toBe('127.0.0.1, 10.0.0.0/8');
    expect(updated.upstreamTimeoutMs).toBe(45000);
    expect(updated.logInputText).toBe(false);
    expect(updated.logRetentionDays).toBe(14);
    expect(updated.corsOrigins).toBe('*');

    // A new repo instance on the same database sees the persisted values.
    const reloaded = new SettingsRepo(db).getSettings();
    expect(reloaded).toEqual(updated);
  });

  it('sets, verifies, and disables the admin password', () => {
    freshDb();
    const repo = new SettingsRepo(db);

    expect(repo.isAdminAuthEnabled()).toBe(false);
    expect(repo.verifyAdminPassword('anything')).toBe(false);

    repo.setAdminPassword('my-admin-password');
    expect(repo.isAdminAuthEnabled()).toBe(true);
    expect(repo.getSettings().adminAuthEnabled).toBe(true);
    expect(repo.verifyAdminPassword('my-admin-password')).toBe(true);
    expect(repo.verifyAdminPassword('wrong-password')).toBe(false);

    const storedHash = repo.getRaw('admin_password_hash');
    expect(storedHash).toMatch(/^scrypt:/);

    repo.setAdminPassword('');
    expect(repo.isAdminAuthEnabled()).toBe(false);
    expect(repo.getSettings().adminAuthEnabled).toBe(false);
    expect(repo.verifyAdminPassword('my-admin-password')).toBe(false);
  });

  it('seeds the configured admin password', () => {
    freshDb({ adminPassword: 'from-env' });
    const repo = new SettingsRepo(db);
    expect(repo.isAdminAuthEnabled()).toBe(true);
    expect(repo.verifyAdminPassword('from-env')).toBe(true);
  });

  it('persists the session secret and uses a configured secret', () => {
    freshDb();
    const repo = new SettingsRepo(db);
    const first = repo.getSessionSecret();
    expect(first).toMatch(/^[0-9a-f]{64}$/);
    const second = repo.getSessionSecret();
    expect(second).toBe(first);
    expect(repo.getRaw('session_secret')).toBe(first);
    expect(new SettingsRepo(db).getSessionSecret()).toBe(first);

    db.close();
    freshDb({ sessionSecret: 'configured-session-secret' });
    const configuredRepo = new SettingsRepo(db);
    expect(configuredRepo.getSessionSecret()).toBe('configured-session-secret');
  });
});

describe('LogsRepo', () => {
  let repo: LogsRepo;

  beforeEach(() => {
    freshDb();
    repo = new LogsRepo(db);
  });

  it('inserts logs and reads them back by id', () => {
    const input = makeLogInput({
      id: 'req_custom_id',
      createdAt: 1_700_000_000_000,
      taskId: 'task-1',
      inputPreview: 'hello world',
      requestMeta: { foo: 'bar', nested: { n: 1 } },
      ttfbMs: 42,
    });
    const inserted = repo.insertLog(input);
    expect(inserted.id).toBe('req_custom_id');
    expect(inserted.createdAt).toBe(1_700_000_000_000);

    const fetched = repo.getLogById('req_custom_id');
    expect(fetched).not.toBeNull();
    expect(fetched?.taskId).toBe('task-1');
    expect(fetched?.inputPreview).toBe('hello world');
    expect(fetched?.requestMeta).toEqual({ foo: 'bar', nested: { n: 1 } });
    expect(fetched?.ttfbMs).toBe(42);
    expect(fetched?.success).toBe(true);
    expect(fetched?.clientIp).toBe('127.0.0.1');

    expect(repo.getLogById('missing')).toBeNull();
  });

  it('generates ids and timestamps when omitted', () => {
    const before = Date.now();
    const inserted = repo.insertLog(makeLogInput());
    const after = Date.now();
    expect(inserted.id).toMatch(/^req_[0-9a-f]{16}$/);
    expect(inserted.createdAt).toBeGreaterThanOrEqual(before);
    expect(inserted.createdAt).toBeLessThanOrEqual(after);
  });

  it('backfills tokens by task id without wiping inputCharacters', () => {
    repo.insertLog(
      makeLogInput({
        id: 'log_task_1',
        taskId: 'task_abc',
        inputCharacters: 42,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        success: true,
      })
    );

    const first = repo.updateLogByTaskId('task_abc', {
      usage: { prompt_tokens: 10, completion_tokens: 5 },
      status: 'SUCCESS',
    });
    expect(first).toBe(true);

    let log = repo.getLogById('log_task_1');
    expect(log?.inputCharacters).toBe(42);
    expect(log?.promptTokens).toBe(10);
    expect(log?.completionTokens).toBe(5);
    expect(log?.totalTokens).toBe(15);
    expect(log?.success).toBe(true);

    // A zero input_characters from upstream should not clear the existing count.
    repo.updateLogByTaskId('task_abc', {
      usage: { input_characters: 0 },
    });
    log = repo.getLogById('log_task_1');
    expect(log?.inputCharacters).toBe(42);

    // Explicit usage values update the record.
    repo.updateLogByTaskId('task_abc', {
      usage: { input_characters: 99, total_tokens: 120 },
    });
    log = repo.getLogById('log_task_1');
    expect(log?.inputCharacters).toBe(99);
    expect(log?.promptTokens).toBe(10);
    expect(log?.completionTokens).toBe(5);
    expect(log?.totalTokens).toBe(120);

    // Failed status marks the log unsuccessful and stores error details.
    repo.updateLogByTaskId('task_abc', {
      status: 'FAILED',
      errorCode: 'TTS_FAILED',
      errorMessage: 'synthesis failed',
    });
    log = repo.getLogById('log_task_1');
    expect(log?.success).toBe(false);
    expect(log?.errorCode).toBe('TTS_FAILED');
    expect(log?.errorMessage).toBe('synthesis failed');

    expect(repo.updateLogByTaskId('missing-task', { status: 'SUCCESS' })).toBe(false);
  });

  it('queries logs with filters, search, and pagination', () => {
    const base = 1_800_000_000_000;
    repo.insertLog(
      makeLogInput({
        id: 'l1',
        createdAt: base + 1000,
        source: 'proxy',
        statusCode: 200,
        success: true,
        model: 'moss-tts',
        endpoint: '/v1/audio/speech',
        clientKeyId: 'ck_1',
        clientKeyName: 'Key One',
        inputPreview: 'needle in preview',
        latencyMs: 100,
      })
    );
    repo.insertLog(
      makeLogInput({
        id: 'l2',
        createdAt: base + 2000,
        source: 'playground',
        statusCode: 500,
        success: false,
        model: 'moss-tts-2',
        endpoint: '/v1/audio/speech',
        clientKeyId: 'ck_2',
        clientKeyName: 'Key Two',
        errorMessage: 'upstream failure needle',
        latencyMs: 200,
      })
    );
    repo.insertLog(
      makeLogInput({
        id: 'l3',
        createdAt: base + 3000,
        source: 'proxy',
        statusCode: 200,
        success: true,
        model: 'moss-tts',
        endpoint: '/v1/audio/transcriptions',
        clientKeyId: 'ck_1',
        clientKeyName: 'Key One',
        taskId: 'task-needle-3',
        latencyMs: 300,
      })
    );
    repo.insertLog(
      makeLogInput({
        id: 'l4',
        createdAt: base + 4000,
        source: 'proxy',
        statusCode: 400,
        success: false,
        model: 'other-model',
        endpoint: '/v1/voices',
        clientKeyId: 'ck_2',
        clientKeyName: 'Key Two',
        latencyMs: 400,
      })
    );
    repo.insertLog(
      makeLogInput({
        id: 'l5',
        createdAt: base + 5000,
        source: 'proxy',
        statusCode: 200,
        success: true,
        model: 'moss-tts',
        endpoint: '/v1/audio/speech',
        clientKeyId: 'ck_1',
        clientKeyName: 'Key One',
        latencyMs: 500,
      })
    );

    const all = repo.queryLogs({});
    expect(all.total).toBe(5);
    expect(all.totalPages).toBe(1);
    expect(all.items.map((i) => i.id)).toEqual(['l5', 'l4', 'l3', 'l2', 'l1']);

    const search = repo.queryLogs({ search: 'needle' });
    expect(search.items.map((i) => i.id)).toEqual(['l3', 'l2', 'l1']);

    const successOnly = repo.queryLogs({ status: 'success' });
    expect(successOnly.items.map((i) => i.id)).toEqual(['l5', 'l3', 'l1']);

    const errorsOnly = repo.queryLogs({ status: 'error' });
    expect(errorsOnly.items.map((i) => i.id)).toEqual(['l4', 'l2']);

    const playground = repo.queryLogs({ source: 'playground' });
    expect(playground.items.map((i) => i.id)).toEqual(['l2']);

    const proxy = repo.queryLogs({ source: 'proxy' });
    expect(proxy.total).toBe(4);

    const byModel = repo.queryLogs({ model: 'moss-tts' });
    expect(byModel.items.map((i) => i.id)).toEqual(['l5', 'l3', 'l1']);

    const byKey = repo.queryLogs({ clientKeyId: 'ck_2' });
    expect(byKey.items.map((i) => i.id)).toEqual(['l4', 'l2']);

    const byEndpoint = repo.queryLogs({ endpoint: '/v1/audio/speech' });
    expect(byEndpoint.items.map((i) => i.id)).toEqual(['l5', 'l2', 'l1']);

    const fromTo = repo.queryLogs({ from: base + 2000, to: base + 4000 });
    expect(fromTo.items.map((i) => i.id)).toEqual(['l4', 'l3', 'l2']);

    const page1 = repo.queryLogs({ page: 1, pageSize: 2 });
    expect(page1.items.map((i) => i.id)).toEqual(['l5', 'l4']);
    expect(page1.total).toBe(5);
    expect(page1.totalPages).toBe(3);
    expect(page1.page).toBe(1);
    expect(page1.pageSize).toBe(2);

    const page3 = repo.queryLogs({ page: 3, pageSize: 2 });
    expect(page3.items.map((i) => i.id)).toEqual(['l1']);

    const combined = repo.queryLogs({
      status: 'success',
      model: 'moss-tts',
      endpoint: '/v1/audio/speech',
      clientKeyId: 'ck_1',
    });
    expect(combined.items.map((i) => i.id)).toEqual(['l5', 'l1']);
  });

  it('escapes LIKE wildcards in search queries', () => {
    repo.insertLog(makeLogInput({ id: 'pct', inputPreview: '100% done' }));
    repo.insertLog(makeLogInput({ id: 'underscore', inputPreview: 'a_b' }));
    repo.insertLog(makeLogInput({ id: 'plain', inputPreview: 'abc' }));

    const pctResult = repo.queryLogs({ search: '%' });
    expect(pctResult.items.map((i) => i.id)).toEqual(['pct']);

    const underscoreResult = repo.queryLogs({ search: '_' });
    expect(underscoreResult.items.map((i) => i.id)).toEqual(['underscore']);
  });

  it('exports filtered logs with a limit', () => {
    const base = 1_800_000_000_000;
    for (let i = 0; i < 5; i += 1) {
      repo.insertLog(
        makeLogInput({
          id: `e${i}`,
          createdAt: base + i * 1000,
          success: i % 2 === 0,
          statusCode: i % 2 === 0 ? 200 : 500,
          model: i < 3 ? 'moss-tts' : 'moss-tts-2',
        })
      );
    }

    const filtered = repo.exportLogs({ model: 'moss-tts' });
    expect(filtered.map((i) => i.id)).toEqual(['e2', 'e1', 'e0']);

    const limited = repo.exportLogs({}, 2);
    expect(limited.map((i) => i.id)).toEqual(['e4', 'e3']);

    expect(repo.exportLogs({}, 0)).toEqual([]);
    expect(repo.exportLogs({ status: 'error' }).map((i) => i.id)).toEqual(['e3', 'e1']);
  });

  it('serializes CSV with escaping and header', () => {
    const row = repo.insertLog(
      makeLogInput({
        id: 'csv1',
        createdAt: 1_800_000_000_000,
        inputPreview: 'hello, "world"\nsecond line',
        requestMeta: { a: 1 },
        success: false,
        statusCode: 500,
        errorMessage: 'has, comma',
        model: null,
      })
    );

    const csv = repo.toCsv([row]);
    const lines = csv.split('\r\n');
    expect(lines[0].startsWith('id,createdAt,source,')).toBe(true);
    expect(lines).toHaveLength(2);

    const dataLine = lines[1];
    expect(dataLine.startsWith('csv1,1800000000000,proxy,')).toBe(true);
    // Comma, surrounding quotes and embedded newline are quoted, quotes doubled.
    expect(csv).toContain('"hello, ""world""\nsecond line"');
    // requestMeta object is stringified.
    expect(csv).toContain('"{""a"":1}"');
    expect(csv).toContain('"has, comma"');
    // null queryString/model/voiceId serialize as empty fields around mode.
    expect(dataLine).toContain('/v1/audio/speech,,,,sync_audio');
  });

  it('cleans up old logs and can purge all logs', () => {
    const now = Date.now();
    const oldTs = now - 40 * 86_400_000;
    const recentTs = now - 2 * 86_400_000;

    repo.insertLog(makeLogInput({ id: 'old1', createdAt: oldTs }));
    repo.insertLog(makeLogInput({ id: 'old2', createdAt: oldTs }));
    repo.insertLog(makeLogInput({ id: 'recent', createdAt: recentTs }));

    expect(repo.getTotalCount()).toBe(3);
    const removed = repo.cleanupOldLogs(30);
    expect(removed).toBe(2);
    expect(repo.getTotalCount()).toBe(1);
    expect(repo.getLogById('recent')).not.toBeNull();

    expect(repo.cleanupOldLogs(0)).toBe(1);
    expect(repo.getTotalCount()).toBe(0);
  });
});

describe('AnalyticsRepo', () => {
  let logs: LogsRepo;
  let upstreams: UpstreamsRepo;
  let keys: KeysRepo;
  let analytics: AnalyticsRepo;

  beforeEach(() => {
    freshDb();
    logs = new LogsRepo(db);
    upstreams = new UpstreamsRepo(db);
    keys = new KeysRepo(db);
    analytics = new AnalyticsRepo(db);
  });

  it('computes overview metrics', () => {
    const now = Date.now();
    const rows = [
      { latencyMs: 100, ttfbMs: 50, success: true, totalTokens: 10, inputCharacters: 5, responseBytes: 100, statusCode: 200 },
      { latencyMs: 200, ttfbMs: 150, success: true, totalTokens: 20, inputCharacters: 6, responseBytes: 200, statusCode: 200 },
      { latencyMs: 300, ttfbMs: null, success: true, totalTokens: 30, inputCharacters: 7, responseBytes: 300, statusCode: 200 },
      { latencyMs: 400, ttfbMs: null, success: false, totalTokens: 40, inputCharacters: 8, responseBytes: 400, statusCode: 500 },
    ];
    rows.forEach((row, index) => {
      logs.insertLog(
        makeLogInput({
          id: `ov${index}`,
          createdAt: now - index * 1000,
          ...row,
        })
      );
    });

    // One healthy (unknown/enabled), one errored, one disabled.
    const healthy = upstreams.createUpstream({ name: 'healthy', apiKey: 'key-1111111' });
    const errored = upstreams.createUpstream({ name: 'errored', apiKey: 'key-2222222' });
    upstreams.createUpstream({ name: 'disabled', apiKey: 'key-3333333', enabled: false });
    upstreams.recordUpstreamResult(healthy.id, true);
    upstreams.recordUpstreamResult(errored.id, false, 'down');

    const activeKey = keys.createKey({ name: 'active' }).key;
    const disabledKey = keys.createKey({ name: 'disabled' }).key;
    keys.updateKey(disabledKey.id, { enabled: false });

    const overview = analytics.getOverview('24h');
    expect(overview.range).toBe('24h');
    expect(overview.totalRequests).toBe(4);
    expect(overview.successRequests).toBe(3);
    expect(overview.errorRequests).toBe(1);
    expect(overview.successRate).toBeCloseTo(0.75);
    expect(overview.avgLatencyMs).toBeCloseTo(250);
    // p95 index = ceil(4 * 0.95) - 1 = 3 -> latency 400
    expect(overview.p95LatencyMs).toBe(400);
    // Only two rows have non-null TTFB (50 + 150) / 2 = 100
    expect(overview.avgTtfbMs).toBeCloseTo(100);
    expect(overview.totalInputCharacters).toBe(26);
    expect(overview.totalTokens).toBe(100);
    expect(overview.totalResponseBytes).toBe(1000);
    expect(overview.requestsLastHour).toBe(4);
    expect(overview.totalClientKeys).toBe(2);
    expect(overview.activeClientKeys).toBe(1);
    expect(overview.totalUpstreams).toBe(3);
    expect(overview.healthyUpstreams).toBe(1);
    expect(activeKey.id).toBeTruthy();

    // Exclude logs older than the 24h window.
    logs.insertLog(
      makeLogInput({
        id: 'ancient',
        createdAt: now - 3 * 86_400_000,
        success: false,
        latencyMs: 9999,
        totalTokens: 999,
      })
    );
    const overview24h = analytics.getOverview('24h');
    expect(overview24h.totalRequests).toBe(4);
    expect(overview24h.totalTokens).toBe(100);
    const overviewAll = analytics.getOverview('all');
    expect(overviewAll.totalRequests).toBe(5);
    expect(overviewAll.totalTokens).toBe(1099);
    expect(overviewAll.successRate).toBeCloseTo(3 / 5);
  });

  it('returns empty overview metrics when there are no logs', () => {
    const overview = analytics.getOverview('7d');
    expect(overview.totalRequests).toBe(0);
    expect(overview.successRate).toBe(0);
    expect(overview.avgLatencyMs).toBe(0);
    expect(overview.p95LatencyMs).toBe(0);
    expect(overview.avgTtfbMs).toBe(0);
    expect(overview.totalTokens).toBe(0);
    expect(overview.healthyUpstreams).toBe(0);
  });

  it('builds 24h time series with 24 hourly buckets', () => {
    const now = Date.now();
    logs.insertLog(
      makeLogInput({
        id: 'ts1',
        createdAt: now,
        success: true,
        inputCharacters: 10,
        totalTokens: 5,
        latencyMs: 100,
      })
    );
    logs.insertLog(
      makeLogInput({
        id: 'ts2',
        createdAt: now,
        success: false,
        inputCharacters: 20,
        totalTokens: 7,
        latencyMs: 300,
      })
    );

    const series = analytics.getTimeSeries('24h');
    expect(series).toHaveLength(24);
    for (const point of series) {
      expect(point.bucket).toMatch(/^\d{2}:00$/);
      expect(point.timestamp).toBeGreaterThan(0);
    }
    // Timestamps are contiguous hourly starts.
    for (let i = 1; i < series.length; i += 1) {
      expect(series[i].timestamp - series[i - 1].timestamp).toBe(3_600_000);
    }

    const totalRequests = series.reduce((acc, p) => acc + p.requests, 0);
    const totalSuccess = series.reduce((acc, p) => acc + p.successRequests, 0);
    const totalErrors = series.reduce((acc, p) => acc + p.errorRequests, 0);
    const totalChars = series.reduce((acc, p) => acc + p.inputCharacters, 0);
    const totalTokens = series.reduce((acc, p) => acc + p.totalTokens, 0);

    expect(totalRequests).toBe(2);
    expect(totalSuccess).toBe(1);
    expect(totalErrors).toBe(1);
    expect(totalChars).toBe(30);
    expect(totalTokens).toBe(12);

    const last = series[series.length - 1];
    expect(last.requests).toBe(2);
    expect(last.avgLatencyMs).toBeCloseTo(200);
  });

  it('builds 7d time series with 7 daily buckets', () => {
    const now = Date.now();
    logs.insertLog(
      makeLogInput({
        id: 'day1',
        createdAt: now - 2 * 86_400_000,
        success: true,
        inputCharacters: 11,
        totalTokens: 8,
        latencyMs: 250,
      })
    );
    logs.insertLog(
      makeLogInput({
        id: 'day2',
        createdAt: now,
        success: true,
        inputCharacters: 22,
        totalTokens: 9,
        latencyMs: 150,
      })
    );

    const series = analytics.getTimeSeries('7d');
    expect(series).toHaveLength(7);
    for (const point of series) {
      expect(point.bucket).toMatch(/^\d{2}-\d{2}$/);
    }
    for (let i = 1; i < series.length; i += 1) {
      const prev = new Date(series[i - 1].timestamp);
      const curr = new Date(series[i].timestamp);
      const nextDay = new Date(
        prev.getFullYear(),
        prev.getMonth(),
        prev.getDate() + 1
      );
      expect(curr.getTime()).toBe(nextDay.getTime());
    }

    const totalRequests = series.reduce((acc, p) => acc + p.requests, 0);
    const totalChars = series.reduce((acc, p) => acc + p.inputCharacters, 0);
    const totalTokens = series.reduce((acc, p) => acc + p.totalTokens, 0);
    expect(totalRequests).toBe(2);
    expect(totalChars).toBe(33);
    expect(totalTokens).toBe(17);
    expect(series[series.length - 1].requests).toBe(1);
    const twoDaysAgo = new Date(now - 2 * 86_400_000);
    const expectedLabel = `${String(twoDaysAgo.getMonth() + 1).padStart(2, '0')}-${String(
      twoDaysAgo.getDate()
    ).padStart(2, '0')}`;
    expect(series.find((p) => p.bucket === expectedLabel)?.requests).toBe(1);
  });

  it('returns empty time series for all range with no logs', () => {
    expect(analytics.getTimeSeries('all')).toEqual([]);
  });

  it('computes breakdowns by model, endpoint, client key, status, and mode', () => {
    const now = Date.now();
    logs.insertLog(
      makeLogInput({
        id: 'b1',
        createdAt: now - 4000,
        source: 'proxy',
        model: 'moss-tts',
        endpoint: '/v1/audio/speech',
        clientKeyId: 'ck_1',
        clientKeyName: 'Key One',
        mode: 'sync_audio',
        statusCode: 200,
        success: true,
        latencyMs: 100,
        inputCharacters: 10,
        totalTokens: 5,
      })
    );
    logs.insertLog(
      makeLogInput({
        id: 'b2',
        createdAt: now - 3000,
        source: 'proxy',
        model: 'moss-tts',
        endpoint: '/v1/audio/speech',
        clientKeyId: 'ck_1',
        clientKeyName: 'Key One',
        mode: 'sync_audio',
        statusCode: 200,
        success: true,
        latencyMs: 300,
        inputCharacters: 20,
        totalTokens: 15,
      })
    );
    logs.insertLog(
      makeLogInput({
        id: 'b3',
        createdAt: now - 2000,
        source: 'proxy',
        model: 'moss-tts-2',
        endpoint: '/v1/audio/transcriptions',
        clientKeyId: 'ck_2',
        clientKeyName: 'Key Two',
        mode: 'async',
        statusCode: 500,
        success: false,
        latencyMs: 500,
        inputCharacters: 30,
        totalTokens: 25,
      })
    );
    logs.insertLog(
      makeLogInput({
        id: 'b4',
        createdAt: now - 1000,
        source: 'playground',
        model: 'moss-tts',
        endpoint: '/v1/audio/speech',
        clientKeyId: null,
        clientKeyName: null,
        mode: 'stream_sse',
        statusCode: 200,
        success: true,
        latencyMs: 200,
        inputCharacters: 40,
        totalTokens: 35,
      })
    );
    logs.insertLog(
      makeLogInput({
        id: 'b5',
        createdAt: now,
        source: 'proxy',
        model: null,
        endpoint: '/v1/audio/speech',
        clientKeyId: null,
        clientKeyName: null,
        mode: 'other',
        statusCode: 404,
        success: false,
        latencyMs: 400,
        inputCharacters: 50,
        totalTokens: 45,
      })
    );

    const breakdown = analytics.getBreakdown('all');

    // byModel: moss-tts (3), moss-tts-2 (1), unknown (1)
    expect(breakdown.byModel.map((m) => m.key)).toEqual([
      'moss-tts',
      'moss-tts-2',
      'unknown',
    ]);
    const tts = breakdown.byModel[0];
    expect(tts.label).toBe('moss-tts');
    expect(tts.requests).toBe(3);
    expect(tts.successRequests).toBe(3);
    expect(tts.errorRequests).toBe(0);
    expect(tts.inputCharacters).toBe(70);
    expect(tts.totalTokens).toBe(55);
    expect(tts.avgLatencyMs).toBeCloseTo(200, 5);

    const unknownModel = breakdown.byModel[2];
    expect(unknownModel.label).toBe('Unknown');
    expect(unknownModel.requests).toBe(1);
    expect(unknownModel.errorRequests).toBe(1);

    // byEndpoint
    expect(breakdown.byEndpoint.map((e) => e.key)).toEqual([
      '/v1/audio/speech',
      '/v1/audio/transcriptions',
    ]);
    const speech = breakdown.byEndpoint[0];
    expect(speech.requests).toBe(4);
    expect(speech.successRequests).toBe(3);
    expect(speech.errorRequests).toBe(1);
    expect(speech.avgLatencyMs).toBeCloseTo(250, 5);

    // byClientKey: playground, key ck_1 (2), ck_2 (1), anonymous (1)
    const byKey = new Map(breakdown.byClientKey.map((k) => [k.key, k]));
    expect(byKey.get('ck_1')?.label).toBe('Key One');
    expect(byKey.get('ck_1')?.requests).toBe(2);
    expect(byKey.get('ck_2')?.label).toBe('Key Two');
    expect(byKey.get('ck_2')?.requests).toBe(1);
    expect(byKey.get('ck_2')?.errorRequests).toBe(1);
    expect(byKey.get('playground')?.label).toBe('Web Playground');
    expect(byKey.get('playground')?.requests).toBe(1);
    expect(byKey.get('anonymous')?.label).toBe('Anonymous Intranet');
    expect(byKey.get('anonymous')?.requests).toBe(1);
    expect(byKey.size).toBe(4);

    // byStatus sorted by status code
    expect(breakdown.byStatus).toEqual([
      { statusCode: 200, count: 3 },
      { statusCode: 404, count: 1 },
      { statusCode: 500, count: 1 },
    ]);

    // byMode
    const byMode = new Map(breakdown.byMode.map((m) => [m.key, m]));
    expect(byMode.get('sync_audio')?.requests).toBe(2);
    expect(byMode.get('async')?.requests).toBe(1);
    expect(byMode.get('stream_sse')?.requests).toBe(1);
    expect(byMode.get('other')?.requests).toBe(1);

    // Time-windowed breakdown only counts recent logs.
    const old = now - 3 * 86_400_000;
    logs.insertLog(
      makeLogInput({
        id: 'b_old',
        createdAt: old,
        model: 'old-model',
        endpoint: '/v1/old',
        mode: 'query',
        statusCode: 200,
        success: true,
      })
    );
    const b24h = analytics.getBreakdown('24h');
    expect(b24h.byModel.some((m) => m.key === 'old-model')).toBe(false);
    expect(b24h.byModel.find((m) => m.key === 'moss-tts')?.requests).toBe(3);
  });
});

describe('Auth utilities', () => {
  describe('isIpAllowed', () => {
    it('allows everything for empty allowlist and wildcard', () => {
      expect(isIpAllowed('192.168.1.10', '')).toBe(true);
      expect(isIpAllowed('192.168.1.10', '   ')).toBe(true);
      expect(isIpAllowed('192.168.1.10', '*')).toBe(true);
      expect(isIpAllowed('192.168.1.10', '10.0.0.1, *')).toBe(true);
    });

    it('matches exact IPs', () => {
      expect(isIpAllowed('10.0.0.5', '10.0.0.5')).toBe(true);
      expect(isIpAllowed('10.0.0.6', '10.0.0.5')).toBe(false);
      expect(isIpAllowed('10.0.0.6', '10.0.0.5, 10.0.0.6')).toBe(true);
      expect(isIpAllowed('10.0.0.7', '10.0.0.5 10.0.0.6')).toBe(false);
      expect(isIpAllowed('10.0.0.5', '10.0.0.5 10.0.0.6')).toBe(true);
    });

    it('matches IPv4 CIDR ranges /8, /16, and /24', () => {
      expect(isIpAllowed('10.255.1.2', '10.0.0.0/8')).toBe(true);
      expect(isIpAllowed('10.0.0.1', '10.0.0.0/8')).toBe(true);
      expect(isIpAllowed('11.0.0.1', '10.0.0.0/8')).toBe(false);

      expect(isIpAllowed('172.16.55.1', '172.16.0.0/16')).toBe(true);
      expect(isIpAllowed('172.17.0.1', '172.16.0.0/16')).toBe(false);

      expect(isIpAllowed('192.168.1.200', '192.168.1.0/24')).toBe(true);
      expect(isIpAllowed('192.168.2.1', '192.168.1.0/24')).toBe(false);

      expect(isIpAllowed('192.168.1.5', '10.0.0.0/8, 192.168.1.0/24')).toBe(true);
      expect(isIpAllowed('192.168.1.5', '10.0.0.0/8, 192.168.2.0/24')).toBe(false);
      // Invalid prefixes don't match.
      expect(isIpAllowed('10.0.0.1', '10.0.0.0/99')).toBe(false);
    });

    it('normalizes IPv6 loopback ::1 and IPv4-mapped addresses', () => {
      expect(isIpAllowed('::1', '::1')).toBe(true);
      expect(isIpAllowed('127.0.0.1', '::1')).toBe(true);
      expect(isIpAllowed('::1', '127.0.0.1')).toBe(true);
      expect(isIpAllowed('127.0.0.2', '::1')).toBe(false);
      expect(isIpAllowed('127.0.0.1', '::1/64')).toBe(false);

      expect(isIpAllowed('::ffff:10.0.0.5', '10.0.0.0/8')).toBe(true);
      expect(isIpAllowed('::ffff:127.0.0.1', '127.0.0.1')).toBe(true);
      expect(isIpAllowed('10.0.0.5', '10.0.0.5')).toBe(true);
      expect(isIpAllowed('not-an-ip', '10.0.0.0/8')).toBe(false);
    });
  });

  describe('RpmLimiter', () => {
    it('allows requests up to the limit and rejects the rest', () => {
      const limiter = new RpmLimiter();
      expect(limiter.checkAndRecord('key-1', 2)).toEqual({
        allowed: true,
        current: 1,
        retryAfterSec: 0,
      });
      expect(limiter.checkAndRecord('key-1', 2)).toEqual({
        allowed: true,
        current: 2,
        retryAfterSec: 0,
      });

      const denied = limiter.checkAndRecord('key-1', 2);
      expect(denied.allowed).toBe(false);
      expect(denied.current).toBe(2);
      expect(denied.retryAfterSec).toBeGreaterThanOrEqual(1);
      expect(denied.retryAfterSec).toBeLessThanOrEqual(60);
    });

    it('treats non-positive limits as unlimited', () => {
      const limiter = new RpmLimiter();
      for (let i = 0; i < 5; i += 1) {
        expect(limiter.checkAndRecord('key-1', 0)).toEqual({
          allowed: true,
          current: 0,
          retryAfterSec: 0,
        });
      }
      expect(limiter.checkAndRecord('key-1', -5).allowed).toBe(true);
    });

    it('tracks keys independently', () => {
      const limiter = new RpmLimiter();
      expect(limiter.checkAndRecord('key-a', 1).allowed).toBe(true);
      expect(limiter.checkAndRecord('key-a', 1).allowed).toBe(false);
      expect(limiter.checkAndRecord('key-b', 1).allowed).toBe(true);
    });

    it('uses a sliding 60s window that expires old requests', () => {
      vi.useFakeTimers();
      const base = new Date('2025-01-01T00:00:00.000Z').getTime();
      vi.setSystemTime(base);

      const limiter = new RpmLimiter();
      expect(limiter.checkAndRecord('key-1', 2).allowed).toBe(true);
      expect(limiter.checkAndRecord('key-1', 2).allowed).toBe(true);
      expect(limiter.checkAndRecord('key-1', 2).allowed).toBe(false);

      // Still within the window: denied.
      vi.setSystemTime(base + 30_000);
      expect(limiter.checkAndRecord('key-1', 2).allowed).toBe(false);

      // After 60s the original requests have aged out: allowed again.
      vi.setSystemTime(base + 60_001);
      const afterWindow = limiter.checkAndRecord('key-1', 2);
      expect(afterWindow.allowed).toBe(true);
      expect(afterWindow.current).toBe(1);
    });
  });

  describe('admin session tokens', () => {
    const secret = 'test-session-secret';

    it('creates and verifies valid tokens', () => {
      const token = createAdminSessionToken(secret);
      expect(token.split('.')).toHaveLength(2);
      expect(verifyAdminSessionToken(token, secret)).toBe(true);
      expect(verifyAdminSessionToken(createAdminSessionToken(secret, 60_000), secret)).toBe(
        true
      );
    });

    it('rejects wrong secrets, expired tokens, and malformed input', () => {
      const token = createAdminSessionToken(secret, 60_000);
      expect(verifyAdminSessionToken(token, 'other-secret')).toBe(false);
      expect(verifyAdminSessionToken(token, '')).toBe(false);
      expect(verifyAdminSessionToken(undefined, secret)).toBe(false);
      expect(verifyAdminSessionToken('', secret)).toBe(false);
      expect(verifyAdminSessionToken('not-a-token', secret)).toBe(false);
      expect(verifyAdminSessionToken('a.b.c', secret)).toBe(false);
      expect(verifyAdminSessionToken('.', secret)).toBe(false);

      const expired = createAdminSessionToken(secret, -1000);
      expect(verifyAdminSessionToken(expired, secret)).toBe(false);
    });

    it('rejects tampered payloads and signatures', () => {
      const token = createAdminSessionToken(secret, 60_000);
      const [payloadPart, signaturePart] = token.split('.');

      // Tamper with signature.
      const flippedSig =
        (signaturePart[0] === 'a' ? 'b' : 'a') + signaturePart.slice(1);
      expect(verifyAdminSessionToken(`${payloadPart}.${flippedSig}`, secret)).toBe(
        false
      );
      expect(
        verifyAdminSessionToken(`${payloadPart}.${signaturePart.slice(0, -1)}`, secret)
      ).toBe(false);

      // Tamper with payload while keeping the original signature.
      const decoded = JSON.parse(
        Buffer.from(payloadPart, 'base64url').toString('utf8')
      ) as { iat: number; exp: number };
      const extendedPayload = Buffer.from(
        JSON.stringify({ ...decoded, exp: decoded.exp + 999_999 }),
        'utf8'
      ).toString('base64url');
      expect(extendedPayload).not.toBe(payloadPart);
      expect(
        verifyAdminSessionToken(`${extendedPayload}.${signaturePart}`, secret)
      ).toBe(false);
    });
  });
});
