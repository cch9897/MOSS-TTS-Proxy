import type {
  AuthSessionStatus,
  ClientKeyRecord,
  CreateClientKeyInput,
  CreateClientKeyResponse,
  CreateUpstreamInput,
  MossAudioTaskResponse,
  MossUsage,
  MossVoiceListResponse,
  OverviewStats,
  PaginatedLogsResponse,
  ProxySettings,
  RequestLogQuery,
  RequestLogRecord,
  StatsBreakdown,
  StatsRange,
  SystemInfo,
  TimeSeriesPoint,
  UpdateClientKeyInput,
  UpdateUpstreamInput,
  UpstreamRecord,
  UpstreamTestResult,
} from '@shared/types';
import { pcmToWavBlob } from './format';

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;

  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function parseError(res: Response): Promise<ApiError> {
  const text = await res.text().catch(() => '');
  try {
    const json = JSON.parse(text);
    const msg = json?.error?.message || json?.message || `HTTP ${res.status}`;
    const code = json?.error?.code || json?.code;
    return new ApiError(msg, res.status, code, json);
  } catch {
    return new ApiError(text || `HTTP ${res.status}`, res.status);
  }
}

async function apiJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: {
      ...(init?.body && !(init.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
      ...(init?.headers || {}),
    },
  });
  if (!res.ok) {
    throw await parseError(res);
  }
  return (await res.json()) as T;
}

export interface SpeechResult {
  audioUrl?: string;
  audioBlob?: Blob;
  remoteUrl?: string;
  contentType: string;
  format: string;
  latencyMs: number;
  ttfbMs?: number;
  usage?: MossUsage;
  taskId?: string;
  status?: string;
  voiceId?: string;
  rawJson?: Record<string, unknown>;
}

export const api = {
  // Auth
  getSession: () => apiJson<AuthSessionStatus>('/api/admin/auth/session'),
  login: (password: string) =>
    apiJson<{ ok: boolean }>('/api/admin/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  logout: () =>
    apiJson<{ ok: boolean }>('/api/admin/auth/logout', { method: 'POST' }),
  changePassword: (currentPassword: string, newPassword: string) =>
    apiJson<{ ok: boolean }>('/api/admin/auth/password', {
      method: 'PUT',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  // Stats
  getOverview: (range: StatsRange = '24h') =>
    apiJson<OverviewStats>(`/api/admin/stats/overview?range=${encodeURIComponent(range)}`),
  getTimeSeries: (range: StatsRange = '24h') =>
    apiJson<{ points: TimeSeriesPoint[] }>(`/api/admin/stats/timeseries?range=${encodeURIComponent(range)}`),
  getBreakdown: (range: StatsRange = '24h') =>
    apiJson<StatsBreakdown>(`/api/admin/stats/breakdown?range=${encodeURIComponent(range)}`),
  getSystemInfo: () => apiJson<SystemInfo>('/api/admin/stats/system'),

  // Logs
  getLogs: (query: RequestLogQuery = {}) => {
    const params = new URLSearchParams();
    Object.entries(query).forEach(([k, v]) => {
      if (v !== undefined && v !== '' && v !== 'all') params.set(k, String(v));
    });
    return apiJson<PaginatedLogsResponse>(`/api/admin/logs?${params.toString()}`);
  },
  getLogDetail: (id: string) => apiJson<RequestLogRecord>(`/api/admin/logs/${encodeURIComponent(id)}`),
  cleanupLogs: (olderThanDays: number) =>
    apiJson<{ deleted: number }>('/api/admin/logs/cleanup', {
      method: 'POST',
      body: JSON.stringify({ olderThanDays }),
    }),
  getLogsExportUrl: (format: 'json' | 'csv', query: RequestLogQuery = {}) => {
    const params = new URLSearchParams({ format });
    Object.entries(query).forEach(([k, v]) => {
      if (v !== undefined && v !== '' && v !== 'all') params.set(k, String(v));
    });
    return `/api/admin/logs/export?${params.toString()}`;
  },

  // Client API Keys
  listKeys: () => apiJson<{ items: ClientKeyRecord[] }>('/api/admin/keys'),
  createKey: (input: CreateClientKeyInput) =>
    apiJson<CreateClientKeyResponse>('/api/admin/keys', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateKey: (id: string, input: UpdateClientKeyInput) =>
    apiJson<ClientKeyRecord>(`/api/admin/keys/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  deleteKey: (id: string) =>
    apiJson<{ ok: boolean }>(`/api/admin/keys/${encodeURIComponent(id)}`, { method: 'DELETE' }),

  // Upstreams
  listUpstreams: () => apiJson<{ items: UpstreamRecord[] }>('/api/admin/upstreams'),
  createUpstream: (input: CreateUpstreamInput) =>
    apiJson<UpstreamRecord>('/api/admin/upstreams', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateUpstream: (id: string, input: UpdateUpstreamInput) =>
    apiJson<UpstreamRecord>(`/api/admin/upstreams/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(input),
    }),
  deleteUpstream: (id: string) =>
    apiJson<{ ok: boolean }>(`/api/admin/upstreams/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  testUpstream: (id: string) =>
    apiJson<UpstreamTestResult>(`/api/admin/upstreams/${encodeURIComponent(id)}/test`, {
      method: 'POST',
    }),

  // Settings
  getSettings: () => apiJson<ProxySettings>('/api/admin/settings'),
  updateSettings: (patch: Partial<ProxySettings>) =>
    apiJson<ProxySettings>('/api/admin/settings', {
      method: 'PUT',
      body: JSON.stringify(patch),
    }),

  // Playground proxied endpoints (runs server-side using configured upstream pool)
  playgroundModels: () => apiJson<{ object: string; data: Array<{ id: string; owned_by?: string }> }>('/api/admin/playground/models'),

  playgroundPublicVoices: (params: URLSearchParams) =>
    apiJson<MossVoiceListResponse>(`/api/admin/playground/voices/public?${params.toString()}`),

  playgroundPrivateVoices: (params: URLSearchParams) =>
    apiJson<MossVoiceListResponse>(`/api/admin/playground/voices/private?${params.toString()}`),

  playgroundRegisterVoice: (name: string, file: File) => {
    const form = new FormData();
    if (name.trim()) form.append('name', name.trim());
    form.append('audio_sample', file, file.name || 'sample.wav');
    return apiJson<{ id: string; object: string; name: string; created_at: number }>(
      '/api/admin/playground/voices',
      { method: 'POST', body: form }
    );
  },

  playgroundTaskStatus: (taskId: string) =>
    apiJson<MossAudioTaskResponse>(`/api/admin/playground/tasks/${encodeURIComponent(taskId)}`),

  playgroundVoiceDesign: async (payload: Record<string, unknown>): Promise<SpeechResult> => {
    const started = performance.now();
    const res = await fetch('/api/admin/playground/voice/generations', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const ttfbMs = Math.round(performance.now() - started);
    if (!res.ok) throw await parseError(res);

    const ct = res.headers.get('content-type') || 'application/octet-stream';
    if (ct.includes('application/json')) {
      const json = await res.json();
      const latencyMs = Math.round(performance.now() - started);
      return {
        remoteUrl: json.url,
        audioUrl: json.url,
        contentType: json.content_type || 'audio/wav',
        format: json.response_format || String(payload.response_format || 'wav'),
        latencyMs,
        ttfbMs,
        usage: json.usage,
        taskId: json.id,
        status: json.status,
        voiceId: json.voice_id,
        rawJson: json,
      };
    }

    const blob = await res.blob();
    const latencyMs = Math.round(performance.now() - started);
    return {
      audioBlob: blob,
      audioUrl: URL.createObjectURL(blob),
      contentType: ct,
      format: String(payload.response_format || 'wav'),
      latencyMs,
      ttfbMs,
    };
  },

  playgroundSpeakers: async (payload: Record<string, unknown>): Promise<SpeechResult> => {
    const started = performance.now();
    const res = await fetch('/api/admin/playground/speech/speakers', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const ttfbMs = Math.round(performance.now() - started);
    if (!res.ok) throw await parseError(res);

    const ct = res.headers.get('content-type') || 'application/octet-stream';
    if (ct.includes('application/json')) {
      const json = await res.json();
      const latencyMs = Math.round(performance.now() - started);
      return {
        remoteUrl: json.url,
        audioUrl: json.url,
        contentType: json.content_type || 'audio/mpeg',
        format: json.response_format || String(payload.response_format || 'mp3'),
        latencyMs,
        ttfbMs,
        usage: json.usage,
        taskId: json.id,
        status: json.status,
        rawJson: json,
      };
    }

    const blob = await res.blob();
    const latencyMs = Math.round(performance.now() - started);
    return {
      audioBlob: blob,
      audioUrl: URL.createObjectURL(blob),
      contentType: ct,
      format: String(payload.response_format || 'mp3'),
      latencyMs,
      ttfbMs,
    };
  },

  playgroundSpeech: async (
    payload: Record<string, unknown>,
    onProgress?: (info: { chunks: number; bytes: number; ttfbMs?: number; usage?: MossUsage }) => void
  ): Promise<SpeechResult> => {
    const started = performance.now();
    const isStreamSse = payload.stream === true && payload.stream_format === 'sse';
    const isStreamPcm = payload.stream === true && payload.stream_format !== 'sse';

    const res = await fetch('/api/admin/playground/speech', {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        ...(isStreamSse ? { Accept: 'text/event-stream' } : {}),
      },
      body: JSON.stringify(payload),
    });
    const ttfbMs = Math.round(performance.now() - started);
    if (!res.ok) throw await parseError(res);

    const ct = res.headers.get('content-type') || 'application/octet-stream';

    // Handle SSE stream (audio deltas in base64 + final usage event)
    if (ct.includes('text/event-stream') && res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      const audioParts: Uint8Array[] = [];
      let totalBytes = 0;
      let chunks = 0;
      let usage: MossUsage | undefined;
      let sampleRate = Number(res.headers.get('x-audio-sample-rate') || '24000') || 24000;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split(/\r?\n/);
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const dataStr = trimmed.slice(5).trim();
          if (!dataStr || dataStr === '[DONE]') continue;
          try {
            const evt = JSON.parse(dataStr);
            if (evt.sample_rate && Number.isFinite(Number(evt.sample_rate))) {
              sampleRate = Number(evt.sample_rate);
            }
            if (evt.usage) {
              usage = { ...(usage || {}), ...evt.usage };
            }
            const b64 = evt.audio || evt.delta || evt.audio_chunk;
            if (typeof b64 === 'string' && b64.length > 0) {
              const bin = atob(b64);
              const bytes = new Uint8Array(bin.length);
              for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
              audioParts.push(bytes);
              totalBytes += bytes.byteLength;
              chunks++;
              onProgress?.({ chunks, bytes: totalBytes, ttfbMs, usage });
            }
          } catch {
            // Ignore non-JSON SSE keepalive/comment lines
          }
        }
      }

      const merged = new Uint8Array(totalBytes);
      let offset = 0;
      for (const part of audioParts) {
        merged.set(part, offset);
        offset += part.byteLength;
      }
      const wavBlob = pcmToWavBlob(merged, sampleRate, 1, 16);
      return {
        audioBlob: wavBlob,
        audioUrl: URL.createObjectURL(wavBlob),
        contentType: 'audio/wav',
        format: 'wav',
        latencyMs: Math.round(performance.now() - started),
        ttfbMs,
        usage,
      };
    }

    // Handle raw PCM stream -> wrap into playable WAV
    if (isStreamPcm && res.body) {
      const reader = res.body.getReader();
      const parts: Uint8Array[] = [];
      let totalBytes = 0;
      let chunks = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          parts.push(value);
          totalBytes += value.byteLength;
          chunks++;
          onProgress?.({ chunks, bytes: totalBytes, ttfbMs });
        }
      }
      const merged = new Uint8Array(totalBytes);
      let offset = 0;
      for (const p of parts) {
        merged.set(p, offset);
        offset += p.byteLength;
      }
      const sampleRate = Number(res.headers.get('x-audio-sample-rate') || '24000') || 24000;
      const wavBlob = pcmToWavBlob(merged, sampleRate, 1, 16);
      return {
        audioBlob: wavBlob,
        audioUrl: URL.createObjectURL(wavBlob),
        contentType: 'audio/wav',
        format: 'wav',
        latencyMs: Math.round(performance.now() - started),
        ttfbMs,
      };
    }

    // Handle JSON (sync_url or async task)
    if (ct.includes('application/json')) {
      const json = await res.json();
      return {
        remoteUrl: json.url,
        audioUrl: json.url,
        contentType: json.content_type || 'audio/mpeg',
        format: json.response_format || String(payload.response_format || 'mp3'),
        latencyMs: Math.round(performance.now() - started),
        ttfbMs,
        usage: json.usage,
        taskId: json.id,
        status: json.status,
        rawJson: json,
      };
    }

    // Direct audio binary
    const blob = await res.blob();
    return {
      audioBlob: blob,
      audioUrl: URL.createObjectURL(blob),
      contentType: ct,
      format: String(payload.response_format || 'mp3'),
      latencyMs: Math.round(performance.now() - started),
      ttfbMs,
    };
  },
};
