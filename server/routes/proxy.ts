import crypto from 'node:crypto';
import type { Context } from 'hono';
import { Hono } from 'hono';
import type {
  ClientKeyRecord,
  MossUsage,
  ProxySettings,
  RequestLogRecord,
  RequestMode,
  RequestSource,
} from '../../shared/types.js';
import type { KeysRepo } from '../db/keys-repo.js';
import type { UpstreamsRepo, UpstreamWithSecret } from '../db/upstreams-repo.js';
import type { LogsRepo } from '../db/logs-repo.js';
import type { SettingsRepo } from '../db/settings-repo.js';
import { getClientIp, type AppVariables } from '../middleware/auth.js';

export interface ProxyDeps {
  keysRepo: KeysRepo;
  upstreamsRepo: UpstreamsRepo;
  logsRepo: LogsRepo;
  settingsRepo: SettingsRepo;
  fetchImpl?: typeof fetch;
}

export interface ForwardOptions {
  source: RequestSource;
  targetPath: string;
  queryString?: string;
  clientKey?: ClientKeyRecord | null;
  clientIp: string;
}

const encoder = new TextEncoder();

const REQUEST_STRIP_HEADERS = new Set([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'upgrade',
  'expect',
  'cookie',
  'accept-encoding',
  'authorization',
  'x-api-key',
]);

const RESPONSE_STRIP_HEADERS = new Set([
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'content-length',
  'content-encoding',
]);

const AUDIO_ENDPOINTS = new Set([
  '/v1/audio/speech',
  '/v1/audio/speech/speakers',
  '/v1/audio/voice/generations',
]);

const RETRYABLE_STATUSES = new Set([429, 502, 503, 504]);

const DEFAULT_SETTINGS: ProxySettings = {
  defaultUpstreamBaseUrl: 'https://api.moss.cn',
  requireClientKey: true,
  ipAllowlist: '',
  upstreamTimeoutMs: 180000,
  logInputText: true,
  logRetentionDays: 30,
  adminAuthEnabled: false,
  corsOrigins: '*',
};

interface ParsedRequest {
  method: string;
  rawBody: Uint8Array<ArrayBuffer> | null;
  requestBytes: number;
  mode: RequestMode;
  model: string | null;
  voiceId: string | null;
  responseFormat: string | null;
  inputText: string;
  estimatedInputChars: number;
  requestMeta: Record<string, unknown> | null;
}

function generateLogId(): string {
  return `req_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
}

function normalizeQueryString(queryString: string | undefined): string {
  return (queryString ?? '').replace(/^\?/, '');
}

function buildUpstreamUrl(baseUrl: string, targetPath: string, queryString: string): string {
  const base = (baseUrl || DEFAULT_SETTINGS.defaultUpstreamBaseUrl).replace(/\/+$/, '');
  const path = targetPath.startsWith('/') ? targetPath : `/${targetPath}`;
  return `${base}${path}${queryString ? `?${queryString}` : ''}`;
}

function resolveTimeoutMs(upstreamTimeoutMs: unknown, settingsTimeoutMs: unknown): number {
  const upstreamValue =
    typeof upstreamTimeoutMs === 'number' && Number.isFinite(upstreamTimeoutMs)
      ? upstreamTimeoutMs
      : 0;
  const fallbackValue =
    typeof settingsTimeoutMs === 'number' && Number.isFinite(settingsTimeoutMs)
      ? settingsTimeoutMs
      : DEFAULT_SETTINGS.upstreamTimeoutMs;
  const chosen = upstreamValue > 0 ? upstreamValue : fallbackValue > 0 ? fallbackValue : 180000;
  return Math.max(1, Math.trunc(chosen));
}

function isRetryableStatus(status: number): boolean {
  return RETRYABLE_STATUSES.has(status);
}

function isTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: unknown }).name;
  return name === 'TimeoutError' || name === 'AbortError';
}

function describeErrorMessage(err: unknown): string {
  if (err instanceof Error) {
    if (err.name === 'TimeoutError') return 'Upstream request timed out';
    const cause = (err as Error & { cause?: { code?: unknown; message?: unknown } }).cause;
    const causeCode = typeof cause?.code === 'string' ? cause.code : '';
    if (causeCode && !err.message.includes(causeCode)) {
      return `${err.message || err.name}: ${causeCode}`;
    }
    return err.message || err.name || 'Unknown error';
  }
  if (typeof err === 'string' && err.length > 0) return err;
  return 'Unknown error';
}

function describeFetchError(err: unknown, timeoutMs: number, timedOut: boolean): string {
  if (timedOut) return `Upstream request timed out after ${timeoutMs}ms`;
  return describeErrorMessage(err);
}

function asStringOrNull(value: unknown): string | null {
  if (typeof value === 'string' && value.length > 0) return value;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function asNonNegativeInt(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, Math.trunc(value));
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return Math.max(0, Math.trunc(parsed));
  }
  return undefined;
}

function asNonNegativeNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.max(0, value);
  }
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return Math.max(0, parsed);
  }
  return undefined;
}

function extractUsageObject(raw: unknown): MossUsage | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const usage: MossUsage = {};

  const inputChars = asNonNegativeInt(obj.input_characters);
  if (inputChars !== undefined) usage.input_characters = inputChars;
  const promptTokens = asNonNegativeInt(obj.prompt_tokens);
  if (promptTokens !== undefined) usage.prompt_tokens = promptTokens;
  const completionTokens = asNonNegativeInt(obj.completion_tokens);
  if (completionTokens !== undefined) usage.completion_tokens = completionTokens;
  const totalTokens = asNonNegativeInt(obj.total_tokens);
  if (totalTokens !== undefined) usage.total_tokens = totalTokens;
  const seconds = asNonNegativeNumber(obj.seconds);
  if (seconds !== undefined) usage.seconds = seconds;
  const inputAudioSeconds = asNonNegativeNumber(obj.input_audio_seconds);
  if (inputAudioSeconds !== undefined) usage.input_audio_seconds = inputAudioSeconds;

  return Object.keys(usage).length > 0 ? usage : undefined;
}

function mergeUsage(target: MossUsage, source: MossUsage | undefined): void {
  if (!source) return;
  if (source.input_characters !== undefined) target.input_characters = source.input_characters;
  if (source.prompt_tokens !== undefined) target.prompt_tokens = source.prompt_tokens;
  if (source.completion_tokens !== undefined) target.completion_tokens = source.completion_tokens;
  if (source.total_tokens !== undefined) target.total_tokens = source.total_tokens;
  if (source.seconds !== undefined) target.seconds = source.seconds;
  if (source.input_audio_seconds !== undefined) {
    target.input_audio_seconds = source.input_audio_seconds;
  }
}

function parseErrorObject(
  obj: Record<string, unknown>,
  allowTopLevel: boolean
): { errorCode: string | null; errorMessage: string | null } {
  let errorCode: string | null = null;
  let errorMessage: string | null = null;
  const err = obj.error;

  if (err && typeof err === 'object' && !Array.isArray(err)) {
    const e = err as Record<string, unknown>;
    errorCode = asStringOrNull(e.code) ?? asStringOrNull(e.error_code);
    errorMessage =
      asStringOrNull(e.message) ?? asStringOrNull(e.error_msg) ?? asStringOrNull(e.error);
  } else if (typeof err === 'string' && err.length > 0) {
    errorMessage = err;
  }

  if (allowTopLevel && (err !== undefined || obj.type === 'error')) {
    if (errorCode === null) {
      errorCode = asStringOrNull(obj.code) ?? asStringOrNull(obj.error_code);
    }
    if (errorMessage === null) {
      errorMessage = asStringOrNull(obj.message) ?? asStringOrNull(obj.error_msg);
    }
  }

  return { errorCode, errorMessage };
}

function extractInputText(endpoint: string, body: Record<string, unknown> | null): string {
  if (!body) return '';

  if (endpoint === '/v1/audio/speech' || endpoint === '/v1/audio/voice/generations') {
    if (typeof body.input === 'string' && body.input.length > 0) return body.input;
    if (typeof body.text === 'string' && body.text.length > 0) return body.text;
    return '';
  }

  if (endpoint === '/v1/audio/speech/speakers') {
    if (!Array.isArray(body.segments)) return '';
    return body.segments
      .map((segment) => {
        if (!segment || typeof segment !== 'object') return '';
        const text = (segment as Record<string, unknown>).text;
        return typeof text === 'string' ? text : '';
      })
      .join('\n');
  }

  return '';
}

function extractMetadata(body: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!body) return null;
  const meta: Record<string, unknown> = {};
  const safeKeys = [
    'language',
    'stream',
    'stream_format',
    'delivery_method',
    'async',
    'create_voice',
    'sample_rate',
  ] as const;

  for (const key of safeKeys) {
    const value = body[key];
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      meta[key] = value;
    }
  }
  if (Array.isArray(body.speakers)) meta.speakerCount = body.speakers.length;
  if (Array.isArray(body.segments)) meta.segmentCount = body.segments.length;

  return Object.keys(meta).length > 0 ? meta : null;
}

async function parseRequest(
  c: Context,
  targetPath: string
): Promise<ParsedRequest> {
  const rawReq = c.req.raw;
  const method = rawReq.method.toUpperCase();
  const contentType = (rawReq.headers.get('content-type') ?? '').toLowerCase();
  const isJson = contentType.includes('application/json') || contentType.includes('+json');
  const isMultipart = contentType.includes('multipart/form-data');

  let rawBody: Uint8Array<ArrayBuffer> | null = null;
  if (method !== 'GET' && method !== 'HEAD') {
    try {
      rawBody = new Uint8Array(await rawReq.arrayBuffer());
    } catch {
      rawBody = new Uint8Array(0);
    }
  }
  const requestBytes = rawBody?.byteLength ?? 0;

  let jsonBody: Record<string, unknown> | null = null;
  if (isJson && rawBody && rawBody.byteLength > 0) {
    try {
      const parsed: unknown = JSON.parse(new TextDecoder().decode(rawBody));
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        jsonBody = parsed as Record<string, unknown>;
      }
    } catch {
      jsonBody = null;
    }
  }

  const model =
    typeof jsonBody?.model === 'string' && jsonBody.model.length > 0 ? jsonBody.model : null;
  const responseFormat =
    typeof jsonBody?.response_format === 'string' && jsonBody.response_format.length > 0
      ? jsonBody.response_format
      : null;

  let voiceId: string | null = null;
  if (typeof jsonBody?.voice_id === 'string' && jsonBody.voice_id.length > 0) {
    voiceId = jsonBody.voice_id;
  } else if (Array.isArray(jsonBody?.speakers)) {
    const firstSpeaker = jsonBody.speakers[0];
    if (firstSpeaker && typeof firstSpeaker === 'object') {
      const speakerVoiceId = (firstSpeaker as Record<string, unknown>).voice_id;
      if (typeof speakerVoiceId === 'string' && speakerVoiceId.length > 0) {
        voiceId = speakerVoiceId;
      }
    }
  }

  const inputText = extractInputText(targetPath, jsonBody);
  const estimatedInputChars = inputText.length;

  let mode: RequestMode;
  if (method === 'GET' || method === 'HEAD') {
    mode = 'query';
  } else if (isMultipart) {
    mode = 'multipart';
  } else {
    const body = jsonBody ?? {};
    if (body.async === true) {
      mode = 'async';
    } else if (body.stream === true && body.stream_format === 'sse') {
      mode = 'stream_sse';
    } else if (body.stream === true) {
      mode = 'stream_pcm';
    } else if (body.delivery_method === 'url') {
      mode = 'sync_url';
    } else if (AUDIO_ENDPOINTS.has(targetPath)) {
      mode = 'sync_audio';
    } else {
      mode = 'other';
    }
  }

  return {
    method,
    rawBody,
    requestBytes,
    mode,
    model,
    voiceId,
    responseFormat,
    inputText,
    estimatedInputChars,
    requestMeta: extractMetadata(jsonBody),
  };
}

function buildResponseHeaders(
  upstreamHeaders: Headers,
  logId: string,
  upstreamName: string
): Headers {
  const headers = new Headers();
  upstreamHeaders.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (RESPONSE_STRIP_HEADERS.has(lower)) return;
    headers.set(key, value);
  });
  headers.set('X-Moss-Proxy-Request-Id', logId);
  headers.set('X-Moss-Proxy-Upstream', upstreamName);
  return headers;
}

function isNoBodyStatus(method: string, status: number): boolean {
  return (
    method === 'HEAD' ||
    status === 101 ||
    status === 204 ||
    status === 205 ||
    status === 304
  );
}

function safeDecodeComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export async function forwardToMoss(
  c: Context,
  deps: ProxyDeps,
  opts: ForwardOptions
): Promise<Response> {
  const startedAt = Date.now();
  const logId = generateLogId();
  const targetPath = opts.targetPath.startsWith('/') ? opts.targetPath : `/${opts.targetPath}`;
  const queryString = normalizeQueryString(opts.queryString);
  const clientKey = opts.clientKey ?? null;

  let settings: ProxySettings;
  try {
    settings = await deps.settingsRepo.getSettings();
  } catch {
    settings = DEFAULT_SETTINGS;
  }

  const parsed = await parseRequest(c, targetPath);
  const {
    method,
    rawBody,
    requestBytes,
    mode,
    model,
    voiceId,
    responseFormat,
    inputText,
    estimatedInputChars,
    requestMeta,
  } = parsed;

  const buildLog = (overrides: Partial<RequestLogRecord> = {}): RequestLogRecord => {
    const record: RequestLogRecord = {
      id: logId,
      createdAt: startedAt,
      source: opts.source,
      clientKeyId: clientKey?.id ?? null,
      clientKeyName: clientKey?.name ?? null,
      clientIp: opts.clientIp,
      upstreamId: null,
      upstreamName: null,
      method,
      endpoint: targetPath,
      queryString: queryString || null,
      model,
      voiceId,
      mode,
      responseFormat,
      statusCode: 0,
      success: false,
      latencyMs: Math.max(0, Date.now() - startedAt),
      ttfbMs: null,
      inputCharacters: estimatedInputChars,
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      requestBytes,
      responseBytes: 0,
      taskId: null,
      inputPreview: settings.logInputText ? inputText.slice(0, 300) : null,
      requestMeta,
      errorCode: null,
      errorMessage: null,
    };
    return Object.assign(record, overrides);
  };

  const safeCall = async (fn: () => unknown): Promise<void> => {
    try {
      await fn();
    } catch (err) {
      console.error('[moss-proxy] Repository operation failed:', describeErrorMessage(err));
    }
  };

  const writeLog = async (record: RequestLogRecord): Promise<void> => {
    await safeCall(() => deps.logsRepo.insertLog(record));
  };

  const respondWithError = async (
    status: number,
    payload: { error: { message: string; type: string; code: string } },
    overrides: Partial<RequestLogRecord> = {}
  ): Promise<Response> => {
    const bytes = encoder.encode(JSON.stringify(payload));
    const headers = new Headers();
    headers.set('Content-Type', 'application/json; charset=utf-8');
    headers.set('X-Moss-Proxy-Request-Id', logId);
    if (typeof overrides.upstreamName === 'string' && overrides.upstreamName.length > 0) {
      headers.set('X-Moss-Proxy-Upstream', overrides.upstreamName);
    }

    await writeLog(
      buildLog({
        ...overrides,
        statusCode: status,
        success: false,
        latencyMs: Math.max(0, Date.now() - startedAt),
        responseBytes: bytes.byteLength,
        errorCode: payload.error.code,
        errorMessage: payload.error.message,
      })
    );

    return new Response(bytes, { status, headers });
  };

  if (clientKey) {
    await safeCall(() => deps.keysRepo.touchLastUsed(clientKey.id));
  }

  const allowedModels = clientKey?.allowedModels ?? [];
  if (
    clientKey &&
    Array.isArray(allowedModels) &&
    allowedModels.length > 0 &&
    model &&
    !allowedModels.includes(model)
  ) {
    return respondWithError(403, {
      error: {
        message: `Model '${model}' is not allowed for this API key`,
        type: 'permission_error',
        code: 'model_not_allowed',
      },
    });
  }

  let upstreams: UpstreamWithSecret[];
  try {
    upstreams = await deps.upstreamsRepo.getOrderedActiveUpstreams();
  } catch (err) {
    console.error('[moss-proxy] Failed to load upstreams:', describeErrorMessage(err));
    upstreams = [];
  }

  if (!upstreams || upstreams.length === 0) {
    return respondWithError(503, {
      error: {
        message:
          'No active upstream MOSS API key configured. Please add one in the Web Dashboard.',
        type: 'service_unavailable',
        code: 'no_upstream_configured',
      },
    });
  }

  const incomingHeaders = c.req.raw.headers;
  const baseForwardHeaders = new Headers();
  const connectionTokens = new Set(
    (incomingHeaders.get('connection') ?? '')
      .split(',')
      .map((token) => token.trim().toLowerCase())
      .filter((token) => token.length > 0)
  );

  incomingHeaders.forEach((value, key) => {
    const lower = key.toLowerCase();
    if (REQUEST_STRIP_HEADERS.has(lower) || connectionTokens.has(lower)) return;
    baseForwardHeaders.set(key, value);
  });

  if (targetPath === '/v1/audio/speech/speakers' && !incomingHeaders.get('platform')) {
    baseForwardHeaders.set('Platform', 'moss-platform');
  }

  const fetchFn = deps.fetchImpl ?? fetch;
  const hasRequestBody = method !== 'GET' && method !== 'HEAD' && rawBody !== null;

  let chosenUpstream: UpstreamWithSecret | null = null;
  let upstreamRes: Response | null = null;
  let lastUpstream: UpstreamWithSecret | null = null;
  let lastErrorMessage = 'Unknown upstream error';
  let lastErrorWasTimeout = false;

  for (let i = 0; i < upstreams.length; i += 1) {
    const upstream = upstreams[i];
    lastUpstream = upstream;
    const hasAnotherUpstream = i < upstreams.length - 1;
    const timeoutMs = resolveTimeoutMs(upstream.timeoutMs, settings.upstreamTimeoutMs);
    const targetUrl = buildUpstreamUrl(upstream.baseUrl, targetPath, queryString);
    const attemptHeaders = new Headers(baseForwardHeaders);
    attemptHeaders.set('Authorization', `Bearer ${upstream.apiKey}`);

    let res: Response;
    try {
      res = await fetchFn(targetUrl, {
        method,
        headers: attemptHeaders,
        body: hasRequestBody ? rawBody : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const timedOut = isTimeoutError(err);
      const message = describeFetchError(err, timeoutMs, timedOut);
      lastErrorWasTimeout = timedOut;
      lastErrorMessage = message;
      await safeCall(() =>
        deps.upstreamsRepo.recordUpstreamResult(upstream.id, false, message)
      );
      if (hasAnotherUpstream) continue;
      break;
    }

    if (isRetryableStatus(res.status) && hasAnotherUpstream) {
      lastErrorWasTimeout = false;
      lastErrorMessage = `HTTP ${res.status} from upstream ${upstream.name}`;
      try {
        await res.body?.cancel();
      } catch {
        // Ignore cancellation failures while failing over.
      }
      await safeCall(() =>
        deps.upstreamsRepo.recordUpstreamResult(upstream.id, false, `HTTP ${res.status}`)
      );
      continue;
    }

    chosenUpstream = upstream;
    upstreamRes = res;
    const upstreamHealthy = res.status < 500 && res.status !== 429;
    await safeCall(() =>
      deps.upstreamsRepo.recordUpstreamResult(
        upstream.id,
        upstreamHealthy,
        upstreamHealthy ? null : `HTTP ${res.status}`
      )
    );
    break;
  }

  if (!upstreamRes || !chosenUpstream) {
    const status = lastErrorWasTimeout ? 504 : 502;
    return respondWithError(
      status,
      {
        error: {
          message: `All upstream MOSS API keys failed. Last error: ${lastErrorMessage}`,
          type: 'upstream_error',
          code: lastErrorWasTimeout ? 'upstream_timeout' : 'upstream_unavailable',
        },
      },
      {
        upstreamId: lastUpstream?.id ?? null,
        upstreamName: lastUpstream?.name ?? null,
      }
    );
  }

  const upstream = chosenUpstream;
  const ttfbMs = Math.max(0, Date.now() - startedAt);
  const statusCode = upstreamRes.status;
  const statusText = upstreamRes.statusText;
  const responseContentType = (upstreamRes.headers.get('content-type') ?? '').toLowerCase();
  const responseHeaders = buildResponseHeaders(upstreamRes.headers, logId, upstream.name);
  const upstreamBody = upstreamRes.body;
  const noBody = isNoBodyStatus(method, statusCode);

  const isEventStream =
    responseContentType.includes('text/event-stream') ||
    (mode === 'stream_sse' &&
      !responseContentType.includes('application/json') &&
      !responseContentType.includes('+json'));
  const isJsonResponse =
    !isEventStream &&
    (responseContentType.includes('application/json') ||
      responseContentType.includes('+json'));

  if (isEventStream && upstreamBody && !noBody) {
    let responseBytes = 0;
    let sseUsage: MossUsage = {};
    let sseErrorCode: string | null = null;
    let sseErrorMessage: string | null = null;
    let finalized = false;
    let buffer = '';
    const sseDecoder = new TextDecoder('utf-8');

    const processLine = (rawLine: string): void => {
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      if (!line.startsWith('data:')) return;
      const payload = line.slice(5).trim();
      if (!payload || payload === '[DONE]') return;

      let parsedEvent: unknown;
      try {
        parsedEvent = JSON.parse(payload);
      } catch {
        return;
      }
      if (!parsedEvent || typeof parsedEvent !== 'object' || Array.isArray(parsedEvent)) return;
      const evt = parsedEvent as Record<string, unknown>;
      const eventType = typeof evt.type === 'string' ? evt.type : '';

      if (eventType === 'error' || evt.error !== undefined) {
        const errFields = parseErrorObject(evt, true);
        if (errFields.errorCode !== null) sseErrorCode = errFields.errorCode;
        if (errFields.errorMessage !== null) sseErrorMessage = errFields.errorMessage;
      }

      if (
        eventType === 'speech.audio.done' ||
        eventType === 'speech.created' ||
        eventType === 'speech.audio.delta' ||
        evt.usage !== undefined
      ) {
        mergeUsage(sseUsage, extractUsageObject(evt.usage));
      }
    };

    const finalizeSse = async (streamError?: unknown): Promise<void> => {
      if (finalized) return;
      finalized = true;
      const streamErrorMessage = streamError ? describeErrorMessage(streamError) : null;
      const record = buildLog({
        upstreamId: upstream.id,
        upstreamName: upstream.name,
        statusCode,
        success: statusCode >= 200 && statusCode < 300 && !streamError,
        latencyMs: Math.max(0, Date.now() - startedAt),
        ttfbMs,
        inputCharacters: sseUsage.input_characters ?? estimatedInputChars,
        promptTokens: sseUsage.prompt_tokens ?? 0,
        completionTokens: sseUsage.completion_tokens ?? 0,
        totalTokens: sseUsage.total_tokens ?? 0,
        responseBytes,
        errorCode: sseErrorCode ?? (streamError ? 'upstream_stream_error' : null),
        errorMessage: sseErrorMessage ?? streamErrorMessage,
      });
      await writeLog(record);
    };

    const transform = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        responseBytes += chunk.byteLength;
        controller.enqueue(chunk);
        try {
          buffer += sseDecoder.decode(chunk, { stream: true });
          let newlineIndex = buffer.indexOf('\n');
          while (newlineIndex !== -1) {
            const line = buffer.slice(0, newlineIndex);
            buffer = buffer.slice(newlineIndex + 1);
            processLine(line);
            newlineIndex = buffer.indexOf('\n');
          }
        } catch {
          // Never break the proxy stream because of best-effort SSE parsing.
        }
      },
      async flush() {
        try {
          buffer += sseDecoder.decode();
          if (buffer.length > 0) {
            const remainingLines = buffer.split('\n');
            buffer = '';
            for (const line of remainingLines) processLine(line);
          }
        } catch {
          // Ignore decoder errors at end of stream.
        }
        await finalizeSse();
      },
    });

    void upstreamBody.pipeTo(transform.writable).catch((err) => {
      void finalizeSse(err);
    });

    return new Response(transform.readable, {
      status: statusCode,
      statusText,
      headers: responseHeaders,
    });
  }

  if (!isJsonResponse && upstreamBody && !noBody) {
    let responseBytes = 0;
    let finalized = false;

    const finalizeRaw = async (streamError?: unknown): Promise<void> => {
      if (finalized) return;
      finalized = true;
      const streamErrorMessage = streamError ? describeErrorMessage(streamError) : null;
      const record = buildLog({
        upstreamId: upstream.id,
        upstreamName: upstream.name,
        statusCode,
        success: statusCode >= 200 && statusCode < 300 && !streamError,
        latencyMs: Math.max(0, Date.now() - startedAt),
        ttfbMs,
        inputCharacters: estimatedInputChars,
        responseBytes,
        errorCode: streamError ? 'upstream_stream_error' : null,
        errorMessage: streamErrorMessage,
      });
      await writeLog(record);
    };

    const transform = new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        responseBytes += chunk.byteLength;
        controller.enqueue(chunk);
      },
      async flush() {
        await finalizeRaw();
      },
    });

    void upstreamBody.pipeTo(transform.writable).catch((err) => {
      void finalizeRaw(err);
    });

    return new Response(transform.readable, {
      status: statusCode,
      statusText,
      headers: responseHeaders,
    });
  }

  if (upstreamBody && noBody) {
    try {
      await upstreamBody.cancel();
    } catch {
      // Ignore cancellation failures for no-body responses.
    }
  }

  if (!isJsonResponse || !upstreamBody || noBody) {
    const success = statusCode >= 200 && statusCode < 300;
    await writeLog(
      buildLog({
        upstreamId: upstream.id,
        upstreamName: upstream.name,
        statusCode,
        success,
        latencyMs: Math.max(0, Date.now() - startedAt),
        ttfbMs,
        inputCharacters: estimatedInputChars,
        responseBytes: 0,
      })
    );
    return new Response(null, { status: statusCode, statusText, headers: responseHeaders });
  }

  let responseBytes = 0;
  let responseBody: Uint8Array<ArrayBuffer> | null = null;
  try {
    const buffer = await upstreamRes.arrayBuffer();
    responseBody = new Uint8Array(buffer);
    responseBytes = responseBody.byteLength;
  } catch (err) {
    return respondWithError(
      502,
      {
        error: {
          message: `Failed to read upstream response: ${describeErrorMessage(err)}`,
          type: 'upstream_error',
          code: 'upstream_response_read_failed',
        },
      },
      {
        upstreamId: upstream.id,
        upstreamName: upstream.name,
        ttfbMs,
      }
    );
  }

  let parsedJson: Record<string, unknown> | null = null;
  if (responseBytes > 0) {
    try {
      const decoded: unknown = JSON.parse(new TextDecoder().decode(responseBody));
      if (decoded && typeof decoded === 'object' && !Array.isArray(decoded)) {
        parsedJson = decoded as Record<string, unknown>;
      }
    } catch {
      parsedJson = null;
    }
  }

  let taskId: string | null = null;
  let usage: MossUsage | undefined;
  let errorCode: string | null = null;
  let errorMessage: string | null = null;

  const taskMatch = method === 'GET' ? targetPath.match(/^\/v1\/audio\/tasks\/([^/]+)$/) : null;

  if (parsedJson) {
    usage = extractUsageObject(parsedJson.usage);
    const errFields = parseErrorObject(parsedJson, false);
    errorCode = errFields.errorCode;
    errorMessage = errFields.errorMessage;

    const responseStatus = typeof parsedJson.status === 'string' ? parsedJson.status : null;
    const responseId = typeof parsedJson.id === 'string' && parsedJson.id.length > 0
      ? parsedJson.id
      : null;

    if (
      responseId &&
      (mode === 'async' || responseStatus === 'PENDING' || responseStatus === 'PROCESSING')
    ) {
      taskId = responseId;
    }

    if (taskMatch) {
      const urlTaskId = safeDecodeComponent(taskMatch[1]);
      taskId = responseId ?? urlTaskId;
      if (responseStatus === 'SUCCESS' || responseStatus === 'FAILED') {
        const updateTaskId = responseId ?? urlTaskId;
        await safeCall(() =>
          deps.logsRepo.updateLogByTaskId(updateTaskId, {
            usage,
            status: responseStatus,
            errorCode,
            errorMessage,
          })
        );
      }
    }
  }

  const success = statusCode >= 200 && statusCode < 300;
  await writeLog(
    buildLog({
      upstreamId: upstream.id,
      upstreamName: upstream.name,
      statusCode,
      success,
      latencyMs: Math.max(0, Date.now() - startedAt),
      ttfbMs,
      inputCharacters: usage?.input_characters ?? estimatedInputChars,
      promptTokens: usage?.prompt_tokens ?? 0,
      completionTokens: usage?.completion_tokens ?? 0,
      totalTokens: usage?.total_tokens ?? 0,
      responseBytes,
      taskId,
      errorCode,
      errorMessage,
    })
  );

  return new Response(responseBody, {
    status: statusCode,
    statusText,
    headers: responseHeaders,
  });
}

export function createProxyRoutes(deps: ProxyDeps): Hono<{ Variables: AppVariables }> {
  const app = new Hono<{ Variables: AppVariables }>();

  app.all('*', async (c) => {
    const url = new URL(c.req.url);
    const setClientIp = c.get('clientIp');
    const clientIp =
      typeof setClientIp === 'string' && setClientIp.trim().length > 0
        ? setClientIp
        : getClientIp(c);
    const clientKey = c.get('clientKey') ?? null;

    return forwardToMoss(c, deps, {
      source: 'proxy',
      targetPath: url.pathname,
      queryString: url.search.slice(1),
      clientKey,
      clientIp,
    });
  });

  return app;
}
