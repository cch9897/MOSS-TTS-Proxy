# MOSS-TTS-Proxy

面向内网部署的 **MOSS TTS 一体化代理服务**：在一个进程内同时提供内网反向代理（Intranet Reverse Proxy）、Web Dashboard、语音合成 Playground 与基于 SQLite 的用量分析（Usage Analytics）。

内网业务只需访问本服务暴露的 `http://<proxy-ip>:8787`，由本服务统一托管 MOSS 上游 API Key、内网客户端 Key、限流配额与调用审计，无需在业务侧暴露或分发真实上游密钥。

---

## 项目简介

MOSS-TTS-Proxy 将「上游密钥管理 + 内网 API 网关 + 可视化管理台 + 在线试听工作台 + 调用日志分析」整合为一个可自托管的单体应用：

- **上游集中托管**：MOSS 上游 API Key 仅保存在服务端 SQLite 中，支持多 Key 上游池。
- **内网统一入口**：完整代理 MOSS 语音相关 `/v1/*` 接口，兼容原有 MOSS API 调用方式。
- **内网权限治理**：为不同团队/项目签发独立的内网 Client Key，可配置 RPM、每日请求/字符配额与 IP CIDR 白名单。
- **Web 可视化**：内置 React Dashboard 与 Audio Playground，支持在线合成、试听、音色浏览与音色克隆。
- **用量可观测**：自动记录每次调用的模型、音色、延迟、Token、字符数、状态码与错误信息，并提供图表统计与日志导出。

---

## 核心特性

- **Intranet Reverse Proxy（内网反向代理）**
  - 完整代理以下 MOSS 接口：
    - `POST /v1/audio/speech` — 单人语音合成
    - `POST /v1/audio/speech/speakers` — 多人对话语音合成
    - `POST /v1/audio/voice/generations` — 音色设计（Voice Design）
    - `POST /v1/audio/voices` — 音色注册/克隆（Voice Clone，multipart 上传）
    - `GET /v1/audio/voices/public`、`GET /v1/audio/voices/private` — 公开/私有音色查询
    - `GET /v1/audio/tasks/{id}` — 异步任务状态查询
    - `GET /v1/models` — 可用模型列表
  - 支持非流式音频二进制、JSON URL 交付、原始 **PCM 流式**与 **SSE 流式**（`text/event-stream`）透传。
  - 实时解析并追踪 Token 与字符用量（同步 JSON 的 `usage`、SSE `speech.audio.done` 事件、异步任务查询结果）。
  - 透传客户端自定义 Header（如 `Platform`），自动注入上游鉴权，并回传 `X-Moss-Proxy-Request-Id` / `X-Moss-Proxy-Upstream` 便于排障。

- **Multi-Upstream Key Pool & Failover（多上游密钥池与故障转移）**
  - 可配置多个 MOSS 上游（`base_url` + `api_key`），支持启用/禁用、优先级（priority）与权重（weight）。
  - 遇到 `429 / 502 / 503 / 504` 或网络异常时自动切换其他可用上游重试。
  - 支持一键连通性测试（`/v1/models` 探测）与上游健康状态记录（healthy / degraded / error）。

- **Intranet Client Key 管理（内网客户端密钥）**
  - 为内网调用方签发独立 Client Key（仅创建时展示一次明文，服务端仅存哈希）。
  - 支持 **RPM 限流**、**每日请求数配额**、**每日字符数配额** 与模型白名单。
  - 支持全局 **IP / CIDR 白名单**（`IP_ALLOWLIST`），拒绝不在白名单内的来源 IP。
  - 可通过 `REQUIRE_CLIENT_KEY=true` 强制 `/v1/*` 鉴权，或设为 `false` 在可信内网免 Key 调用。

- **Full Web Dashboard & Voice Synthesis Playground**
  - Dashboard：请求量、成功率、平均/P95 延迟、TTFB、Token 与字符消耗趋势、按模型/端点/客户端 Key 分布（Recharts 图表）。
  - 语音合成 Playground：
    - 单音色 TTS（流式/非流式、MP3/WAV/PCM 等格式、停顿与语速/时长控制）
    - 多说话人对话（MOSS-TTSD，多角色台词分段）
    - 音色设计 Voice Design（自然语言描述生成音色与试听，并保存为可复用 `voice_id`）
    - 音色克隆 Voice Clone（上传参考音频，或直接使用浏览器 **麦克风录音**）
  - 音色库：公开/私有音色检索、七维筛选、试听并一键带入 Playground。
  - 调用日志：按状态、来源、模型、端点、客户端 Key、时间范围筛选，支持 JSON / CSV 导出与定期清理。

---

## 快速开始

### 环境要求

- **Node.js**：`>= 22.13.0`（推荐 Node.js 24，内置 `node:sqlite`）
- **pnpm**：10.x
- 首次启动后需在 Dashboard 中配置至少一个可用的 MOSS 上游 API Key，或通过 `MOSS_API_KEY` 环境变量注入。

### 本地运行

```bash
# 1. 安装依赖
pnpm install

# 2. 准备环境变量（可按需修改）
cp .env.example .env

# 3. 开发模式（Server :8787 + Vite :5173，带热更新）
pnpm dev
# 或仅启动后端 / 前端
pnpm dev:server
pnpm dev:web

# 4. 生产构建并启动
pnpm build
pnpm start
```

启动后访问：

- Dashboard / Playground：`http://<proxy-ip>:8787`
- 代理 Base URL：`http://<proxy-ip>:8787/v1`
- 健康检查：`http://<proxy-ip>:8787/health`

其他脚本：

```bash
pnpm typecheck   # TypeScript 类型检查
pnpm test        # 运行测试
```

### Docker 部署

#### 方式一：直接拉取 GitHub CI 构建的官方镜像（推荐，支持 `linux/amd64` 与 `linux/arm64`）

```bash
# 拉取最新镜像
docker pull ghcr.io/cch9897/moss-tts-proxy:latest

# 一键启动（数据持久化在当前目录 ./data）
docker run -d \
  --name moss-tts-proxy \
  --restart unless-stopped \
  -p 8787:8787 \
  -v "$(pwd)/data:/app/data" \
  -e MOSS_API_KEY="你的MOSS_API_KEY（可选，也可在网页端添加）" \
  -e ADMIN_PASSWORD="你的控制台登录密码（留空则内网免密访问）" \
  -e REQUIRE_CLIENT_KEY="true" \
  ghcr.io/cch9897/moss-tts-proxy:latest
```

或使用 `docker compose` 直接拉取启动：

```bash
# 拉取预构建镜像并后台启动
docker compose pull && docker compose up -d

# 查看日志
docker compose logs -f moss-tts-proxy

# 更新到最新版本
docker compose pull && docker compose up -d

# 停止
docker compose down
```

#### 方式二：本地从源码构建镜像

```bash
docker compose up -d --build
# 或手动构建
docker build -t moss-tts-proxy .
```

启动后验证健康状态：

```bash
curl http://127.0.0.1:8787/health
```

容器内置以下默认配置与健康检查：

- `HOST=0.0.0.0`、`PORT=8787`
- `DATABASE_PATH=/app/data/moss-proxy.db`
- `HEALTHCHECK`：请求 `http://127.0.0.1:8787/health`
- 镜像采用 `node:24-alpine` 多阶段构建，运行阶段仅安装生产依赖，同时包含 `dist/server` 与 `dist/public`。

---

## 环境变量

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `HOST` | `0.0.0.0` | 服务监听地址；`0.0.0.0` 表示对局域网/内网开放 |
| `PORT` | `8787` | 服务监听端口 |
| `DATABASE_PATH` | `./data/moss-proxy.db` | SQLite 数据库文件路径（Docker 中为 `/app/data/moss-proxy.db`） |
| `MOSS_UPSTREAM_BASE_URL` | `https://api.moss.cn` | 默认 MOSS 上游 API 地址 |
| `MOSS_API_KEY` | 空 | 可选。首次启动且上游池为空时，自动写入一个默认上游 |
| `ADMIN_PASSWORD` | 空 | Dashboard 管理密码；留空表示可信内网免密访问，建议公网/多人环境设置强密码 |
| `SESSION_SECRET` | 空 | 管理会话签名密钥；留空时自动生成并持久化到 SQLite |
| `REQUIRE_CLIENT_KEY` | `true` | 是否要求 `/v1/*` 请求携带内网 Client Key（推荐 `true`） |
| `IP_ALLOWLIST` | 空 | 允许访问的客户端 IP / CIDR，逗号分隔；留空表示不限制。示例：`127.0.0.1,10.0.0.0/8,192.168.0.0/16` |
| `UPSTREAM_TIMEOUT_MS` | `180000` | 上游请求超时时间（毫秒），长语音合成默认 3 分钟 |
| `LOG_INPUT_TEXT` | `true` | 是否在调用日志中保存截断后的输入文本预览 |
| `LOG_RETENTION_DAYS` | `30` | 请求日志保留天数；`0` 表示永久保留 |

> 提示：`MOSS_API_KEY` 仅在首次启动且上游池为空时用于初始化；后续可在 Dashboard 中随时新增、替换或禁用上游 Key。部分运行期策略（如 IP 白名单、超时、日志保留天数、CORS）也可在 Dashboard 设置页修改。

---

## 内网 API 使用示例

所有示例均通过内网代理地址 `http://<proxy-ip>:8787` 调用，由代理自动转发到 MOSS 上游。

### 鉴权方式

1. 打开 `http://<proxy-ip>:8787`，在 Dashboard 中：
   - 配置上游 MOSS API Key（上游管理）
   - 创建内网客户端 Key（客户端密钥管理），保存仅展示一次的明文 Key
2. 调用 `/v1/*` 时携带客户端 Key：

```http
Authorization: Bearer <CLIENT_KEY>
```

也支持以下 Header：

```http
X-API-Key: <CLIENT_KEY>
```

> 当 `REQUIRE_CLIENT_KEY=false` 时可省略 Key；如果 Key 配置了 RPM 或每日配额，超限将返回 `429` 及 `Retry-After`。

### 1. 单人语音合成（Single-Voice TTS）

接口：`POST /v1/audio/speech`

#### cURL

```bash
curl -X POST "http://<proxy-ip>:8787/v1/audio/speech" \
  -H "Authorization: Bearer <CLIENT_KEY>" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "moss-tts-2.0-flash-preview",
    "input": "欢迎使用 MOSS-TTS-Proxy。[pause 0.8s]现在开始生成语音。",
    "voice_id": "<VOICE_ID>",
    "response_format": "mp3",
    "delivery_method": "url"
  }'
```

#### Python

```python
import requests

BASE_URL = "http://<proxy-ip>:8787"
CLIENT_KEY = "<CLIENT_KEY>"

response = requests.post(
    f"{BASE_URL}/v1/audio/speech",
    headers={
        "Authorization": f"Bearer {CLIENT_KEY}",
        "Content-Type": "application/json",
    },
    json={
        "model": "moss-tts-2.0-flash-preview",
        "input": "欢迎使用 MOSS-TTS-Proxy。",
        "voice_id": "<VOICE_ID>",
        "response_format": "mp3",
        "delivery_method": "url",
    },
    timeout=180,
)
response.raise_for_status()
print(response.json())
```

#### TypeScript

```ts
const response = await fetch("http://<proxy-ip>:8787/v1/audio/speech", {
  method: "POST",
  headers: {
    Authorization: "Bearer <CLIENT_KEY>",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    model: "moss-tts-2.0-flash-preview",
    input: "欢迎使用 MOSS-TTS-Proxy。",
    voice_id: "<VOICE_ID>",
    response_format: "mp3",
    delivery_method: "url",
  }),
});

if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
console.log(await response.json());
```

> - `delivery_method: "url"` 返回包含音频 URL 与 `usage` 的 JSON；省略 `delivery_method` 或设为 `"audio"` 时直接返回音频二进制（可按 `Content-Type` 保存为 `.mp3/.wav`）。
> - 支持 `language`、`expected_duration_sec`、`[pause 1.0s]` 停顿标记以及拼音/IPA 读音控制（具体能力随模型版本不同）。

### 2. SSE 流式输出（SSE Streaming）

接口：`POST /v1/audio/speech`（`stream: true`）

- `stream_format: "sse"`：返回 `text/event-stream`，每帧为 `data: JSON`，包含 `speech.created`、`speech.audio.delta`、`speech.audio.done` 等事件，最终用量在 `speech.audio.done.usage` 中。
- `stream_format: "audio"`（默认）：返回原始 PCM 字节流，可通过响应头 `X-Audio-Sample-Rate` 等解析音频参数。
- 流式请求必须使用 `response_format: "pcm"`，代理会实时统计 Token/字符用量并写入日志。

#### cURL

```bash
curl -N -X POST "http://<proxy-ip>:8787/v1/audio/speech" \
  -H "Authorization: Bearer <CLIENT_KEY>" \
  -H "Content-Type: application/json" \
  -H "Accept: text/event-stream" \
  -d '{
    "model": "moss-tts-2.0-pro-preview",
    "input": "欢迎使用 MOSS-TTS-Proxy 的流式语音合成。",
    "language": "Chinese",
    "voice_id": "<VOICE_ID>",
    "stream": true,
    "response_format": "pcm",
    "stream_format": "sse"
  }'
```

#### Python

```python
import json
import requests

BASE_URL = "http://<proxy-ip>:8787"
CLIENT_KEY = "<CLIENT_KEY>"

with requests.post(
    f"{BASE_URL}/v1/audio/speech",
    headers={
        "Authorization": f"Bearer {CLIENT_KEY}",
        "Content-Type": "application/json",
        "Accept": "text/event-stream",
    },
    json={
        "model": "moss-tts-2.0-pro-preview",
        "input": "欢迎使用 MOSS-TTS-Proxy 的流式语音合成。",
        "language": "Chinese",
        "voice_id": "<VOICE_ID>",
        "stream": True,
        "response_format": "pcm",
        "stream_format": "sse",
    },
    stream=True,
    timeout=180,
) as response:
    response.raise_for_status()
    for line in response.iter_lines(decode_unicode=True):
        if not line or not line.startswith("data:"):
            continue
        data = line[5:].strip()
        if not data or data == "[DONE]":
            continue
        event = json.loads(data)
        if event.get("type") == "speech.audio.done":
            print("usage:", event.get("usage"))
```

#### TypeScript

```ts
const response = await fetch("http://<proxy-ip>:8787/v1/audio/speech", {
  method: "POST",
  headers: {
    Authorization: "Bearer <CLIENT_KEY>",
    "Content-Type": "application/json",
    Accept: "text/event-stream",
  },
  body: JSON.stringify({
    model: "moss-tts-2.0-pro-preview",
    input: "欢迎使用 MOSS-TTS-Proxy 的流式语音合成。",
    language: "Chinese",
    voice_id: "<VOICE_ID>",
    stream: true,
    response_format: "pcm",
    stream_format: "sse",
  }),
});

if (!response.ok || !response.body) {
  throw new Error(`HTTP ${response.status}: ${await response.text()}`);
}

const reader = response.body.getReader();
const decoder = new TextDecoder();
let buffer = "";

while (true) {
  const { done, value } = await reader.read();
  if (done) break;
  buffer += decoder.decode(value, { stream: true });
  const lines = buffer.split(/\r?\n/);
  buffer = lines.pop() ?? "";

  for (const line of lines) {
    if (!line.startsWith("data:")) continue;
    const raw = line.slice(5).trim();
    if (!raw || raw === "[DONE]") continue;
    const event = JSON.parse(raw);
    if (event.type === "speech.audio.done") {
      console.log("usage:", event.usage);
    }
  }
}
```

> 如需原始 PCM 流（低延迟播放链路），将 `stream_format` 改为 `"audio"` 并直接按字节流读取即可。

### 3. 多人对话合成（Multi-Speaker Dialogue）

接口：`POST /v1/audio/speech/speakers`

使用 `speakers` 定义说话人（`id` + `voice_id`），并使用 `segments` 指定每段台词的说话人与文本。

#### cURL

```bash
curl -X POST "http://<proxy-ip>:8787/v1/audio/speech/speakers" \
  -H "Authorization: Bearer <CLIENT_KEY>" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "moss-ttsd-1.0",
    "speakers": [
      { "id": "speaker_a", "voice_id": "<VOICE_ID_A>" },
      { "id": "speaker_b", "voice_id": "<VOICE_ID_B>" }
    ],
    "segments": [
      { "speaker": "speaker_a", "text": "诶，我最近看了一篇讲人工智能的文章，还挺有意思的，想跟你聊聊。" },
      { "speaker": "speaker_b", "text": "哦？是吗，关于啥的啊？" }
    ],
    "response_format": "mp3",
    "delivery_method": "url"
  }'
```

#### Python

```python
import requests

BASE_URL = "http://<proxy-ip>:8787"
CLIENT_KEY = "<CLIENT_KEY>"

response = requests.post(
    f"{BASE_URL}/v1/audio/speech/speakers",
    headers={
        "Authorization": f"Bearer {CLIENT_KEY}",
        "Content-Type": "application/json",
    },
    json={
        "model": "moss-ttsd-1.0",
        "speakers": [
            {"id": "speaker_a", "voice_id": "<VOICE_ID_A>"},
            {"id": "speaker_b", "voice_id": "<VOICE_ID_B>"},
        ],
        "segments": [
            {"speaker": "speaker_a", "text": "诶，我最近看了一篇讲人工智能的文章，还挺有意思的，想跟你聊聊。"},
            {"speaker": "speaker_b", "text": "哦？是吗，关于啥的啊？"},
        ],
        "response_format": "mp3",
        "delivery_method": "url",
    },
    timeout=180,
)
response.raise_for_status()
print(response.json())
```

#### TypeScript

```ts
const response = await fetch("http://<proxy-ip>:8787/v1/audio/speech/speakers", {
  method: "POST",
  headers: {
    Authorization: "Bearer <CLIENT_KEY>",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    model: "moss-ttsd-1.0",
    speakers: [
      { id: "speaker_a", voice_id: "<VOICE_ID_A>" },
      { id: "speaker_b", voice_id: "<VOICE_ID_B>" },
    ],
    segments: [
      { speaker: "speaker_a", text: "诶，我最近看了一篇讲人工智能的文章，还挺有意思的，想跟你聊聊。" },
      { speaker: "speaker_b", text: "哦？是吗，关于啥的啊？" },
    ],
    response_format: "mp3",
    delivery_method: "url",
  }),
});

if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
console.log(await response.json());
```

### 4. 音色设计（Voice Design）

接口：`POST /v1/audio/voice/generations`

通过自然语言 `instruction` 描述声音特征，并由 `input` 提供试听文本。同步 URL 模式且 `create_voice: true` 时可保存并返回新的 `voice_id`。

#### cURL

```bash
curl -X POST "http://<proxy-ip>:8787/v1/audio/voice/generations" \
  -H "Authorization: Bearer <CLIENT_KEY>" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "moss-voice-design-2.0",
    "input": "欢迎来到今晚的节目。",
    "instruction": "一个温柔、自然、略带微笑感的年轻女声",
    "delivery_method": "url",
    "response_format": "wav",
    "sample_rate": 48000,
    "create_voice": true
  }'
```

#### Python

```python
import requests

BASE_URL = "http://<proxy-ip>:8787"
CLIENT_KEY = "<CLIENT_KEY>"

response = requests.post(
    f"{BASE_URL}/v1/audio/voice/generations",
    headers={
        "Authorization": f"Bearer {CLIENT_KEY}",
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
result = response.json()
print("audio url:", result.get("url"))
print("voice_id:", result.get("voice_id"))
```

#### TypeScript

```ts
const response = await fetch("http://<proxy-ip>:8787/v1/audio/voice/generations", {
  method: "POST",
  headers: {
    Authorization: "Bearer <CLIENT_KEY>",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    model: "moss-voice-design-2.0",
    input: "欢迎来到今晚的节目。",
    instruction: "一个温柔、自然、略带微笑感的年轻女声",
    delivery_method: "url",
    response_format: "wav",
    sample_rate: 48000,
    create_voice: true,
  }),
});

if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
const result = await response.json();
console.log("audio url:", result.url, "voice_id:", result.voice_id);
```

> - 试听文本字段推荐使用 `input`（兼容 `text`，二者不要同时传入）。
> - 仅生成试听时 `delivery_method` 可设为 `"audio"` 或 `"url"` 且不传 `create_voice`；异步任务（`async: true`）只生成试听，不创建音色。

### 5. 音色克隆（Voice Clone / Voice Registration）

接口：`POST /v1/audio/voices`（`multipart/form-data`）

上传参考音频 `audio_sample`（支持 `wav / mp3 / m4a / flac`，不超过 10 MB、最长 30 秒），可选填写音色名称 `name`，返回可复用的 `id` 作为 `voice_id`。

#### cURL

```bash
curl -X POST "http://<proxy-ip>:8787/v1/audio/voices" \
  -H "Authorization: Bearer <CLIENT_KEY>" \
  -F "name=customer-service-voice" \
  -F "audio_sample=@./voice-sample.wav"
```

#### Python

```python
import requests

BASE_URL = "http://<proxy-ip>:8787"
CLIENT_KEY = "<CLIENT_KEY>"

with open("./voice-sample.wav", "rb") as audio_sample:
    response = requests.post(
        f"{BASE_URL}/v1/audio/voices",
        headers={"Authorization": f"Bearer {CLIENT_KEY}"},
        data={"name": "customer-service-voice"},
        files={"audio_sample": audio_sample},
        timeout=180,
    )

response.raise_for_status()
print(response.json())  # 返回的 id 即后续使用的 voice_id
```

#### TypeScript

```ts
import { readFile } from "node:fs/promises";

const bytes = await readFile("./voice-sample.wav");
const form = new FormData();
form.append("name", "customer-service-voice");
form.append("audio_sample", new Blob([bytes]), "voice-sample.wav");

const response = await fetch("http://<proxy-ip>:8787/v1/audio/voices", {
  method: "POST",
  headers: {
    Authorization: "Bearer <CLIENT_KEY>",
  },
  body: form,
});

if (!response.ok) throw new Error(`HTTP ${response.status}: ${await response.text()}`);
console.log(await response.json()); // { id, object: "audio.voice", name, created_at }
```

### 其他常用接口

```bash
# 查询公开音色（支持 keyword、after、limit 及七维筛选）
curl -G "http://<proxy-ip>:8787/v1/audio/voices/public" \
  -H "Authorization: Bearer <CLIENT_KEY>" \
  --data-urlencode "keyword=暖暖" \
  --data-urlencode "language=zh-CN" \
  --data-urlencode "limit=20"

# 查询私有音色（keyword / after / limit）
curl -G "http://<proxy-ip>:8787/v1/audio/voices/private" \
  -H "Authorization: Bearer <CLIENT_KEY>" \
  --data-urlencode "keyword=我的音色"

# 查询异步任务（语音生成 / 音色设计 / 音频转写）
curl "http://<proxy-ip>:8787/v1/audio/tasks/<TASK_ID>" \
  -H "Authorization: Bearer <CLIENT_KEY>"

# 查询模型列表
curl "http://<proxy-ip>:8787/v1/models" \
  -H "Authorization: Bearer <CLIENT_KEY>"
```

### 错误格式与排障

代理与上游错误统一返回 JSON：

```json
{
  "error": {
    "message": "Invalid proxy API key",
    "type": "authentication_error",
    "code": "invalid_api_key"
  }
}
```

常见代理层错误：

| HTTP | `error.code` | 说明 |
| --- | --- | --- |
| `401` | `missing_api_key` / `invalid_api_key` | 未提供或提供了无效的内网 Client Key |
| `403` | `ip_not_allowed` | 来源 IP 不在 `IP_ALLOWLIST` 中 |
| `403` | `key_disabled` | 该 Client Key 已被禁用 |
| `429` | `rate_limit_exceeded` / `daily_quota_exceeded` | 超出 RPM 或每日请求/字符配额，可读取 `Retry-After` |
| `502` | `upstream_error` / `upstream_stream_error` | 所有上游均不可用或上游响应异常 |

响应头 `X-Moss-Proxy-Request-Id` 与 `X-Moss-Proxy-Upstream` 可用于在 Dashboard 日志中定位请求与命中的上游。

---

## 架构概览

```text
                    内网业务 / SDK / cURL / Playground
                                 │
                                 │  http://<proxy-ip>:8787
                                 ▼
                 ┌────────────────────────────────────┐
                 │          MOSS-TTS-Proxy            │
                 │        (Hono, Node 24)             │
                 │                                    │
                 │  /v1/*         反向代理与用量解析     │
                 │  /api/admin/*  管理 API + Playground│
                 │  /             React SPA Dashboard  │
                 │  /health       健康检查              │
                 └───────┬───────────────────┬────────┘
                         │                   │
            ┌────────────▼─────────┐   ┌─────▼─────────────────┐
            │ SQLite (WAL)         │   │ MOSS Upstream Pool    │
            │ • 设置与策略          │   │ 多 API Key / 优先级/权重│
            │ • 上游密钥池          │   │ 失败自动 Failover      │
            │ • 客户端 Key 与配额    │   └─────┬─────────────────┘
            │ • 请求日志 / 用量统计  │         │ HTTPS
            └──────────────────────┘   ┌─────▼─────────────────┐
                                       │  MOSS API (api.moss.cn)│
                                       └───────────────────────┘
```

### 请求流程

1. 客户端携带内网 Client Key 请求 `/v1/*`。
2. 代理中间件完成 IP 白名单校验、Key 校验、RPM 与每日配额检查。
3. 代理解析请求体（模型、音色、输入文本、流式模式等），从上游池按优先级/权重选择健康上游，注入真实 MOSS API Key 并转发。
4. 上游失败（`429/502/503/504` 或网络错误）时自动切换下一个上游重试。
5. 响应支持：
   - **同步音频**：直接透传音频二进制，或透传 JSON URL；
   - **PCM 流式**：透传原始字节流并按响应头解析采样参数；
   - **SSE 流式**：边转发边解析 `data:` 事件，实时提取音频与 `usage`。
6. 请求结束后将状态码、延迟、TTFB、字符数、Token、上游、错误信息等写入 SQLite，并在 Dashboard 中汇总为统计图表与日志明细。

### 技术栈（Tech Stack）

| 层级 | 技术 |
| --- | --- |
| 运行时 | **Node 24**（`node:sqlite` 内置 SQLite，WAL 模式） |
| 服务端框架 | **Hono** + `@hono/node-server` |
| 前端 | **React 19** + TypeScript + Vite |
| 样式 | **Tailwind CSS** v4 |
| 图表 | **Recharts** |
| 构建/开发 | tsup（服务端打包）、tsx、concurrently、Vitest |
| 容器化 | Docker 多阶段构建（`node:24-alpine`）+ Docker Compose |

### 目录结构

```text
MOSS-TTS-Proxy/
├── server/                 # Hono 服务端：代理、管理 API、中间件、SQLite 仓储
├── shared/                 # 前后端共享类型与 MOSS 模型/音色目录
├── web/                    # React 19 Dashboard 与 Audio Playground
├── Dockerfile              # node:24-alpine 多阶段构建
├── docker-compose.yml      # 一键部署（./data 持久化 + 健康检查）
├── .env.example            # 环境变量示例
└── package.json
```

---

## 数据持久化与备份

- 所有配置、上游 Key、客户端 Key、请求日志与统计数据均保存在 `DATABASE_PATH` 指向的 SQLite 文件中（默认 `./data/moss-proxy.db`，Docker 中为 `/app/data/moss-proxy.db`）。
- Docker Compose 将 `./data:/app/data` 挂载到宿主机，容器重建不会丢失数据。
- 备份时请在停止写入后复制整个 `data/` 目录（包含 `.db`、`-wal`、`-shm` 文件），或使用 SQLite 在线备份工具。
- 可通过 `LOG_RETENTION_DAYS` 或 Dashboard 日志清理功能控制历史日志保留周期。

---

## 安全建议

- 生产/多人内网环境务必设置强 `ADMIN_PASSWORD`（或确保 Dashboard 仅在内网可信网段可访问）。
- 保持 `REQUIRE_CLIENT_KEY=true`，为不同业务方分别创建 Client Key 并配置最小必要配额。
- 使用 `IP_ALLOWLIST` 限制仅允许内网网段访问（例如 `10.0.0.0/8,172.16.0.0/12,192.168.0.0/16`）。
- 上游 MOSS API Key 仅保存在服务端数据库中，请限制 `data/` 目录的访问权限并做好备份保护。
- 若暴露在非可信网络，请在代理前增加 HTTPS 反向代理（如 Nginx/Caddy）并限制来源。
