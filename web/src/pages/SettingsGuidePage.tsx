import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type FormEvent, type ReactNode } from 'react';
import {
  AlertTriangle,
  AudioLines,
  BookOpen,
  Check,
  Clock,
  Copy,
  Cpu,
  Database,
  Eye,
  EyeOff,
  FileText,
  Globe,
  HardDrive,
  Info,
  Loader2,
  Lock,
  Mic,
  Network,
  RefreshCw,
  Save,
  Server,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import type { ProxySettings, SystemInfo } from '@shared/types';
import { api } from '@web/lib/api';
import { formatBytes, formatNumber, formatUptime } from '@web/lib/format';

type NoticeType = 'success' | 'error' | 'info';
type NotifyFn = (type: NoticeType, msg: string) => void;

interface SettingsGuidePageProps {
  onNotify?: NotifyFn;
  onAuthChanged?: () => void;
}

const INPUT_CLASS =
  'w-full rounded-xl border border-slate-700/80 bg-slate-950/70 px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 outline-none transition focus:border-sky-500 focus:ring-2 focus:ring-sky-500/20 disabled:cursor-not-allowed disabled:opacity-50';

const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-sky-500 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-50';

const BTN_SECONDARY =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800/60 px-4 py-2.5 text-sm font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-50';

function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return '请求失败，请稍后重试';
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy fallback.
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function getWindowOrigin(): string {
  if (typeof window !== 'undefined' && window.location.origin) return window.location.origin;
  return 'http://127.0.0.1:8787';
}

function isLoopbackUrl(url: string): boolean {
  try {
    const hostname = new URL(url).hostname;
    return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '::1' || hostname === '[::1]';
  } catch {
    return false;
  }
}

function collectBaseUrls(info: SystemInfo | null): string[] {
  const urls = (info?.intranetUrls ?? []).filter(Boolean);
  const origin = getWindowOrigin();
  if (urls.length === 0) return [origin];
  if (urls.includes(origin)) return urls;
  return [...urls, origin];
}

function pickDefaultBaseUrl(urls: string[]): string {
  return urls.find((url) => !isLoopbackUrl(url)) ?? urls[0] ?? getWindowOrigin();
}

type SnippetLang = 'curl' | 'python' | 'typescript';

const LANG_META: Array<{ id: SnippetLang; label: string }> = [
  { id: 'curl', label: 'cURL' },
  { id: 'python', label: 'Python' },
  { id: 'typescript', label: 'TypeScript' },
];

interface SnippetScenario {
  id: string;
  title: string;
  method: 'POST' | 'GET';
  endpoint: string;
  description: string;
  icon: ComponentType<{ className?: string }>;
  snippets: Record<SnippetLang, string>;
}

function buildScenarios(rawBaseUrl: string): SnippetScenario[] {
  const baseUrl = rawBaseUrl.replace(/\/+$/, '');
  const sampleVoiceId = '94aa4989-c7e9-5007-ae42-ab401823e6c9';
  const speakerVoiceA = '7e5020e3-b88e-4271-a996-2908a182dd32';
  const speakerVoiceB = '2925f9ce-75af-4354-8757-b52c3e541e8c';

  return [
    {
      id: 'speech',
      title: '单人语音合成',
      method: 'POST',
      endpoint: '/v1/audio/speech',
      description: '使用 voice_id 将文本合成为单人语音，支持同步音频、URL 或异步任务。',
      icon: Mic,
      snippets: {
        curl: `curl -X POST "${baseUrl}/v1/audio/speech" \\
  -H "Authorization: Bearer $MOSS_PROXY_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "moss-tts-2.0-flash-preview",
    "input": "欢迎使用内网 MOSS-TTS 代理。[pause 0.8s]现在开始生成语音。",
    "voice_id": "${sampleVoiceId}",
    "response_format": "mp3",
    "delivery_method": "url"
  }'`,
        python: `import os
import requests

response = requests.post(
    f"${baseUrl}/v1/audio/speech",
    headers={
        "Authorization": f"Bearer {os.environ['MOSS_PROXY_KEY']}",
        "Content-Type": "application/json",
    },
    json={
        "model": "moss-tts-2.0-flash-preview",
        "input": "欢迎使用内网 MOSS-TTS 代理。[pause 0.8s]现在开始生成语音。",
        "voice_id": "${sampleVoiceId}",
        "response_format": "mp3",
        "delivery_method": "url",
    },
    timeout=180,
)
response.raise_for_status()
print(response.json())`,
        typescript: `const BASE_URL = '${baseUrl}'
const API_KEY = process.env.MOSS_PROXY_KEY ?? ''

const res = await fetch(BASE_URL + '/v1/audio/speech', {
  method: 'POST',
  headers: {
    Authorization: 'Bearer ' + API_KEY,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    model: 'moss-tts-2.0-flash-preview',
    input: '欢迎使用内网 MOSS-TTS 代理。[pause 0.8s]现在开始生成语音。',
    voice_id: '${sampleVoiceId}',
    response_format: 'mp3',
    delivery_method: 'url',
  }),
})
if (!res.ok) throw new Error('HTTP ' + res.status + ': ' + (await res.text()))
console.log(await res.json())`,
      },
    },
    {
      id: 'speech-sse',
      title: 'SSE 流式语音合成',
      method: 'POST',
      endpoint: '/v1/audio/speech',
      description: '传入 stream: true 与 stream_format: "sse"，以 text/event-stream 接收音频增量事件。',
      icon: AudioLines,
      snippets: {
        curl: `curl -N -X POST "${baseUrl}/v1/audio/speech" \\
  -H "Authorization: Bearer $MOSS_PROXY_KEY" \\
  -H "Content-Type: application/json" \\
  -H "Accept: text/event-stream" \\
  -d '{
    "model": "moss-tts-2.0-pro-preview",
    "input": "欢迎使用内网 MOSS-TTS 代理。",
    "language": "Chinese",
    "voice_id": "${sampleVoiceId}",
    "stream": true,
    "response_format": "pcm",
    "stream_format": "sse"
  }'`,
        python: `import os
import requests

with requests.post(
    f"${baseUrl}/v1/audio/speech",
    headers={
        "Authorization": f"Bearer {os.environ['MOSS_PROXY_KEY']}",
        "Content-Type": "application/json",
        "Accept": "text/event-stream",
    },
    json={
        "model": "moss-tts-2.0-pro-preview",
        "input": "欢迎使用内网 MOSS-TTS 代理。",
        "language": "Chinese",
        "voice_id": "${sampleVoiceId}",
        "stream": True,
        "response_format": "pcm",
        "stream_format": "sse",
    },
    stream=True,
    timeout=180,
) as response:
    response.raise_for_status()
    for line in response.iter_lines(decode_unicode=True):
        if not line:
            continue
        if line.startswith("data:"):
            print(line[5:].strip())`,
        typescript: `const BASE_URL = '${baseUrl}'
const API_KEY = process.env.MOSS_PROXY_KEY ?? ''

const res = await fetch(BASE_URL + '/v1/audio/speech', {
  method: 'POST',
  headers: {
    Authorization: 'Bearer ' + API_KEY,
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
  },
  body: JSON.stringify({
    model: 'moss-tts-2.0-pro-preview',
    input: '欢迎使用内网 MOSS-TTS 代理。',
    language: 'Chinese',
    voice_id: '${sampleVoiceId}',
    stream: true,
    response_format: 'pcm',
    stream_format: 'sse',
  }),
})
if (!res.ok || !res.body) throw new Error('HTTP ' + res.status)
const reader = res.body.getReader()
const decoder = new TextDecoder()
while (true) {
  const { done, value } = await reader.read()
  if (done) break
  process.stdout.write(decoder.decode(value, { stream: true }))
}`,
      },
    },
    {
      id: 'speakers',
      title: '多人对话合成',
      method: 'POST',
      endpoint: '/v1/audio/speech/speakers',
      description: '通过 speakers 声明多个说话人与音色，再按 segments 分段生成多人对话音频。',
      icon: Users,
      snippets: {
        curl: `curl -X POST "${baseUrl}/v1/audio/speech/speakers" \\
  -H "Authorization: Bearer $MOSS_PROXY_KEY" \\
  -H "Platform: moss-platform" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "moss-ttsd-1.0",
    "speakers": [
      { "id": "speaker_a", "voice_id": "${speakerVoiceA}" },
      { "id": "speaker_b", "voice_id": "${speakerVoiceB}" }
    ],
    "segments": [
      { "speaker": "speaker_a", "text": "诶，我最近看了一篇讲人工智能的文章，挺有意思的。" },
      { "speaker": "speaker_b", "text": "哦？是吗，关于什么的呀？" }
    ],
    "response_format": "mp3",
    "delivery_method": "url"
  }'`,
        python: `import os
import requests

response = requests.post(
    f"${baseUrl}/v1/audio/speech/speakers",
    headers={
        "Authorization": f"Bearer {os.environ['MOSS_PROXY_KEY']}",
        "Platform": "moss-platform",
        "Content-Type": "application/json",
    },
    json={
        "model": "moss-ttsd-1.0",
        "speakers": [
            {"id": "speaker_a", "voice_id": "${speakerVoiceA}"},
            {"id": "speaker_b", "voice_id": "${speakerVoiceB}"},
        ],
        "segments": [
            {"speaker": "speaker_a", "text": "诶，我最近看了一篇讲人工智能的文章，挺有意思的。"},
            {"speaker": "speaker_b", "text": "哦？是吗，关于什么的呀？"},
        ],
        "response_format": "mp3",
        "delivery_method": "url",
    },
    timeout=180,
)
response.raise_for_status()
print(response.json())`,
        typescript: `const BASE_URL = '${baseUrl}'
const API_KEY = process.env.MOSS_PROXY_KEY ?? ''

const res = await fetch(BASE_URL + '/v1/audio/speech/speakers', {
  method: 'POST',
  headers: {
    Authorization: 'Bearer ' + API_KEY,
    Platform: 'moss-platform',
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    model: 'moss-ttsd-1.0',
    speakers: [
      { id: 'speaker_a', voice_id: '${speakerVoiceA}' },
      { id: 'speaker_b', voice_id: '${speakerVoiceB}' },
    ],
    segments: [
      { speaker: 'speaker_a', text: '诶，我最近看了一篇讲人工智能的文章，挺有意思的。' },
      { speaker: 'speaker_b', text: '哦？是吗，关于什么的呀？' },
    ],
    response_format: 'mp3',
    delivery_method: 'url',
  }),
})
if (!res.ok) throw new Error('HTTP ' + res.status + ': ' + (await res.text()))
console.log(await res.json())`,
      },
    },
    {
      id: 'voices-create',
      title: '音色注册 / 克隆',
      method: 'POST',
      endpoint: '/v1/audio/voices',
      description: '上传 wav / mp3 / m4a / flac 参考音频（≤ 10 MB、≤ 30 秒），创建可复用的 voice_id。',
      icon: FileText,
      snippets: {
        curl: `curl -X POST "${baseUrl}/v1/audio/voices" \\
  -H "Authorization: Bearer $MOSS_PROXY_KEY" \\
  -F "name=customer-service-voice" \\
  -F "audio_sample=@./voice-sample.wav"`,
        python: `import os
import requests

with open("./voice-sample.wav", "rb") as audio_sample:
    response = requests.post(
        f"${baseUrl}/v1/audio/voices",
        headers={"Authorization": f"Bearer {os.environ['MOSS_PROXY_KEY']}"},
        data={"name": "customer-service-voice"},
        files={"audio_sample": audio_sample},
        timeout=180,
    )
response.raise_for_status()
print(response.json())`,
        typescript: `import { readFile } from 'node:fs/promises'

const BASE_URL = '${baseUrl}'
const API_KEY = process.env.MOSS_PROXY_KEY ?? ''

const bytes = await readFile('./voice-sample.wav')
const form = new FormData()
form.append('name', 'customer-service-voice')
form.append('audio_sample', new Blob([bytes]), 'voice-sample.wav')

const res = await fetch(BASE_URL + '/v1/audio/voices', {
  method: 'POST',
  headers: { Authorization: 'Bearer ' + API_KEY },
  body: form,
})
if (!res.ok) throw new Error('HTTP ' + res.status + ': ' + (await res.text()))
console.log(await res.json())`,
      },
    },
    {
      id: 'voice-design',
      title: '音色设计',
      method: 'POST',
      endpoint: '/v1/audio/voice/generations',
      description: '用自然语言描述声音特征，生成试听音频；同步 URL 模式可同时保存为 voice_id。',
      icon: Sparkles,
      snippets: {
        curl: `curl -X POST "${baseUrl}/v1/audio/voice/generations" \\
  -H "Authorization: Bearer $MOSS_PROXY_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "moss-voice-design-2.0",
    "input": "欢迎来到今晚的节目。",
    "instruction": "一个温柔、自然、略带微笑感的年轻女声",
    "delivery_method": "url",
    "response_format": "wav",
    "sample_rate": 48000,
    "create_voice": true
  }'`,
        python: `import os
import requests

response = requests.post(
    f"${baseUrl}/v1/audio/voice/generations",
    headers={
        "Authorization": f"Bearer {os.environ['MOSS_PROXY_KEY']}",
        "Content-Type": "application/json",
    },
    json={
        "model": "moss-voice-design-2.0",
        "input": "欢迎来到今晚的节目。",
        "instruction": "一个温柔、自然、略带微笑感的年轻女声",
        "delivery_method": "url",
        "response_format": "wav",
        "sample_rate": 48000,
        "create_voice": True,
    },
    timeout=180,
)
response.raise_for_status()
print(response.json())`,
        typescript: `const BASE_URL = '${baseUrl}'
const API_KEY = process.env.MOSS_PROXY_KEY ?? ''

const res = await fetch(BASE_URL + '/v1/audio/voice/generations', {
  method: 'POST',
  headers: {
    Authorization: 'Bearer ' + API_KEY,
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({
    model: 'moss-voice-design-2.0',
    input: '欢迎来到今晚的节目。',
    instruction: '一个温柔、自然、略带微笑感的年轻女声',
    delivery_method: 'url',
    response_format: 'wav',
    sample_rate: 48000,
    create_voice: true,
  }),
})
if (!res.ok) throw new Error('HTTP ' + res.status + ': ' + (await res.text()))
console.log(await res.json())`,
      },
    },
    {
      id: 'queries',
      title: '查询公开/私有音色与模型',
      method: 'GET',
      endpoint: '/v1/audio/voices/public · /v1/audio/voices/private · /v1/models',
      description: '获取可用于合成、克隆或设计流程的音色 ID，以及当前上游可用的模型列表。',
      icon: Globe,
      snippets: {
        curl: `# 公开音色（支持 keyword 搜索及语言/性别/场景等 7 维筛选）
curl -G "${baseUrl}/v1/audio/voices/public" \\
  -H "Authorization: Bearer $MOSS_PROXY_KEY" \\
  --data-urlencode "limit=20" \\
  --data-urlencode "keyword=暖暖"

# 私有音色
curl -G "${baseUrl}/v1/audio/voices/private" \\
  -H "Authorization: Bearer $MOSS_PROXY_KEY" \\
  --data-urlencode "limit=20"

# 可用模型
curl "${baseUrl}/v1/models" \\
  -H "Authorization: Bearer $MOSS_PROXY_KEY"`,
        python: `import os
import requests

base = "${baseUrl}"
headers = {"Authorization": f"Bearer {os.environ['MOSS_PROXY_KEY']}"}

public_voices = requests.get(
    f"{base}/v1/audio/voices/public",
    headers=headers,
    params={"limit": 20, "keyword": "暖暖"},
    timeout=60,
)
public_voices.raise_for_status()

private_voices = requests.get(
    f"{base}/v1/audio/voices/private",
    headers=headers,
    params={"limit": 20},
    timeout=60,
)
private_voices.raise_for_status()

models = requests.get(f"{base}/v1/models", headers=headers, timeout=60)
models.raise_for_status()

print(public_voices.json())
print(private_voices.json())
print(models.json())`,
        typescript: `const BASE_URL = '${baseUrl}'
const API_KEY = process.env.MOSS_PROXY_KEY ?? ''
const headers = { Authorization: 'Bearer ' + API_KEY }

const publicVoices = await fetch(
  BASE_URL + '/v1/audio/voices/public?limit=20&keyword=' + encodeURIComponent('暖暖'),
  { headers },
).then((r) => r.json())

const privateVoices = await fetch(
  BASE_URL + '/v1/audio/voices/private?limit=20',
  { headers },
).then((r) => r.json())

const models = await fetch(BASE_URL + '/v1/models', { headers }).then((r) => r.json())

console.log({ publicVoices, privateVoices, models })`,
      },
    },
  ];
}

function ToggleSwitch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40 disabled:cursor-not-allowed disabled:opacity-50 ${
        checked ? 'border-sky-400/60 bg-sky-500' : 'border-slate-700 bg-slate-800'
      }`}
    >
      <span
        className={`inline-block h-[18px] w-[18px] transform rounded-full bg-white shadow transition-transform ${
          checked ? 'translate-x-[21px]' : 'translate-x-[3px]'
        }`}
      />
    </button>
  );
}

function Modal({
  title,
  onClose,
  children,
  footer,
  maxWidth = 'max-w-md',
  closeOnBackdrop = true,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  maxWidth?: string;
  closeOnBackdrop?: boolean;
}) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, []);

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-950/80 p-4 backdrop-blur-sm sm:items-center"
      onMouseDown={(event) => {
        if (closeOnBackdrop && event.target === event.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`relative my-auto w-full ${maxWidth} overflow-hidden rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl shadow-black/50`}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-100">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="px-5 py-5">{children}</div>
        {footer && (
          <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-800 bg-slate-900/60 px-5 py-4">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}

function ConfirmDialog({
  title,
  message,
  confirmLabel,
  busy,
  onConfirm,
  onClose,
}: {
  title: string;
  message: ReactNode;
  confirmLabel: string;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal
      title={title}
      onClose={onClose}
      closeOnBackdrop={!busy}
      footer={
        <>
          <button type="button" onClick={onClose} disabled={busy} className={BTN_SECONDARY}>
            取消
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-rose-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy && <Loader2 className="h-4 w-4 animate-spin" />}
            {confirmLabel}
          </button>
        </>
      }
    >
      <div className="flex items-start gap-3">
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/10 text-rose-300 ring-1 ring-inset ring-rose-500/20">
          <AlertTriangle className="h-5 w-5" />
        </div>
        <div className="text-sm leading-relaxed text-slate-300">{message}</div>
      </div>
    </Modal>
  );
}

function FieldLabel({
  htmlFor,
  children,
  hint,
}: {
  htmlFor?: string;
  children: ReactNode;
  hint?: ReactNode;
}) {
  return (
    <div className="mb-1.5 flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
      <label htmlFor={htmlFor} className="text-xs font-medium text-slate-300">
        {children}
      </label>
      {hint && <span className="text-[11px] text-slate-500">{hint}</span>}
    </div>
  );
}

function PasswordInput({
  id,
  value,
  onChange,
  placeholder,
  autoComplete,
  disabled,
}: {
  id: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  autoComplete?: string;
  disabled?: boolean;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="relative">
      <input
        id={id}
        type={visible ? 'text' : 'password'}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        autoComplete={autoComplete}
        disabled={disabled}
        className={`${INPUT_CLASS} pr-11`}
      />
      <button
        type="button"
        onClick={() => setVisible((prev) => !prev)}
        aria-label={visible ? '隐藏密码' : '显示密码'}
        className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-200"
      >
        {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
      </button>
    </div>
  );
}

function IntegrationGuideSection({
  systemInfo,
  loading,
  error,
  onRefresh,
  onNotify,
}: {
  systemInfo: SystemInfo | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onNotify: NotifyFn;
}) {
  const [selectedBaseUrl, setSelectedBaseUrl] = useState('');
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  const baseUrls = useMemo(() => collectBaseUrls(systemInfo), [systemInfo]);

  useEffect(() => {
    if (loading) return;
    const urls = collectBaseUrls(systemInfo);
    setSelectedBaseUrl((prev) => (prev ? prev : pickDefaultBaseUrl(urls)));
  }, [systemInfo, loading]);

  useEffect(() => {
    if (!copiedUrl) return;
    const timer = window.setTimeout(() => setCopiedUrl(null), 1800);
    return () => window.clearTimeout(timer);
  }, [copiedUrl]);

  const normalizedBaseUrl =
    selectedBaseUrl.trim().replace(/\/+$/, '') || pickDefaultBaseUrl(baseUrls);
  const scenarios = useMemo(() => buildScenarios(normalizedBaseUrl), [normalizedBaseUrl]);

  const handleCopyUrl = async (url: string) => {
    const ok = await copyToClipboard(url);
    if (ok) {
      setCopiedUrl(url);
      onNotify('success', `已复制地址：${url}`);
    } else {
      onNotify('error', '复制失败，请手动选择地址复制');
    }
  };

  return (
    <div className="mt-6 space-y-6">
      <section className="rounded-2xl border border-slate-800 bg-slate-900/50 p-5 shadow-xl shadow-black/20 sm:p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/10 text-sky-300 ring-1 ring-inset ring-sky-500/20">
              <Network className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-slate-100">内网访问地址</h2>
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-400">
                选择或填写代理基础地址，下方所有代码示例会自动同步更新。局域网内其他设备请使用
                192.168.x.x 等内网地址访问。
              </p>
            </div>
          </div>
          <button type="button" onClick={onRefresh} disabled={loading} className={BTN_SECONDARY}>
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            重新检测
          </button>
        </div>

        {error && (
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>获取系统信息失败：{error}</span>
          </div>
        )}

        {loading && !systemInfo ? (
          <div className="mt-4 space-y-2 animate-pulse">
            <div className="h-12 rounded-xl bg-slate-800/70" />
            <div className="h-12 rounded-xl bg-slate-800/50" />
          </div>
        ) : (
          <div className="mt-4 grid gap-2">
            {baseUrls.map((url) => {
              const active = url === selectedBaseUrl;
              const loopback = isLoopbackUrl(url);
              return (
                <div
                  key={url}
                  className={`flex flex-col gap-2 rounded-xl border px-3 py-2.5 transition sm:flex-row sm:items-center sm:justify-between ${
                    active
                      ? 'border-sky-500/60 bg-sky-500/10'
                      : 'border-slate-800 bg-slate-950/40 hover:border-slate-700'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setSelectedBaseUrl(url)}
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                  >
                    <span
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                        active
                          ? 'border-sky-400 bg-sky-400 text-slate-950'
                          : 'border-slate-600 text-transparent'
                      }`}
                    >
                      <Check className="h-3 w-3" />
                    </span>
                    <code className="min-w-0 break-all font-mono text-sm text-slate-200">{url}</code>
                    <span
                      className={`shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium ${
                        loopback
                          ? 'bg-slate-800 text-slate-400'
                          : 'bg-emerald-500/15 text-emerald-300'
                      }`}
                    >
                      {loopback ? '本机' : '内网'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyUrl(url)}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 self-start rounded-lg border border-slate-700 bg-slate-800/60 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800 sm:self-auto"
                  >
                    {copiedUrl === url ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-emerald-400" />
                        已复制
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        复制
                      </>
                    )}
                  </button>
                </div>
              );
            })}
          </div>
        )}

        <div className="mt-4">
          <FieldLabel htmlFor="guide-base-url" hint="可手动输入域名或端口">
            当前示例 Base URL
          </FieldLabel>
          <input
            id="guide-base-url"
            value={selectedBaseUrl}
            onChange={(event) => setSelectedBaseUrl(event.target.value)}
            className={`${INPUT_CLASS} font-mono`}
            placeholder="http://192.168.1.10:8787"
            spellCheck={false}
          />
        </div>
      </section>

      <div>
        <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-100">API 接入代码示例</h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">
              所有示例均通过代理地址调用；将 <code className="font-mono text-slate-300">$MOSS_PROXY_KEY</code>{' '}
              替换为在「密钥与上游」页创建的内网分发密钥（<code className="font-mono text-slate-300">sk-moss-...</code>）。
            </p>
          </div>
          <span className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-full border border-slate-700 bg-slate-900/70 px-2.5 py-1 text-[11px] text-slate-300 sm:self-auto">
            <Lock className="h-3 w-3 text-sky-400" />
            Bearer Token 鉴权
          </span>
        </div>
        <div className="space-y-4">
          {scenarios.map((scenario, index) => (
            <SnippetCard
              key={scenario.id}
              scenario={scenario}
              index={index + 1}
              onNotify={onNotify}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function SnippetCard({
  scenario,
  index,
  onNotify,
}: {
  scenario: SnippetScenario;
  index: number;
  onNotify: NotifyFn;
}) {
  const [lang, setLang] = useState<SnippetLang>('curl');
  const [copied, setCopied] = useState(false);
  const Icon = scenario.icon;
  const code = scenario.snippets[lang];

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2000);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const handleCopy = async () => {
    const ok = await copyToClipboard(code);
    if (ok) {
      setCopied(true);
      onNotify('success', `已复制 ${scenario.title} 的 ${LANG_META.find((item) => item.id === lang)?.label ?? lang} 示例`);
    } else {
      onNotify('error', '复制失败，请手动选择代码复制');
    }
  };

  const methodClass =
    scenario.method === 'POST'
      ? 'border-sky-500/30 bg-sky-500/10 text-sky-300'
      : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300';

  return (
    <div className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/50 shadow-lg shadow-black/10">
      <div className="border-b border-slate-800 px-4 py-4 sm:px-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/10 text-sky-300 ring-1 ring-inset ring-sky-500/20">
              <Icon className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[11px] text-slate-500">#{index}</span>
                <h3 className="text-sm font-semibold text-slate-100">{scenario.title}</h3>
                <span
                  className={`rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${methodClass}`}
                >
                  {scenario.method}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-slate-400">{scenario.description}</p>
            </div>
          </div>

          <div className="inline-flex w-fit shrink-0 rounded-xl border border-slate-800 bg-slate-950/60 p-0.5">
            {LANG_META.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setLang(item.id);
                  setCopied(false);
                }}
                className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                  lang === item.id
                    ? 'bg-sky-500/15 text-sky-200 ring-1 ring-inset ring-sky-500/30'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-3 flex items-start gap-2 rounded-lg border border-slate-800/80 bg-slate-950/50 px-3 py-2 font-mono text-[11px]">
          <span className="shrink-0 font-semibold text-sky-400">{scenario.method}</span>
          <span className="min-w-0 break-all text-slate-300">{scenario.endpoint}</span>
        </div>
      </div>

      <div className="relative">
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="absolute right-3 top-3 z-10 inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900/90 px-2.5 py-1.5 text-xs font-medium text-slate-200 backdrop-blur transition hover:border-slate-600 hover:bg-slate-800"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-emerald-400" />
              已复制
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" />
              复制代码
            </>
          )}
        </button>
        <pre className="max-h-[420px] overflow-auto bg-slate-950/70 p-4 pr-28 font-mono text-xs leading-relaxed text-slate-300">
          <code>{code}</code>
        </pre>
      </div>
    </div>
  );
}

interface SettingsFormState {
  defaultUpstreamBaseUrl: string;
  requireClientKey: boolean;
  ipAllowlist: string;
  upstreamTimeoutMs: string;
  logInputText: boolean;
  logRetentionDays: string;
  corsOrigins: string;
}

function settingsToForm(settings: ProxySettings): SettingsFormState {
  return {
    defaultUpstreamBaseUrl: settings.defaultUpstreamBaseUrl,
    requireClientKey: settings.requireClientKey,
    ipAllowlist: settings.ipAllowlist,
    upstreamTimeoutMs: String(settings.upstreamTimeoutMs),
    logInputText: settings.logInputText,
    logRetentionDays: String(settings.logRetentionDays),
    corsOrigins: settings.corsOrigins,
  };
}

function isFormDirty(form: SettingsFormState, settings: ProxySettings): boolean {
  return (
    form.defaultUpstreamBaseUrl !== settings.defaultUpstreamBaseUrl ||
    form.requireClientKey !== settings.requireClientKey ||
    form.ipAllowlist !== settings.ipAllowlist ||
    form.upstreamTimeoutMs !== String(settings.upstreamTimeoutMs) ||
    form.logInputText !== settings.logInputText ||
    form.logRetentionDays !== String(settings.logRetentionDays) ||
    form.corsOrigins !== settings.corsOrigins
  );
}

function AdminPasswordCard({
  authEnabled,
  onAuthChanged,
  onReloadSettings,
  onNotify,
}: {
  authEnabled: boolean;
  onAuthChanged?: () => void;
  onReloadSettings: () => Promise<void>;
  onNotify: NotifyFn;
}) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);
    setSuccess(null);

    if (authEnabled && !currentPassword.trim()) {
      setError('请输入当前密码');
      return;
    }
    if (newPassword.length < 6) {
      setError('新密码至少需要 6 位');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('两次输入的新密码不一致');
      return;
    }

    setSaving(true);
    try {
      await api.changePassword(authEnabled ? currentPassword : '', newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      const message = authEnabled
        ? '管理员密码已更新'
        : '管理员密码已设置，Dashboard 登录保护已启用';
      setSuccess(message);
      onNotify('success', message);
      onAuthChanged?.();
      await onReloadSettings();
    } catch (err) {
      const message = getErrorMessage(err);
      setError(message);
      onNotify('error', message);
    } finally {
      setSaving(false);
    }
  };

  const handleOpenClear = () => {
    setError(null);
    setSuccess(null);
    if (!currentPassword.trim()) {
      setError('清除密码前，请先填写当前密码');
      return;
    }
    setConfirmClearOpen(true);
  };

  const handleClear = async () => {
    if (!currentPassword.trim()) {
      setConfirmClearOpen(false);
      setError('请输入当前密码');
      return;
    }
    setClearing(true);
    try {
      await api.changePassword(currentPassword, '');
      setConfirmClearOpen(false);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      const message = '管理员密码已清除，Dashboard 已切换为内网开放模式';
      setSuccess(message);
      onNotify('success', '管理员密码已清除');
      onAuthChanged?.();
      await onReloadSettings();
    } catch (err) {
      const message = getErrorMessage(err);
      setConfirmClearOpen(false);
      setError(message);
      onNotify('error', message);
    } finally {
      setClearing(false);
    }
  };

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/50 p-5 shadow-xl shadow-black/20 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-3">
          <div
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ring-1 ring-inset ${
              authEnabled
                ? 'bg-emerald-500/10 text-emerald-300 ring-emerald-500/20'
                : 'bg-amber-500/10 text-amber-300 ring-amber-500/20'
            }`}
          >
            {authEnabled ? <ShieldCheck className="h-5 w-5" /> : <Shield className="h-5 w-5" />}
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-100">Dashboard 管理员密码</h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-slate-400">
              {authEnabled
                ? '已启用登录保护：访问控制台与 /api/admin/* 需要先验证管理员密码。'
                : '当前未设置管理员密码：可信内网内可直接访问控制台，建议在共享环境中设置密码。'}
            </p>
          </div>
        </div>
        <span
          className={`inline-flex w-fit shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium ${
            authEnabled
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-amber-500/30 bg-amber-500/10 text-amber-300'
          }`}
        >
          {authEnabled ? '已启用' : '未启用 · 内网开放'}
        </span>
      </div>

      <form onSubmit={handleSubmit} className="mt-5 space-y-4">
        {authEnabled && (
          <div>
            <FieldLabel htmlFor="admin-current-password">当前密码</FieldLabel>
            <PasswordInput
              id="admin-current-password"
              value={currentPassword}
              onChange={setCurrentPassword}
              placeholder="输入当前管理员密码"
              autoComplete="current-password"
              disabled={saving || clearing}
            />
          </div>
        )}

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <FieldLabel htmlFor="admin-new-password" hint="至少 6 位">
              {authEnabled ? '新密码' : '设置密码'}
            </FieldLabel>
            <PasswordInput
              id="admin-new-password"
              value={newPassword}
              onChange={setNewPassword}
              placeholder="输入新的管理员密码"
              autoComplete="new-password"
              disabled={saving || clearing}
            />
          </div>
          <div>
            <FieldLabel htmlFor="admin-confirm-password">确认密码</FieldLabel>
            <PasswordInput
              id="admin-confirm-password"
              value={confirmPassword}
              onChange={setConfirmPassword}
              placeholder="再次输入新密码"
              autoComplete="new-password"
              disabled={saving || clearing}
            />
          </div>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {success && (
          <div className="flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
            <Check className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{success}</span>
          </div>
        )}

        <div className="flex flex-col-reverse gap-3 border-t border-slate-800 pt-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            {authEnabled ? (
              <button
                type="button"
                onClick={handleOpenClear}
                disabled={saving || clearing}
                className="inline-flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-sm font-medium text-rose-300 transition hover:border-rose-400/40 hover:bg-rose-500/20 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Trash2 className="h-4 w-4" />
                清除管理员密码
              </button>
            ) : (
              <span className="text-[11px] text-slate-500">
                密码以 scrypt 哈希形式保存在本地 SQLite，不会明文落盘。
              </span>
            )}
          </div>
          <button type="submit" disabled={saving || clearing} className={BTN_PRIMARY}>
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
            {authEnabled ? '更新管理员密码' : '设置管理员密码'}
          </button>
        </div>
      </form>

      {confirmClearOpen && (
        <ConfirmDialog
          title="清除管理员密码"
          message={
            <div className="space-y-2">
              <p>确定要清除管理员密码吗？</p>
              <p className="text-xs text-rose-200/90">
                清除后将关闭 Dashboard 登录保护，任何能访问控制台的内网设备都可以直接查看与修改配置。
              </p>
            </div>
          }
          confirmLabel="确认清除密码"
          busy={clearing}
          onConfirm={() => void handleClear()}
          onClose={() => {
            if (!clearing) setConfirmClearOpen(false);
          }}
        />
      )}
    </section>
  );
}

function InfoItem({
  label,
  value,
  icon,
}: {
  label: string;
  value: ReactNode;
  icon?: ReactNode;
}) {
  return (
    <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-3.5">
      <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
        {icon}
        {label}
      </div>
      <div className="mt-1.5 break-words text-sm font-medium text-slate-100">{value}</div>
    </div>
  );
}

function RuntimeInfoCard({
  info,
  loading,
  error,
  onRefresh,
}: {
  info: SystemInfo | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
}) {
  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/50 p-5 shadow-xl shadow-black/20 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/10 text-sky-300 ring-1 ring-inset ring-sky-500/20">
            <Cpu className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-100">系统运行信息</h2>
            <p className="mt-1 text-xs text-slate-400">服务版本、运行环境、数据库与日志统计</p>
          </div>
        </div>
        <button type="button" onClick={onRefresh} disabled={loading} className={BTN_SECONDARY}>
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
          刷新信息
        </button>
      </div>

      {error && (
        <div className="mt-4 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>获取系统信息失败：{error}</span>
        </div>
      )}

      {loading && !info ? (
        <div className="mt-5 grid animate-pulse gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((index) => (
            <div key={index} className="h-20 rounded-xl bg-slate-800/60" />
          ))}
        </div>
      ) : info ? (
        <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <InfoItem
            label="服务版本"
            value={`v${info.version}`}
            icon={<Info className="h-3.5 w-3.5" />}
          />
          <InfoItem
            label="Node.js 版本"
            value={info.nodeVersion}
            icon={<Server className="h-3.5 w-3.5" />}
          />
          <InfoItem
            label="运行时间"
            value={formatUptime(info.uptimeSec)}
            icon={<Clock className="h-3.5 w-3.5" />}
          />
          <InfoItem
            label="监听地址"
            value={`${info.host}:${info.port}`}
            icon={<Network className="h-3.5 w-3.5" />}
          />
          <InfoItem
            label="SQLite 数据库大小"
            value={formatBytes(info.databaseSizeBytes)}
            icon={<HardDrive className="h-3.5 w-3.5" />}
          />
          <InfoItem
            label="总日志条数"
            value={formatNumber(info.totalLogsCount)}
            icon={<Database className="h-3.5 w-3.5" />}
          />
          <div className="sm:col-span-2 lg:col-span-3">
            <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-3.5">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                <Database className="h-3.5 w-3.5" />
                SQLite 数据库路径
              </div>
              <code className="mt-1.5 block break-all font-mono text-xs text-slate-300">
                {info.databasePath}
              </code>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}

function SettingsSection({
  settings,
  loading,
  error,
  onSettingsSaved,
  onReloadSettings,
  systemInfo,
  loadingInfo,
  infoError,
  onRefreshInfo,
  onAuthChanged,
  onNotify,
}: {
  settings: ProxySettings | null;
  loading: boolean;
  error: string | null;
  onSettingsSaved: (updated: ProxySettings) => void;
  onReloadSettings: () => Promise<void>;
  systemInfo: SystemInfo | null;
  loadingInfo: boolean;
  infoError: string | null;
  onRefreshInfo: () => void;
  onAuthChanged?: () => void;
  onNotify: NotifyFn;
}) {
  const [form, setForm] = useState<SettingsFormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const previousSettingsRef = useRef<ProxySettings | null>(null);

  useEffect(() => {
    if (!settings) return;
    const previousSettings = previousSettingsRef.current;
    previousSettingsRef.current = settings;
    setForm((prev) => {
      if (!prev || !previousSettings) return settingsToForm(settings);
      // Preserve unsaved edits when settings refresh for an unrelated reason
      // (for example, after changing the admin password).
      if (isFormDirty(prev, previousSettings)) return prev;
      return settingsToForm(settings);
    });
  }, [settings]);

  const updateForm = (patch: Partial<SettingsFormState>) => {
    setForm((prev) => (prev ? { ...prev, ...patch } : prev));
    setFormError(null);
    setFormSuccess(null);
  };

  const handleSaveSettings = async (event: FormEvent) => {
    event.preventDefault();
    if (!form) return;
    setFormError(null);
    setFormSuccess(null);

    const baseUrl = form.defaultUpstreamBaseUrl.trim().replace(/\/+$/, '');
    if (!/^https?:\/\//i.test(baseUrl)) {
      setFormError('默认上游 Base URL 必须以 http:// 或 https:// 开头');
      return;
    }
    const timeoutNum = Number(form.upstreamTimeoutMs);
    if (!Number.isFinite(timeoutNum) || !Number.isInteger(timeoutNum) || timeoutNum < 1000) {
      setFormError('上游超时时间必须是大于等于 1000 的整数（毫秒）');
      return;
    }
    const retentionNum = Number(form.logRetentionDays);
    if (!Number.isFinite(retentionNum) || !Number.isInteger(retentionNum) || retentionNum < 0) {
      setFormError('日志保留天数必须是非负整数（0 = 永久保留）');
      return;
    }
    const corsOrigins = form.corsOrigins.trim();
    if (!corsOrigins) {
      setFormError('CORS 允许来源不能为空（可填写 *）');
      return;
    }

    setSaving(true);
    try {
      const updated = await api.updateSettings({
        defaultUpstreamBaseUrl: baseUrl,
        requireClientKey: form.requireClientKey,
        ipAllowlist: form.ipAllowlist.trim(),
        upstreamTimeoutMs: timeoutNum,
        logInputText: form.logInputText,
        logRetentionDays: retentionNum,
        corsOrigins,
      });
      onSettingsSaved(updated);
      setForm(settingsToForm(updated));
      setFormSuccess('设置已保存并立即生效');
      onNotify('success', '代理与安全设置已保存');
    } catch (err) {
      const message = getErrorMessage(err);
      setFormError(message);
      onNotify('error', message);
    } finally {
      setSaving(false);
    }
  };

  const handleReset = () => {
    if (!settings) return;
    setForm(settingsToForm(settings));
    setFormError(null);
    setFormSuccess(null);
  };

  const dirty = Boolean(form && settings && isFormDirty(form, settings));

  return (
    <div className="mt-6 space-y-6">
      {error && settings && (
        <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>刷新设置失败：{error}</span>
        </div>
      )}

      {loading && !settings ? (
        <div className="space-y-4 animate-pulse">
          <div className="h-72 rounded-2xl bg-slate-900/60" />
          <div className="h-56 rounded-2xl bg-slate-900/50" />
        </div>
      ) : !settings || !form ? (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-5 text-sm text-rose-200">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              无法加载系统设置：{error || '未知错误'}
            </span>
            <button
              type="button"
              onClick={() => void onReloadSettings()}
              className="rounded-lg border border-rose-400/40 px-3 py-1.5 text-xs font-medium text-rose-100 transition hover:bg-rose-500/20"
            >
              重试
            </button>
          </div>
        </div>
      ) : (
        <>
          <form onSubmit={handleSaveSettings} className="space-y-5">
            <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-5 shadow-xl shadow-black/20 sm:p-6">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/10 text-sky-300 ring-1 ring-inset ring-sky-500/20">
                  <SlidersHorizontal className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-100">代理与访问控制</h2>
                  <p className="mt-1 text-xs text-slate-400">
                    配置默认上游地址、鉴权方式、IP 白名单与跨域策略
                  </p>
                </div>
              </div>

              <div className="mt-5 space-y-5">
                <div>
                  <FieldLabel htmlFor="settings-default-upstream" hint="默认 https://api.moss.cn">
                    默认上游 Base URL
                  </FieldLabel>
                  <input
                    id="settings-default-upstream"
                    value={form.defaultUpstreamBaseUrl}
                    onChange={(event) =>
                      updateForm({ defaultUpstreamBaseUrl: event.target.value })
                    }
                    disabled={saving}
                    className={`${INPUT_CLASS} font-mono`}
                    placeholder="https://api.moss.cn"
                    spellCheck={false}
                  />
                  <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
                    未单独指定 Base URL 的上游或新建上游时使用的默认 MOSS API 地址。
                  </p>
                </div>

                <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-4">
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-medium text-slate-200">要求内网分发密钥</p>
                        <code className="rounded bg-slate-800/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                          requireClientKey
                        </code>
                      </div>
                      <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                        {form.requireClientKey
                          ? '开启后，所有 /v1/* 请求必须携带有效的 Authorization: Bearer sk-moss-... 内网分发密钥；未携带或密钥无效将返回 401。'
                          : '关闭后，内网任意可访问主机无需密钥即可调用 /v1/*，仅依赖 IP 白名单与网络隔离，请谨慎使用。'}
                      </p>
                    </div>
                    <ToggleSwitch
                      checked={form.requireClientKey}
                      onChange={(next) => updateForm({ requireClientKey: next })}
                      disabled={saving}
                      label="要求内网分发密钥"
                    />
                  </div>
                </div>

                <div>
                  <FieldLabel htmlFor="settings-ip-allowlist" hint="留空 = 允许所有来源">
                    IP / CIDR 白名单
                  </FieldLabel>
                  <input
                    id="settings-ip-allowlist"
                    value={form.ipAllowlist}
                    onChange={(event) => updateForm({ ipAllowlist: event.target.value })}
                    disabled={saving}
                    className={`${INPUT_CLASS} font-mono`}
                    placeholder="127.0.0.1,10.0.0.0/8,192.168.0.0/16"
                    spellCheck={false}
                  />
                  <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
                    逗号分隔的单个 IP 或 CIDR 网段，仅允许列表中的客户端访问代理接口。
                  </p>
                </div>

                <div>
                  <FieldLabel htmlFor="settings-cors-origins" hint="* 或逗号分隔的来源列表">
                    CORS 允许来源
                  </FieldLabel>
                  <input
                    id="settings-cors-origins"
                    value={form.corsOrigins}
                    onChange={(event) => updateForm({ corsOrigins: event.target.value })}
                    disabled={saving}
                    className={`${INPUT_CLASS} font-mono`}
                    placeholder="* 或 http://localhost:3000,http://192.168.1.20:8080"
                    spellCheck={false}
                  />
                  <p className="mt-1.5 text-[11px] leading-relaxed text-slate-500">
                    允许浏览器跨域调用 /v1/* 的来源；* 表示允许任意来源。
                  </p>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-slate-800 bg-slate-900/50 p-5 shadow-xl shadow-black/20 sm:p-6">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-sky-500/10 text-sky-300 ring-1 ring-inset ring-sky-500/20">
                  <Clock className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-100">超时与日志</h2>
                  <p className="mt-1 text-xs text-slate-400">
                    控制上游请求超时、请求日志内容与数据保留周期
                  </p>
                </div>
              </div>

              <div className="mt-5 grid gap-5 sm:grid-cols-2">
                <div>
                  <FieldLabel htmlFor="settings-timeout" hint="毫秒，默认 180000">
                    上游请求超时 (ms)
                  </FieldLabel>
                  <input
                    id="settings-timeout"
                    type="number"
                    min={1000}
                    step={1000}
                    value={form.upstreamTimeoutMs}
                    onChange={(event) => updateForm({ upstreamTimeoutMs: event.target.value })}
                    disabled={saving}
                    className={INPUT_CLASS}
                  />
                </div>
                <div>
                  <FieldLabel htmlFor="settings-retention" hint="0 = 永久保留">
                    日志保留天数
                  </FieldLabel>
                  <input
                    id="settings-retention"
                    type="number"
                    min={0}
                    step={1}
                    value={form.logRetentionDays}
                    onChange={(event) => updateForm({ logRetentionDays: event.target.value })}
                    disabled={saving}
                    className={INPUT_CLASS}
                  />
                </div>
              </div>

              <div className="mt-5 rounded-xl border border-slate-800 bg-slate-950/40 p-4">
                <div className="flex items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium text-slate-200">记录输入文本预览</p>
                      <code className="rounded bg-slate-800/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                        logInputText
                      </code>
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-slate-400">
                      开启后请求日志会保存截断后的输入文本预览；关闭后仅记录字符数与请求元数据，减少敏感文本落盘。
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={form.logInputText}
                    onChange={(next) => updateForm({ logInputText: next })}
                    disabled={saving}
                    label="记录输入文本预览"
                  />
                </div>
              </div>

              {formError && (
                <div className="mt-5 flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}
              {formSuccess && (
                <div className="mt-5 flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-200">
                  <Check className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{formSuccess}</span>
                </div>
              )}

              <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-slate-800 pt-4">
                <button
                  type="button"
                  onClick={handleReset}
                  disabled={saving || !dirty}
                  className={BTN_SECONDARY}
                >
                  重置未保存修改
                </button>
                <button type="submit" disabled={saving || !dirty} className={BTN_PRIMARY}>
                  {saving ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <Save className="h-4 w-4" />
                  )}
                  {saving ? '保存中...' : '保存设置'}
                </button>
              </div>
            </div>
          </form>

          <AdminPasswordCard
            authEnabled={settings.adminAuthEnabled}
            onAuthChanged={onAuthChanged}
            onReloadSettings={onReloadSettings}
            onNotify={onNotify}
          />
        </>
      )}

      <RuntimeInfoCard
        info={systemInfo}
        loading={loadingInfo}
        error={infoError}
        onRefresh={onRefreshInfo}
      />
    </div>
  );
}

export function SettingsGuidePage({ onNotify, onAuthChanged }: SettingsGuidePageProps) {
  const notify = useCallback<NotifyFn>(
    (type, msg) => {
      onNotify?.(type, msg);
    },
    [onNotify]
  );

  const [activeTab, setActiveTab] = useState<'guide' | 'settings'>('guide');
  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(true);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [settings, setSettings] = useState<ProxySettings | null>(null);
  const [loadingSettings, setLoadingSettings] = useState(true);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const loadSystemInfo = useCallback(async (silent = false) => {
    if (!silent) setLoadingInfo(true);
    try {
      const info = await api.getSystemInfo();
      setSystemInfo(info);
      setInfoError(null);
    } catch (err) {
      setInfoError(getErrorMessage(err));
    } finally {
      if (!silent) setLoadingInfo(false);
    }
  }, []);

  const loadSettings = useCallback(async (silent = false) => {
    if (!silent) setLoadingSettings(true);
    try {
      const data = await api.getSettings();
      setSettings(data);
      setSettingsError(null);
    } catch (err) {
      setSettingsError(getErrorMessage(err));
    } finally {
      if (!silent) setLoadingSettings(false);
    }
  }, []);

  useEffect(() => {
    void loadSystemInfo();
    void loadSettings();
  }, [loadSystemInfo, loadSettings]);

  const handleRefreshAll = async () => {
    setRefreshing(true);
    await Promise.allSettled([loadSystemInfo(true), loadSettings(true)]);
    setRefreshing(false);
  };

  return (
    <div className="mx-auto w-full max-w-7xl">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div className="flex items-start gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-sky-500/10 text-sky-300 ring-1 ring-inset ring-sky-500/20">
            <BookOpen className="h-[18px] w-[18px]" />
          </div>
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-50 sm:text-2xl">
              接入指南与系统设置
            </h1>
            <p className="mt-0.5 text-sm text-slate-400">
              内网 API 接入示例、代理安全策略与系统运行信息
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-slate-800 bg-slate-900/70 p-1">
            <button
              type="button"
              onClick={() => setActiveTab('guide')}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                activeTab === 'guide'
                  ? 'bg-sky-500/15 text-sky-200 shadow-sm ring-1 ring-inset ring-sky-500/30'
                  : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
              }`}
            >
              <BookOpen className="h-4 w-4" />
              内网接入指南
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('settings')}
              className={`inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-sm font-medium transition ${
                activeTab === 'settings'
                  ? 'bg-sky-500/15 text-sky-200 shadow-sm ring-1 ring-inset ring-sky-500/30'
                  : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200'
              }`}
            >
              <ShieldCheck className="h-4 w-4" />
              代理与安全设置
            </button>
          </div>

          <button
            type="button"
            onClick={() => void handleRefreshAll()}
            disabled={refreshing}
            className={BTN_SECONDARY}
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            刷新
          </button>
        </div>
      </div>

      {activeTab === 'guide' ? (
        <IntegrationGuideSection
          systemInfo={systemInfo}
          loading={loadingInfo}
          error={infoError}
          onRefresh={() => void loadSystemInfo()}
          onNotify={notify}
        />
      ) : (
        <SettingsSection
          settings={settings}
          loading={loadingSettings}
          error={settingsError}
          onSettingsSaved={setSettings}
          onReloadSettings={() => loadSettings(true)}
          systemInfo={systemInfo}
          loadingInfo={loadingInfo}
          infoError={infoError}
          onRefreshInfo={() => void loadSystemInfo()}
          onAuthChanged={onAuthChanged}
          onNotify={notify}
        />
      )}
    </div>
  );
}
