import { describe, it, expect, beforeEach, afterEach, vi, type Mock } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { initDatabase } from '../server/db/database.js';
import { createApp, type AppContext } from '../server/app.js';
import type { ServerConfig } from '../server/config.js';

function makeConfig(overrides: Partial<ServerConfig> = {}): ServerConfig {
  return {
    host: '127.0.0.1',
    port: 8787,
    databasePath: ':memory:',
    defaultUpstreamBaseUrl: 'https://api.moss.cn',
    initialMossApiKey: '',
    adminPassword: '',
    sessionSecret: 'test-session-secret',
    requireClientKey: true,
    ipAllowlist: '',
    upstreamTimeoutMs: 5000,
    logInputText: true,
    logRetentionDays: 30,
    corsOrigins: '*',
    version: '1.0.0',
    ...overrides,
  };
}

function jsonResponse(
  payload: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json', ...extraHeaders },
  });
}

function requestUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function getHeader(init: RequestInit | undefined, name: string): string | null {
  return new Headers(init?.headers).get(name);
}

function bodyText(init: RequestInit | undefined): string {
  const body = init?.body;
  if (typeof body === 'string') return body;
  if (body instanceof Uint8Array) return new TextDecoder().decode(body);
  if (body instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(body));
  return '';
}

function byteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

let db: DatabaseSync;
let config: ServerConfig;
let ctx: AppContext;
let mockFetch: Mock<typeof fetch>;

beforeEach(() => {
  mockFetch = vi.fn<typeof fetch>();
  config = makeConfig();
  db = initDatabase(config);
  ctx = createApp(db, config, { fetchImpl: mockFetch, enableRetentionJob: false });
});

afterEach(() => {
  ctx.stopBackgroundJobs();
  db.close();
});

async function api(path: string, init?: RequestInit): Promise<Response> {
  return await ctx.app.request(`http://localhost${path}`, init);
}

function jsonRequest(
  method: string,
  body: unknown,
  headers: Record<string, string> = {}
): RequestInit {
  return {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  };
}

async function waitForLog(id: string, timeoutMs = 1000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const log = ctx.logsRepo.getLogById(id);
    if (log) return log;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return ctx.logsRepo.getLogById(id);
}

function createUpstream(overrides: Parameters<AppContext['upstreamsRepo']['createUpstream']>[0]) {
  return ctx.upstreamsRepo.createUpstream(overrides);
}

function createKey(overrides: Partial<Parameters<AppContext['keysRepo']['createKey']>[0]> = {}) {
  return ctx.keysRepo.createKey({ name: 'Test Client Key', ...overrides });
}

describe('GET /health', () => {
  it('returns service status and upstream health counts', async () => {
    createUpstream({ name: 'Active Upstream', apiKey: 'active-key', enabled: true });
    createUpstream({ name: 'Disabled Upstream', apiKey: 'disabled-key', enabled: false });

    const res = await api('/health');
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.status).toBe('ok');
    expect(body.service).toBe('moss-tts-proxy');
    expect(body.version).toBe(config.version);
    expect(typeof body.uptimeSec).toBe('number');
    expect(body.uptimeSec).toBeGreaterThanOrEqual(0);
    expect(body.upstreams).toEqual({ total: 2, active: 1, healthy: 1 });
  });
});

describe('Intranet Proxy auth', () => {
  it('returns 401 missing_api_key when requireClientKey=true and no key is provided', async () => {
    const res = await api('/v1/models');
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.code).toBe('missing_api_key');
    expect(body.error.type).toBe('authentication_error');
  });

  it('returns 401 invalid_api_key for an invalid key', async () => {
    const res = await api('/v1/models', {
      headers: { Authorization: 'Bearer sk-moss-not-a-real-key' },
    });
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.code).toBe('invalid_api_key');
  });

  it('returns 403 key_disabled for a disabled key', async () => {
    const created = createKey();
    ctx.keysRepo.updateKey(created.key.id, { enabled: false });

    const res = await api('/v1/models', {
      headers: { Authorization: `Bearer ${created.rawKey}` },
    });
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.code).toBe('key_disabled');
    expect(body.error.type).toBe('permission_error');
  });

  it('returns 403 model_not_allowed when model is outside allowedModels', async () => {
    const created = createKey({ allowedModels: ['moss-tts-1.5-flash'] });

    const res = await api(
      '/v1/audio/speech',
      jsonRequest(
        'POST',
        {
          model: 'moss-tts-2.0-pro-preview',
          input: 'hello',
          voice_id: 'voice-1',
        },
        { Authorization: `Bearer ${created.rawKey}` }
      )
    );

    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.code).toBe('model_not_allowed');
    expect(mockFetch).not.toHaveBeenCalled();

    const logs = ctx.logsRepo.queryLogs({ source: 'proxy', pageSize: 10 });
    expect(logs.total).toBe(1);
    expect(logs.items[0]?.statusCode).toBe(403);
    expect(logs.items[0]?.errorCode).toBe('model_not_allowed');
  });

  it('returns 429 rate_limit_exceeded with Retry-After when RPM limit is exceeded', async () => {
    createUpstream({ name: 'Upstream', apiKey: 'upstream-key' });
    const created = createKey({ rpmLimit: 1 });
    mockFetch.mockImplementation(async () => jsonResponse({ data: [{ id: 'moss-tts-1.5-flash' }] }));

    const first = await api('/v1/models', {
      headers: { Authorization: `Bearer ${created.rawKey}` },
    });
    expect(first.status).toBe(200);

    const second = await api('/v1/models', {
      headers: { Authorization: `Bearer ${created.rawKey}` },
    });
    expect(second.status).toBe(429);
    const retryAfter = second.headers.get('Retry-After');
    expect(retryAfter).toBeTruthy();
    expect(Number(retryAfter)).toBeGreaterThanOrEqual(1);
    const body = await second.json();
    expect(body.error.code).toBe('rate_limit_exceeded');
    expect(body.error.type).toBe('rate_limit_error');
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('returns 403 ip_not_allowed when client IP is outside allowlist', async () => {
    createUpstream({ name: 'Upstream', apiKey: 'upstream-key' });
    const created = createKey();
    ctx.settingsRepo.updateSettings({ ipAllowlist: '10.0.0.0/8' });
    mockFetch.mockImplementation(async () => jsonResponse({ data: [] }));

    const blocked = await api('/v1/models', {
      headers: {
        Authorization: `Bearer ${created.rawKey}`,
        'x-forwarded-for': '192.168.1.50, 10.0.0.1',
      },
    });
    expect(blocked.status).toBe(403);
    const body = await blocked.json();
    expect(body.error.code).toBe('ip_not_allowed');
    expect(body.error.type).toBe('permission_error');

    const allowed = await api('/v1/models', {
      headers: {
        Authorization: `Bearer ${created.rawKey}`,
        'x-forwarded-for': '10.1.2.3',
      },
    });
    expect(allowed.status).toBe(200);
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('allows anonymous /v1/models when open intranet mode (requireClientKey=false)', async () => {
    createUpstream({ name: 'Upstream', apiKey: 'upstream-key' });
    ctx.settingsRepo.updateSettings({ requireClientKey: false });
    mockFetch.mockImplementation(async () =>
      jsonResponse({ object: 'list', data: [{ id: 'moss-tts-1.5-flash' }] })
    );

    const res = await api('/v1/models');
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.data[0].id).toBe('moss-tts-1.5-flash');

    const logId = res.headers.get('X-Moss-Proxy-Request-Id');
    expect(logId).toBeTruthy();
    const log = await waitForLog(logId!);
    expect(log).not.toBeNull();
    expect(log?.clientKeyId).toBeNull();
    expect(log?.clientKeyName).toBeNull();
    expect(log?.endpoint).toBe('/v1/models');
  });
});

describe('Core MOSS Proxy forwarding & usage logging', () => {
  it('forwards sync URL JSON requests with upstream auth, strips client key, and logs exact usage', async () => {
    const upstream = createUpstream({
      name: 'Primary MOSS',
      baseUrl: 'https://upstream.example',
      apiKey: 'upstream-secret-key',
    });
    const created = createKey({ name: 'Sync Client' });

    const requestPayload = JSON.stringify({
      model: 'moss-tts-2.0-flash-preview',
      input: 'Hello sync world',
      voice_id: 'voice-sync',
      delivery_method: 'url',
      response_format: 'mp3',
    });

    mockFetch.mockImplementation(async () =>
      jsonResponse({
        id: 'task_sync_1',
        url: 'https://cdn.example/audio.mp3',
        usage: {
          input_characters: 16,
          prompt_tokens: 5,
          completion_tokens: 7,
          total_tokens: 12,
        },
      })
    );

    const res = await api('/v1/audio/speech', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${created.rawKey}`,
      },
      body: requestPayload,
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toBe('https://cdn.example/audio.mp3');

    const logId = res.headers.get('X-Moss-Proxy-Request-Id');
    expect(logId).toBeTruthy();
    expect(res.headers.get('X-Moss-Proxy-Upstream')).toBe('Primary MOSS');

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0]!;
    expect(requestUrl(url)).toBe('https://upstream.example/v1/audio/speech');
    expect(init?.method).toBe('POST');
    expect(getHeader(init, 'authorization')).toBe('Bearer upstream-secret-key');
    expect(getHeader(init, 'x-api-key')).toBeNull();
    expect(bodyText(init)).toBe(requestPayload);

    const log = await waitForLog(logId!);
    expect(log).not.toBeNull();
    expect(log?.id).toBe(logId);
    expect(log?.source).toBe('proxy');
    expect(log?.clientKeyId).toBe(created.key.id);
    expect(log?.clientKeyName).toBe('Sync Client');
    expect(log?.upstreamId).toBe(upstream.id);
    expect(log?.upstreamName).toBe('Primary MOSS');
    expect(log?.endpoint).toBe('/v1/audio/speech');
    expect(log?.method).toBe('POST');
    expect(log?.model).toBe('moss-tts-2.0-flash-preview');
    expect(log?.voiceId).toBe('voice-sync');
    expect(log?.mode).toBe('sync_url');
    expect(log?.responseFormat).toBe('mp3');
    expect(log?.statusCode).toBe(200);
    expect(log?.success).toBe(true);
    expect(log?.inputCharacters).toBe(16);
    expect(log?.promptTokens).toBe(5);
    expect(log?.completionTokens).toBe(7);
    expect(log?.totalTokens).toBe(12);
    expect(log?.requestBytes).toBe(byteLength(requestPayload));
    expect(log?.responseBytes).toBeGreaterThan(0);
    expect(log?.errorCode).toBeNull();
  });

  it('streams sync binary audio and logs sync_audio mode, responseBytes, and estimated inputCharacters', async () => {
    createUpstream({ name: 'Audio Upstream', apiKey: 'audio-key' });
    const created = createKey();
    const audioBytes = new Uint8Array([0, 1, 2, 3, 4, 250, 255]);

    mockFetch.mockImplementation(async () =>
      new Response(audioBytes, {
        status: 200,
        headers: {
          'Content-Type': 'audio/mpeg',
          'Content-Disposition': 'attachment; filename="speech.mp3"',
        },
      })
    );

    const inputText = 'Hello audio';
    const requestPayload = JSON.stringify({
      model: 'moss-tts-2.0-flash-preview',
      input: inputText,
      voice_id: 'voice-audio',
      response_format: 'mp3',
    });

    const res = await api('/v1/audio/speech', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${created.rawKey}`,
      },
      body: requestPayload,
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('audio/mpeg');
    expect(res.headers.get('Content-Disposition')).toBe('attachment; filename="speech.mp3"');
    const received = new Uint8Array(await res.arrayBuffer());
    expect(Array.from(received)).toEqual(Array.from(audioBytes));

    const logId = res.headers.get('X-Moss-Proxy-Request-Id');
    expect(logId).toBeTruthy();
    const log = await waitForLog(logId!);
    expect(log).not.toBeNull();
    expect(log?.mode).toBe('sync_audio');
    expect(log?.statusCode).toBe(200);
    expect(log?.success).toBe(true);
    expect(log?.responseBytes).toBe(audioBytes.byteLength);
    expect(log?.inputCharacters).toBe(inputText.length);
    expect(log?.requestBytes).toBe(byteLength(requestPayload));
    expect(log?.responseFormat).toBe('mp3');
  });

  it('streams SSE chunks cleanly and parses speech.audio.done.usage into the log', async () => {
    createUpstream({ name: 'SSE Upstream', apiKey: 'sse-key' });
    const created = createKey();

    const sseText = [
      'event: speech.created',
      'data: {"type":"speech.created","usage":{"input_characters":2}}',
      '',
      'event: speech.audio.delta',
      'data: {"type":"speech.audio.delta","audio":"AAAA"}',
      '',
      'event: speech.audio.done',
      'data: {"type":"speech.audio.done","usage":{"input_characters":123,"prompt_tokens":4,"completion_tokens":11,"total_tokens":15}}',
      '',
      'data: [DONE]',
      '',
    ].join('\n');

    const splitAt = sseText.indexOf('"prompt_tokens"');
    const chunk1 = sseText.slice(0, splitAt);
    const chunk2 = sseText.slice(splitAt);
    const encoder = new TextEncoder();

    mockFetch.mockImplementation(async () => {
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(encoder.encode(chunk1));
          controller.enqueue(encoder.encode(chunk2));
          controller.close();
        },
      });
      return new Response(stream, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    const res = await api(
      '/v1/audio/speech',
      jsonRequest(
        'POST',
        {
          model: 'moss-tts-2.0-flash-preview',
          input: 'Hello SSE',
          voice_id: 'voice-sse',
          stream: true,
          stream_format: 'sse',
        },
        { Authorization: `Bearer ${created.rawKey}` }
      )
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('text/event-stream');
    const text = await res.text();
    expect(text).toBe(sseText);

    const logId = res.headers.get('X-Moss-Proxy-Request-Id');
    expect(logId).toBeTruthy();
    const log = await waitForLog(logId!);
    expect(log).not.toBeNull();
    expect(log?.mode).toBe('stream_sse');
    expect(log?.success).toBe(true);
    expect(log?.statusCode).toBe(200);
    expect(log?.inputCharacters).toBe(123);
    expect(log?.promptTokens).toBe(4);
    expect(log?.completionTokens).toBe(11);
    expect(log?.totalTokens).toBe(15);
    expect(log?.responseBytes).toBe(byteLength(sseText));
  });

  it('streams raw PCM bytes and logs stream_pcm mode', async () => {
    createUpstream({ name: 'PCM Upstream', apiKey: 'pcm-key' });
    const created = createKey();
    const pcmBytes = new Uint8Array([10, 20, 30, 255, 0, 128]);

    mockFetch.mockImplementation(async () =>
      new Response(pcmBytes, {
        status: 200,
        headers: { 'Content-Type': 'audio/pcm' },
      })
    );

    const inputText = 'PCM bytes input';
    const res = await api(
      '/v1/audio/speech',
      jsonRequest(
        'POST',
        {
          model: 'moss-tts-2.0-flash-preview',
          input: inputText,
          voice_id: 'voice-pcm',
          stream: true,
          stream_format: 'audio',
          response_format: 'pcm',
        },
        { Authorization: `Bearer ${created.rawKey}` }
      )
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('audio/pcm');
    const received = new Uint8Array(await res.arrayBuffer());
    expect(Array.from(received)).toEqual(Array.from(pcmBytes));

    const logId = res.headers.get('X-Moss-Proxy-Request-Id');
    expect(logId).toBeTruthy();
    const log = await waitForLog(logId!);
    expect(log).not.toBeNull();
    expect(log?.mode).toBe('stream_pcm');
    expect(log?.success).toBe(true);
    expect(log?.responseBytes).toBe(pcmBytes.byteLength);
    expect(log?.inputCharacters).toBe(inputText.length);
    expect(log?.responseFormat).toBe('pcm');
  });

  it('sets Platform: moss-platform for speakers endpoint and logs multi-speaker character count', async () => {
    createUpstream({ name: 'Speakers Upstream', apiKey: 'speakers-key' });
    const created = createKey();

    mockFetch.mockImplementation(async () =>
      jsonResponse({ id: 'sp_1', url: 'https://cdn.example/speakers.mp3' })
    );

    const res = await api(
      '/v1/audio/speech/speakers',
      jsonRequest(
        'POST',
        {
          model: 'moss-ttsd-1.0',
          speakers: [
            { voice_id: 'voice-a', name: 'A' },
            { voice_id: 'voice-b', name: 'B' },
          ],
          segments: [
            { speaker: 'A', text: 'Hello' },
            { speaker: 'B', text: 'World!' },
          ],
        },
        { Authorization: `Bearer ${created.rawKey}` }
      )
    );

    expect(res.status).toBe(200);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [, init] = mockFetch.mock.calls[0]!;
    expect(getHeader(init, 'platform')).toBe('moss-platform');
    expect(getHeader(init, 'authorization')).toBe('Bearer speakers-key');

    const logId = res.headers.get('X-Moss-Proxy-Request-Id');
    expect(logId).toBeTruthy();
    const log = await waitForLog(logId!);
    expect(log).not.toBeNull();
    expect(log?.endpoint).toBe('/v1/audio/speech/speakers');
    expect(log?.mode).toBe('sync_audio');
    expect(log?.statusCode).toBe(200);
    expect(log?.success).toBe(true);
    // "Hello" + "\n" + "World!" = 12 characters
    expect(log?.inputCharacters).toBe(12);
    expect(log?.model).toBe('moss-ttsd-1.0');
    expect(log?.voiceId).toBe('voice-a');
    expect(log?.requestMeta).toMatchObject({ speakerCount: 2, segmentCount: 2 });
  });

  it('forwards multipart/form-data body and boundary untouched and logs multipart mode', async () => {
    createUpstream({ name: 'Voices Upstream', apiKey: 'voices-key' });
    const created = createKey();

    const boundary = '----TestBoundary123';
    const multipartBody = [
      `--${boundary}`,
      'Content-Disposition: form-data; name="name"',
      '',
      'My Voice',
      `--${boundary}`,
      'Content-Disposition: form-data; name="audio"; filename="sample.wav"',
      'Content-Type: audio/wav',
      '',
      'RIFF....WAVE',
      `--${boundary}--`,
      '',
    ].join('\r\n');

    mockFetch.mockImplementation(async () => jsonResponse({ voice_id: 'voice_123', name: 'My Voice' }));

    const res = await api('/v1/audio/voices', {
      method: 'POST',
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        Authorization: `Bearer ${created.rawKey}`,
      },
      body: multipartBody,
    });

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.voice_id).toBe('voice_123');

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [, init] = mockFetch.mock.calls[0]!;
    expect(getHeader(init, 'content-type')).toBe(`multipart/form-data; boundary=${boundary}`);
    expect(getHeader(init, 'authorization')).toBe('Bearer voices-key');
    expect(bodyText(init)).toBe(multipartBody);

    const logId = res.headers.get('X-Moss-Proxy-Request-Id');
    expect(logId).toBeTruthy();
    const log = await waitForLog(logId!);
    expect(log).not.toBeNull();
    expect(log?.endpoint).toBe('/v1/audio/voices');
    expect(log?.mode).toBe('multipart');
    expect(log?.statusCode).toBe(200);
    expect(log?.success).toBe(true);
    expect(log?.requestBytes).toBe(byteLength(multipartBody));
    expect(log?.model).toBeNull();
  });

  it('backfills async task usage onto the original submission log when task returns SUCCESS', async () => {
    createUpstream({
      name: 'Async Upstream',
      baseUrl: 'https://upstream.example',
      apiKey: 'async-key',
    });
    const created = createKey();

    mockFetch
      .mockImplementationOnce(async () => jsonResponse({ id: 'task_abc', status: 'PENDING' }))
      .mockImplementationOnce(async () => jsonResponse({ id: 'task_abc', status: 'SUCCESS', usage: { input_characters: 17, prompt_tokens: 3, completion_tokens: 9, total_tokens: 12 }, url: 'https://cdn.example/async.mp3' }));

    const submitRes = await api(
      '/v1/audio/speech',
      jsonRequest(
        'POST',
        {
          model: 'moss-tts-2.0-flash-preview',
          input: 'Async hello',
          voice_id: 'voice-async',
          async: true,
        },
        { Authorization: `Bearer ${created.rawKey}` }
      )
    );

    expect(submitRes.status).toBe(200);
    const submitLogId = submitRes.headers.get('X-Moss-Proxy-Request-Id');
    expect(submitLogId).toBeTruthy();

    const beforeTask = await waitForLog(submitLogId!);
    expect(beforeTask).not.toBeNull();
    expect(beforeTask?.mode).toBe('async');
    expect(beforeTask?.taskId).toBe('task_abc');
    expect(beforeTask?.inputCharacters).toBe('Async hello'.length);
    expect(beforeTask?.promptTokens).toBe(0);
    expect(beforeTask?.completionTokens).toBe(0);
    expect(beforeTask?.totalTokens).toBe(0);

    const taskRes = await api('/v1/audio/tasks/task_abc', {
      headers: { Authorization: `Bearer ${created.rawKey}` },
    });
    expect(taskRes.status).toBe(200);
    const taskBody = await taskRes.json();
    expect(taskBody.status).toBe('SUCCESS');

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(requestUrl(mockFetch.mock.calls[1]![0])).toBe('https://upstream.example/v1/audio/tasks/task_abc');

    const afterTask = await waitForLog(submitLogId!);
    expect(afterTask).not.toBeNull();
    expect(afterTask?.id).toBe(submitLogId);
    expect(afterTask?.taskId).toBe('task_abc');
    expect(afterTask?.inputCharacters).toBe(17);
    expect(afterTask?.promptTokens).toBe(3);
    expect(afterTask?.completionTokens).toBe(9);
    expect(afterTask?.totalTokens).toBe(12);
    expect(afterTask?.success).toBe(true);
  });

  it('fails over from primary 503 to secondary upstream and succeeds', async () => {
    const primary = createUpstream({
      name: 'Primary',
      baseUrl: 'https://primary.example',
      apiKey: 'primary-key',
      priority: 1,
    });
    const secondary = createUpstream({
      name: 'Secondary',
      baseUrl: 'https://secondary.example',
      apiKey: 'secondary-key',
      priority: 2,
    });
    const created = createKey();

    mockFetch.mockImplementation(async (input) => {
      const url = requestUrl(input);
      if (url.startsWith('https://primary.example')) {
        return jsonResponse({ error: { code: 'overloaded', message: 'Service unavailable' } }, 503);
      }
      if (url.startsWith('https://secondary.example')) {
        return jsonResponse({
          id: 'task_failover',
          url: 'https://cdn.example/failover.mp3',
          usage: { input_characters: 5, prompt_tokens: 1, completion_tokens: 2, total_tokens: 3 },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const res = await api(
      '/v1/audio/speech',
      jsonRequest(
        'POST',
        {
          model: 'moss-tts-2.0-flash-preview',
          input: 'Hello',
          voice_id: 'voice-failover',
          delivery_method: 'url',
          response_format: 'mp3',
        },
        { Authorization: `Bearer ${created.rawKey}` }
      )
    );

    expect(res.status).toBe(200);
    expect(res.headers.get('X-Moss-Proxy-Upstream')).toBe('Secondary');
    const body = await res.json();
    expect(body.url).toBe('https://cdn.example/failover.mp3');

    expect(mockFetch).toHaveBeenCalledTimes(2);
    const firstInit = mockFetch.mock.calls[0]![1];
    const secondInit = mockFetch.mock.calls[1]![1];
    expect(requestUrl(mockFetch.mock.calls[0]![0])).toBe('https://primary.example/v1/audio/speech');
    expect(requestUrl(mockFetch.mock.calls[1]![0])).toBe('https://secondary.example/v1/audio/speech');
    expect(getHeader(firstInit, 'authorization')).toBe('Bearer primary-key');
    expect(getHeader(secondInit, 'authorization')).toBe('Bearer secondary-key');

    const logId = res.headers.get('X-Moss-Proxy-Request-Id');
    expect(logId).toBeTruthy();
    const log = await waitForLog(logId!);
    expect(log).not.toBeNull();
    expect(log?.upstreamId).toBe(secondary.id);
    expect(log?.upstreamName).toBe('Secondary');
    expect(log?.statusCode).toBe(200);
    expect(log?.success).toBe(true);
    expect(log?.inputCharacters).toBe(5);
    expect(log?.totalTokens).toBe(3);

    const upstreams = ctx.upstreamsRepo.listUpstreams();
    const primaryRecord = upstreams.find((u) => u.id === primary.id);
    const secondaryRecord = upstreams.find((u) => u.id === secondary.id);
    expect(primaryRecord?.totalRequests).toBe(1);
    expect(primaryRecord?.failedRequests).toBe(1);
    expect(primaryRecord?.lastStatus).toBe('error');
    expect(secondaryRecord?.totalRequests).toBe(1);
    expect(secondaryRecord?.failedRequests).toBe(0);
    expect(secondaryRecord?.lastStatus).toBe('healthy');
  });
});

describe('Admin API & Auth + Playground', () => {
  it('protects admin routes with password and accepts session cookie after login', async () => {
    ctx.settingsRepo.setAdminPassword('s3cret-pass');

    const unauth = await api('/api/admin/keys');
    expect(unauth.status).toBe(401);
    const unauthBody = await unauth.json();
    expect(unauthBody.error.code).toBe('unauthorized');

    const sessionBefore = await api('/api/admin/auth/session');
    expect(sessionBefore.status).toBe(200);
    expect(await sessionBefore.json()).toEqual({ authenticated: false, authEnabled: true });

    const wrongLogin = await api(
      '/api/admin/auth/login',
      jsonRequest('POST', { password: 'wrong-pass' })
    );
    expect(wrongLogin.status).toBe(401);
    expect((await wrongLogin.json()).error.code).toBe('invalid_password');

    const login = await api(
      '/api/admin/auth/login',
      jsonRequest('POST', { password: 's3cret-pass' })
    );
    expect(login.status).toBe(200);
    expect(await login.json()).toEqual({ ok: true });
    const setCookie = login.headers.get('set-cookie');
    expect(setCookie).toBeTruthy();
    expect(setCookie).toContain('moss_proxy_session=');
    const cookie = setCookie!.split(';')[0]!;

    const authed = await api('/api/admin/keys', { headers: { Cookie: cookie } });
    expect(authed.status).toBe(200);
    expect(await authed.json()).toEqual({ items: [] });

    const sessionAfter = await api('/api/admin/auth/session', {
      headers: { Cookie: cookie },
    });
    expect(await sessionAfter.json()).toEqual({ authenticated: true, authEnabled: true });
  });

  it('supports Admin Keys CRUD', async () => {
    const initial = await api('/api/admin/keys');
    expect(initial.status).toBe(200);
    expect(await initial.json()).toEqual({ items: [] });

    const invalid = await api('/api/admin/keys', jsonRequest('POST', { name: '' }));
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).error.code).toBe('invalid_name');

    const createRes = await api(
      '/api/admin/keys',
      jsonRequest('POST', {
        name: 'Team A',
        rpmLimit: 60,
        dailyRequestLimit: 1000,
        dailyCharLimit: 50000,
        allowedModels: ['moss-tts-1.5-flash'],
        notes: 'integration test key',
      })
    );
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    expect(created.rawKey).toMatch(/^sk-moss-/);
    expect(created.key.name).toBe('Team A');
    expect(created.key.enabled).toBe(true);
    expect(created.key.rpmLimit).toBe(60);
    expect(created.key.dailyRequestLimit).toBe(1000);
    expect(created.key.dailyCharLimit).toBe(50000);
    expect(created.key.allowedModels).toEqual(['moss-tts-1.5-flash']);
    expect(created.key.notes).toBe('integration test key');

    const listRes = await api('/api/admin/keys');
    expect(listRes.status).toBe(200);
    const list = await listRes.json();
    expect(list.items).toHaveLength(1);
    expect(list.items[0].id).toBe(created.key.id);

    const patchRes = await api(
      `/api/admin/keys/${created.key.id}`,
      jsonRequest('PATCH', {
        name: 'Team A Updated',
        enabled: false,
        rpmLimit: 120,
        allowedModels: ['moss-tts-1.5-flash', 'moss-tts-2.0-flash-preview'],
      })
    );
    expect(patchRes.status).toBe(200);
    const updated = await patchRes.json();
    expect(updated.name).toBe('Team A Updated');
    expect(updated.enabled).toBe(false);
    expect(updated.rpmLimit).toBe(120);
    expect(updated.allowedModels).toEqual([
      'moss-tts-1.5-flash',
      'moss-tts-2.0-flash-preview',
    ]);

    const deleteRes = await api(`/api/admin/keys/${created.key.id}`, { method: 'DELETE' });
    expect(deleteRes.status).toBe(200);
    expect(await deleteRes.json()).toEqual({ ok: true });

    const missingDelete = await api(`/api/admin/keys/${created.key.id}`, { method: 'DELETE' });
    expect(missingDelete.status).toBe(404);
    expect((await missingDelete.json()).error.code).toBe('key_not_found');

    const finalList = await api('/api/admin/keys');
    expect((await finalList.json()).items).toEqual([]);
  });

  it('supports Admin Upstreams CRUD and connectivity /test check', async () => {
    const createRes = await api(
      '/api/admin/upstreams',
      jsonRequest('POST', {
        name: 'Mock Upstream',
        baseUrl: 'https://mock.example/',
        apiKey: 'secret-key-123456',
        priority: 5,
        notes: 'mock upstream',
      })
    );
    expect(createRes.status).toBe(201);
    const created = await createRes.json();
    expect(created.name).toBe('Mock Upstream');
    expect(created.baseUrl).toBe('https://mock.example');
    expect(created.apiKeyMasked).toBe('secret...3456');
    expect(created.apiKey).toBeUndefined();
    expect(created.enabled).toBe(true);
    expect(created.priority).toBe(5);

    const listRes = await api('/api/admin/upstreams');
    expect(listRes.status).toBe(200);
    const list = await listRes.json();
    expect(list.items).toHaveLength(1);
    expect(list.items[0].id).toBe(created.id);

    const patchRes = await api(
      `/api/admin/upstreams/${created.id}`,
      jsonRequest('PATCH', { name: 'Mock Upstream Updated', priority: 1, notes: 'patched' })
    );
    expect(patchRes.status).toBe(200);
    const patched = await patchRes.json();
    expect(patched.name).toBe('Mock Upstream Updated');
    expect(patched.priority).toBe(1);
    expect(patched.notes).toBe('patched');

    mockFetch.mockImplementation(async () =>
      jsonResponse({
        object: 'list',
        data: [
          { id: 'moss-tts-2.0-flash-preview' },
          { id: 'moss-tts-1.5-flash' },
        ],
      })
    );

    const testRes = await api(`/api/admin/upstreams/${created.id}/test`, { method: 'POST' });
    expect(testRes.status).toBe(200);
    const testResult = await testRes.json();
    expect(testResult.ok).toBe(true);
    expect(testResult.statusCode).toBe(200);
    expect(testResult.modelsCount).toBe(2);
    expect(testResult.models).toEqual(['moss-tts-2.0-flash-preview', 'moss-tts-1.5-flash']);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [testUrl, testInit] = mockFetch.mock.calls[0]!;
    expect(requestUrl(testUrl)).toBe('https://mock.example/v1/models');
    expect(testInit?.method).toBe('GET');
    expect(getHeader(testInit, 'authorization')).toBe('Bearer secret-key-123456');
    expect(getHeader(testInit, 'accept')).toBe('application/json');

    const afterTest = await api('/api/admin/upstreams');
    const afterList = await afterTest.json();
    expect(afterList.items[0].lastStatus).toBe('healthy');
    expect(afterList.items[0].totalRequests).toBe(1);

    const deleteRes = await api(`/api/admin/upstreams/${created.id}`, { method: 'DELETE' });
    expect(deleteRes.status).toBe(200);
    expect(await deleteRes.json()).toEqual({ ok: true });

    const missingTest = await api('/api/admin/upstreams/up_missing/test', { method: 'POST' });
    expect(missingTest.status).toBe(404);
    expect((await missingTest.json()).error.code).toBe('upstream_not_found');
  });

  it('supports Admin Settings GET/PUT with validation', async () => {
    const getRes = await api('/api/admin/settings');
    expect(getRes.status).toBe(200);
    const initial = await getRes.json();
    expect(initial).toMatchObject({
      defaultUpstreamBaseUrl: 'https://api.moss.cn',
      requireClientKey: true,
      ipAllowlist: '',
      upstreamTimeoutMs: 5000,
      logInputText: true,
      logRetentionDays: 30,
      adminAuthEnabled: false,
      corsOrigins: '*',
    });

    const putRes = await api(
      '/api/admin/settings',
      jsonRequest('PUT', {
        defaultUpstreamBaseUrl: 'https://new-upstream.example',
        requireClientKey: false,
        ipAllowlist: '127.0.0.1, 10.0.0.0/8',
        upstreamTimeoutMs: 45000,
        logInputText: false,
        logRetentionDays: 7,
        corsOrigins: 'https://dashboard.example',
      })
    );
    expect(putRes.status).toBe(200);
    const updated = await putRes.json();
    expect(updated).toEqual({
      defaultUpstreamBaseUrl: 'https://new-upstream.example',
      requireClientKey: false,
      ipAllowlist: '127.0.0.1, 10.0.0.0/8',
      upstreamTimeoutMs: 45000,
      logInputText: false,
      logRetentionDays: 7,
      adminAuthEnabled: false,
      corsOrigins: 'https://dashboard.example',
    });

    const getAgain = await api('/api/admin/settings');
    expect(await getAgain.json()).toEqual(updated);

    const invalid = await api(
      '/api/admin/settings',
      jsonRequest('PUT', { upstreamTimeoutMs: 0 })
    );
    expect(invalid.status).toBe(400);
    const invalidBody = await invalid.json();
    expect(invalidBody.error.code).toBe('invalid_settings');
  });

  it('serves Stats overview, timeseries, and breakdown from logged requests', async () => {
    createUpstream({ name: 'Stats Upstream', apiKey: 'stats-key' });
    const created = createKey({ name: 'Stats Key' });

    mockFetch
      .mockImplementationOnce(async () =>
        jsonResponse({
          id: 'stats_ok',
          usage: { input_characters: 17, prompt_tokens: 4, completion_tokens: 8, total_tokens: 12 },
        })
      )
      .mockImplementationOnce(async () =>
        jsonResponse({ error: { code: 'bad_thing', message: 'Bad request' } }, 400)
      );

    const okRes = await api(
      '/v1/audio/speech',
      jsonRequest(
        'POST',
        {
          model: 'moss-tts-2.0-flash-preview',
          input: 'Hello stats world',
          voice_id: 'voice-stats',
          delivery_method: 'url',
          response_format: 'mp3',
        },
        { Authorization: `Bearer ${created.rawKey}` }
      )
    );
    expect(okRes.status).toBe(200);
    await okRes.arrayBuffer();

    const errRes = await api(
      '/v1/audio/speech',
      jsonRequest(
        'POST',
        {
          model: 'moss-tts-2.0-flash-preview',
          input: 'Bad request',
          voice_id: 'voice-stats',
          delivery_method: 'url',
          response_format: 'mp3',
        },
        { Authorization: `Bearer ${created.rawKey}` }
      )
    );
    expect(errRes.status).toBe(400);
    await errRes.arrayBuffer();

    const overviewRes = await api('/api/admin/stats/overview?range=24h');
    expect(overviewRes.status).toBe(200);
    const overview = await overviewRes.json();
    expect(overview.range).toBe('24h');
    expect(overview.totalRequests).toBe(2);
    expect(overview.successRequests).toBe(1);
    expect(overview.errorRequests).toBe(1);
    expect(overview.successRate).toBe(0.5);
    expect(overview.totalInputCharacters).toBe(28);
    expect(overview.totalPromptTokens).toBe(4);
    expect(overview.totalCompletionTokens).toBe(8);
    expect(overview.totalTokens).toBe(12);
    expect(overview.totalResponseBytes).toBeGreaterThan(0);
    expect(overview.activeClientKeys).toBe(1);
    expect(overview.totalClientKeys).toBe(1);
    expect(overview.healthyUpstreams).toBe(1);
    expect(overview.totalUpstreams).toBe(1);
    expect(overview.requestsLastHour).toBe(2);
    expect(typeof overview.avgLatencyMs).toBe('number');
    expect(typeof overview.p95LatencyMs).toBe('number');

    const seriesRes = await api('/api/admin/stats/timeseries?range=24h');
    expect(seriesRes.status).toBe(200);
    const series = await seriesRes.json();
    expect(Array.isArray(series.points)).toBe(true);
    expect(series.points).toHaveLength(24);
    const sumRequests = series.points.reduce(
      (sum: number, p: { requests: number }) => sum + p.requests,
      0
    );
    const sumSuccess = series.points.reduce(
      (sum: number, p: { successRequests: number }) => sum + p.successRequests,
      0
    );
    const sumChars = series.points.reduce(
      (sum: number, p: { inputCharacters: number }) => sum + p.inputCharacters,
      0
    );
    const sumTokens = series.points.reduce(
      (sum: number, p: { totalTokens: number }) => sum + p.totalTokens,
      0
    );
    expect(sumRequests).toBe(2);
    expect(sumSuccess).toBe(1);
    expect(sumChars).toBe(28);
    expect(sumTokens).toBe(12);

    const breakdownRes = await api('/api/admin/stats/breakdown?range=24h');
    expect(breakdownRes.status).toBe(200);
    const breakdown = await breakdownRes.json();

    expect(breakdown.byModel).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          key: 'moss-tts-2.0-flash-preview',
          requests: 2,
          successRequests: 1,
          errorRequests: 1,
          inputCharacters: 28,
          totalTokens: 12,
        }),
      ])
    );
    expect(breakdown.byEndpoint).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: '/v1/audio/speech', requests: 2 }),
      ])
    );
    expect(breakdown.byClientKey).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: created.key.id, label: 'Stats Key', requests: 2 }),
      ])
    );
    expect(breakdown.byStatus).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ statusCode: 200, count: 1 }),
        expect.objectContaining({ statusCode: 400, count: 1 }),
      ])
    );
    expect(breakdown.byMode).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'sync_url', requests: 2 }),
      ])
    );
  });

  it('supports Logs querying, detail lookup, and CSV export', async () => {
    createUpstream({ name: 'Logs Upstream', apiKey: 'logs-key' });
    const created = createKey({ name: 'Logs Key' });

    mockFetch
      .mockImplementationOnce(async () =>
        jsonResponse({
          id: 'log_ok',
          usage: { input_characters: 9, prompt_tokens: 2, completion_tokens: 3, total_tokens: 5 },
        })
      )
      .mockImplementationOnce(async () =>
        jsonResponse({ error: { code: 'upstream_auth', message: 'bad upstream auth' } }, 401)
      );

    const okRes = await api(
      '/v1/audio/speech',
      jsonRequest(
        'POST',
        {
          model: 'moss-tts-2.0-flash-preview',
          input: 'Log alpha',
          voice_id: 'voice-logs',
          delivery_method: 'url',
          response_format: 'mp3',
        },
        { Authorization: `Bearer ${created.rawKey}` }
      )
    );
    expect(okRes.status).toBe(200);
    await okRes.arrayBuffer();
    const okLogId = okRes.headers.get('X-Moss-Proxy-Request-Id')!;

    const errRes = await api(
      '/v1/audio/speech',
      jsonRequest(
        'POST',
        {
          model: 'moss-tts-1.5-flash',
          input: 'Log beta',
          voice_id: 'voice-logs',
          delivery_method: 'url',
          response_format: 'mp3',
        },
        { Authorization: `Bearer ${created.rawKey}` }
      )
    );
    expect(errRes.status).toBe(401);
    await errRes.arrayBuffer();
    const errLogId = errRes.headers.get('X-Moss-Proxy-Request-Id')!;

    const listRes = await api('/api/admin/logs?page=1&pageSize=10');
    expect(listRes.status).toBe(200);
    const list = await listRes.json();
    expect(list.total).toBe(2);
    expect(list.page).toBe(1);
    expect(list.pageSize).toBe(10);
    expect(list.totalPages).toBe(1);
    expect(list.items).toHaveLength(2);

    const byModelRes = await api('/api/admin/logs?model=moss-tts-1.5-flash');
    const byModel = await byModelRes.json();
    expect(byModel.total).toBe(1);
    expect(byModel.items[0].id).toBe(errLogId);
    expect(byModel.items[0].model).toBe('moss-tts-1.5-flash');

    const successRes = await api('/api/admin/logs?status=success');
    const success = await successRes.json();
    expect(success.total).toBe(1);
    expect(success.items[0].id).toBe(okLogId);
    expect(success.items[0].success).toBe(true);

    const errorRes = await api('/api/admin/logs?status=error');
    const error = await errorRes.json();
    expect(error.total).toBe(1);
    expect(error.items[0].id).toBe(errLogId);
    expect(error.items[0].statusCode).toBe(401);
    expect(error.items[0].errorCode).toBe('upstream_auth');

    const sourceRes = await api('/api/admin/logs?source=proxy');
    expect((await sourceRes.json()).total).toBe(2);

    const searchRes = await api('/api/admin/logs?search=Log%20beta');
    const search = await searchRes.json();
    expect(search.total).toBe(1);
    expect(search.items[0].id).toBe(errLogId);

    const detailRes = await api(`/api/admin/logs/${okLogId}`);
    expect(detailRes.status).toBe(200);
    const detail = await detailRes.json();
    expect(detail.id).toBe(okLogId);
    expect(detail.promptTokens).toBe(2);
    expect(detail.completionTokens).toBe(3);
    expect(detail.totalTokens).toBe(5);

    const missingDetail = await api('/api/admin/logs/req_does_not_exist');
    expect(missingDetail.status).toBe(404);
    expect((await missingDetail.json()).error.code).toBe('log_not_found');

    const csvRes = await api('/api/admin/logs/export?format=csv');
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('Content-Type')).toBe('text/csv; charset=utf-8');
    expect(csvRes.headers.get('Content-Disposition')).toBe(
      'attachment; filename="moss-proxy-logs.csv"'
    );
    const csvText = await csvRes.text();
    const csvLines = csvText.split('\r\n');
    expect(csvLines).toHaveLength(3);
    expect(csvLines[0]).toContain('id,createdAt,source,clientKeyId');
    expect(csvLines[0]).toContain('endpoint');
    expect(csvText).toContain(okLogId);
    expect(csvText).toContain(errLogId);
    expect(csvText).toContain('/v1/audio/speech');
    expect(csvText).toContain('upstream_auth');

    const filteredCsvRes = await api('/api/admin/logs/export?format=csv&status=success');
    expect(filteredCsvRes.status).toBe(200);
    const filteredCsvText = await filteredCsvRes.text();
    const filteredLines = filteredCsvText.split('\r\n');
    expect(filteredLines).toHaveLength(2);
    expect(filteredCsvText).toContain(okLogId);
    expect(filteredCsvText).not.toContain(errLogId);
  });

  it('logs Playground /api/admin/playground/speech with source=playground', async () => {
    createUpstream({
      name: 'Playground Upstream',
      baseUrl: 'https://upstream.example',
      apiKey: 'playground-key',
    });
    mockFetch.mockImplementation(async () =>
      jsonResponse({
        id: 'pg_task_1',
        url: 'https://cdn.example/playground.mp3',
        usage: { input_characters: 16, prompt_tokens: 6, completion_tokens: 9, total_tokens: 15 },
      })
    );

    const res = await api(
      '/api/admin/playground/speech',
      jsonRequest('POST', {
        model: 'moss-tts-2.0-flash-preview',
        input: 'Playground hello',
        voice_id: 'voice-pg',
        delivery_method: 'url',
        response_format: 'mp3',
      })
    );

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.url).toBe('https://cdn.example/playground.mp3');

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0]!;
    expect(requestUrl(url)).toBe('https://upstream.example/v1/audio/speech');
    expect(getHeader(init, 'authorization')).toBe('Bearer playground-key');

    const logId = res.headers.get('X-Moss-Proxy-Request-Id');
    expect(logId).toBeTruthy();
    const log = await waitForLog(logId!);
    expect(log).not.toBeNull();
    expect(log?.source).toBe('playground');
    expect(log?.clientKeyId).toBeNull();
    expect(log?.clientKeyName).toBeNull();
    expect(log?.endpoint).toBe('/v1/audio/speech');
    expect(log?.model).toBe('moss-tts-2.0-flash-preview');
    expect(log?.mode).toBe('sync_url');
    expect(log?.statusCode).toBe(200);
    expect(log?.success).toBe(true);
    expect(log?.inputCharacters).toBe(16);
    expect(log?.promptTokens).toBe(6);
    expect(log?.completionTokens).toBe(9);
    expect(log?.totalTokens).toBe(15);

    const logsRes = await api('/api/admin/logs?source=playground');
    expect(logsRes.status).toBe(200);
    const logs = await logsRes.json();
    expect(logs.total).toBe(1);
    expect(logs.items[0].id).toBe(logId);
    expect(logs.items[0].source).toBe('playground');
  });
});
