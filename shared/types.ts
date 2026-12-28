// Shared types between MOSS-TTS-Proxy server and Web Dashboard

export type RequestMode =
  | 'sync_audio'
  | 'sync_url'
  | 'stream_pcm'
  | 'stream_sse'
  | 'async'
  | 'multipart'
  | 'query'
  | 'other';

export type RequestSource = 'proxy' | 'playground';

export interface MossUsage {
  input_characters?: number;
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  seconds?: number;
  input_audio_seconds?: number;
}

export interface ClientKeyRecord {
  id: string;
  name: string;
  keyPrefix: string;
  enabled: boolean;
  rpmLimit: number;          // 0 = unlimited
  dailyRequestLimit: number; // 0 = unlimited
  dailyCharLimit: number;    // 0 = unlimited
  allowedModels: string[];   // empty = all models allowed
  notes: string;
  createdAt: number;         // unix ms
  updatedAt: number;         // unix ms
  lastUsedAt: number | null;
  // Computed usage aggregates returned by list endpoints
  totalRequests?: number;
  totalCharacters?: number;
  totalTokens?: number;
  todayRequests?: number;
  todayCharacters?: number;
}

export interface CreateClientKeyInput {
  name: string;
  rpmLimit?: number;
  dailyRequestLimit?: number;
  dailyCharLimit?: number;
  allowedModels?: string[];
  notes?: string;
}

export interface UpdateClientKeyInput {
  name?: string;
  enabled?: boolean;
  rpmLimit?: number;
  dailyRequestLimit?: number;
  dailyCharLimit?: number;
  allowedModels?: string[];
  notes?: string;
}

export interface CreateClientKeyResponse {
  key: ClientKeyRecord;
  rawKey: string; // Shown once upon creation
}

export interface UpstreamRecord {
  id: string;
  name: string;
  baseUrl: string;
  apiKeyMasked: string;
  enabled: boolean;
  priority: number; // Lower number = higher priority; equal priorities round-robin
  weight: number;
  timeoutMs: number;
  notes: string;
  lastStatus: 'unknown' | 'healthy' | 'degraded' | 'error';
  lastError: string | null;
  lastCheckedAt: number | null;
  totalRequests: number;
  failedRequests: number;
  createdAt: number;
  updatedAt: number;
}

export interface CreateUpstreamInput {
  name: string;
  baseUrl?: string;
  apiKey: string;
  enabled?: boolean;
  priority?: number;
  weight?: number;
  timeoutMs?: number;
  notes?: string;
}

export interface UpdateUpstreamInput {
  name?: string;
  baseUrl?: string;
  apiKey?: string; // Optional on update; only replace if provided & non-empty
  enabled?: boolean;
  priority?: number;
  weight?: number;
  timeoutMs?: number;
  notes?: string;
}

export interface UpstreamTestResult {
  ok: boolean;
  statusCode: number;
  latencyMs: number;
  modelsCount?: number;
  models?: string[];
  error?: string;
}

export interface RequestLogRecord {
  id: string;
  createdAt: number; // unix ms
  source: RequestSource;
  clientKeyId: string | null;
  clientKeyName: string | null;
  clientIp: string;
  upstreamId: string | null;
  upstreamName: string | null;
  method: string;
  endpoint: string;
  queryString: string | null;
  model: string | null;
  voiceId: string | null;
  mode: RequestMode;
  responseFormat: string | null;
  statusCode: number;
  success: boolean;
  latencyMs: number;
  ttfbMs: number | null;
  inputCharacters: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  requestBytes: number;
  responseBytes: number;
  taskId: string | null;
  inputPreview: string | null;
  requestMeta: Record<string, unknown> | null;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface RequestLogQuery {
  page?: number;
  pageSize?: number;
  search?: string;
  status?: 'all' | 'success' | 'error';
  source?: 'all' | RequestSource;
  model?: string;
  endpoint?: string;
  clientKeyId?: string;
  from?: number; // unix ms
  to?: number;   // unix ms
}

export interface PaginatedLogsResponse {
  items: RequestLogRecord[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export type StatsRange = '24h' | '7d' | '30d' | 'all';

export interface OverviewStats {
  range: StatsRange;
  totalRequests: number;
  successRequests: number;
  errorRequests: number;
  successRate: number;
  avgLatencyMs: number;
  p95LatencyMs: number;
  avgTtfbMs: number;
  totalInputCharacters: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  totalResponseBytes: number;
  activeClientKeys: number;
  totalClientKeys: number;
  healthyUpstreams: number;
  totalUpstreams: number;
  requestsLastHour: number;
}

export interface TimeSeriesPoint {
  bucket: string;       // ISO or formatted label
  timestamp: number;    // unix ms
  requests: number;
  successRequests: number;
  errorRequests: number;
  inputCharacters: number;
  totalTokens: number;
  avgLatencyMs: number;
}

export interface BreakdownItem {
  key: string;
  label: string;
  requests: number;
  successRequests: number;
  errorRequests: number;
  inputCharacters: number;
  totalTokens: number;
  avgLatencyMs: number;
}

export interface StatsBreakdown {
  byModel: BreakdownItem[];
  byEndpoint: BreakdownItem[];
  byClientKey: BreakdownItem[];
  byStatus: Array<{ statusCode: number; count: number }>;
  byMode: BreakdownItem[];
}

export interface ProxySettings {
  defaultUpstreamBaseUrl: string;
  requireClientKey: boolean;
  ipAllowlist: string; // comma-separated IPs/CIDRs
  upstreamTimeoutMs: number;
  logInputText: boolean;
  logRetentionDays: number;
  adminAuthEnabled: boolean;
  corsOrigins: string; // '*' or comma-separated origins
}

export interface SystemInfo {
  version: string;
  nodeVersion: string;
  uptimeSec: number;
  host: string;
  port: number;
  intranetUrls: string[];
  databasePath: string;
  databaseSizeBytes: number;
  totalLogsCount: number;
}

export interface AuthSessionStatus {
  authenticated: boolean;
  authEnabled: boolean;
}

// MOSS Voice structures matching https://platform.moss.cn/docs/reference/voices-public & voices-private
export interface MossVoiceTag {
  taxonomy_key: string;
  tag_key: string;
  label: string;
  label_zh?: string;
  label_en?: string;
}

export interface MossVoiceDisplayAssets {
  cover_image_url?: string;
  audio_sample_url?: string;
  preview_audio_url?: string;
  expires_at?: string;
}

export interface MossVoice {
  id: string;
  object: string;
  name: string;
  created_at?: number;
  voice_id?: string;
  voice_name?: string;
  description?: string;
  language?: string;
  accent?: string;
  gender?: string;
  age_range?: string;
  tone?: string;
  status?: string;
  visibility?: string;
  review_status?: string;
  tags?: string[];
  voice_tags?: MossVoiceTag[];
  characteristics?: {
    language?: string;
    accent?: string;
    gender?: string;
    age_range?: string;
    tone?: string;
  };
  cover_image_url?: string;
  audio_sample_url?: string;
  preview_audio_url?: string;
  display_assets?: MossVoiceDisplayAssets;
}

export interface MossVoiceListResponse {
  object: 'list';
  data: MossVoice[];
  first_id?: string;
  last_id?: string;
  has_more: boolean;
  next_cursor?: string;
}

export interface MossAudioTaskResponse {
  id: string;
  object: string;
  status: 'PENDING' | 'PROCESSING' | 'SUCCESS' | 'FAILED' | string;
  created_at?: number;
  updated_at?: number;
  url?: string;
  response_format?: string;
  content_type?: string;
  voice_id?: string;
  retry_after?: number;
  usage?: MossUsage;
  error?: {
    code?: string;
    message?: string;
    error_code?: number | string;
    error_msg?: string;
  };
}
