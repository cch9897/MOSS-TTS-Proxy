// Official MOSS API TTS / Dialogue / Voice Design catalog & voice filter taxonomies
// Derived from https://platform.moss.cn/docs/reference/*

export interface MossModelOption {
  id: string;
  label: string;
  category: 'tts' | 'ttsd' | 'voice_design';
  isSnapshot?: boolean;
  supportsStream: boolean;
  supportsLanguage: boolean;
  supportsPause: boolean;
  supportsExpectedDuration: boolean;
  description: string;
}

export const MOSS_TTS_MODELS: MossModelOption[] = [
  {
    id: 'moss-tts-2.0-flash-preview',
    label: 'MOSS-TTS 2.0 Flash Preview (推荐)',
    category: 'tts',
    supportsStream: true,
    supportsLanguage: true,
    supportsPause: true,
    supportsExpectedDuration: true,
    description: '稳定 model ID，高速高保真，支持流式/非流式、停顿与拼音/IPA 读音控制。',
  },
  {
    id: 'moss-tts-2.0-pro-preview',
    label: 'MOSS-TTS 2.0 Pro Preview (旗舰)',
    category: 'tts',
    supportsStream: true,
    supportsLanguage: true,
    supportsPause: true,
    supportsExpectedDuration: false,
    description: '旗舰高表现力语音合成，支持流式/非流式，建议显式指定语言。',
  },
  {
    id: 'moss-tts-1.5-flash',
    label: 'MOSS-TTS 1.5 Flash',
    category: 'tts',
    supportsStream: true,
    supportsLanguage: true,
    supportsPause: true,
    supportsExpectedDuration: true,
    description: '成熟稳定的 1.5 Flash 版本，支持粤语及 30+ 语种与流式输出。',
  },
  {
    id: 'moss-tts-1.0-pro',
    label: 'MOSS-TTS 1.0 Pro',
    category: 'tts',
    supportsStream: false,
    supportsLanguage: false,
    supportsPause: false,
    supportsExpectedDuration: true,
    description: '经典 1.0 Pro 稳定版本，仅支持非流式输出。',
  },
  {
    id: 'moss-tts-2.0-flash-preview-2026-11-04',
    label: 'MOSS-TTS 2.0 Flash Preview (2026-11-04)',
    category: 'tts',
    isSnapshot: true,
    supportsStream: true,
    supportsLanguage: true,
    supportsPause: true,
    supportsExpectedDuration: true,
    description: 'Snapshot 版本，用于复现固定版本输出。',
  },
  {
    id: 'moss-tts-2.0-pro-preview-2026-12-15',
    label: 'MOSS-TTS 2.0 Pro Preview (2026-12-15)',
    category: 'tts',
    isSnapshot: true,
    supportsStream: true,
    supportsLanguage: true,
    supportsPause: true,
    supportsExpectedDuration: false,
    description: 'Snapshot 版本，用于复现固定版本输出。',
  },
  {
    id: 'moss-tts-1.5-flash-2026-06-26',
    label: 'MOSS-TTS 1.5 Flash (2026-06-26)',
    category: 'tts',
    isSnapshot: true,
    supportsStream: true,
    supportsLanguage: true,
    supportsPause: true,
    supportsExpectedDuration: true,
    description: 'Snapshot 版本，用于复现固定版本输出。',
  },
  {
    id: 'moss-tts-1.0-pro-2026-02-07',
    label: 'MOSS-TTS 1.0 Pro (2026-02-07)',
    category: 'tts',
    isSnapshot: true,
    supportsStream: false,
    supportsLanguage: false,
    supportsPause: false,
    supportsExpectedDuration: true,
    description: 'Snapshot 版本，用于复现固定版本输出。',
  },
];

export const MOSS_TTSD_MODELS: MossModelOption[] = [
  {
    id: 'moss-ttsd-1.0',
    label: 'MOSS-TTSD 1.0 (多人对话推荐)',
    category: 'ttsd',
    supportsStream: false,
    supportsLanguage: false,
    supportsPause: false,
    supportsExpectedDuration: false,
    description: '多人对话与播客剧本合成，支持定义多角色与分段台词。',
  },
  {
    id: 'moss-ttsd-1.0-2026-03-20',
    label: 'MOSS-TTSD 1.0 (2026-03-20)',
    category: 'ttsd',
    isSnapshot: true,
    supportsStream: false,
    supportsLanguage: false,
    supportsPause: false,
    supportsExpectedDuration: false,
    description: 'Snapshot 版本，用于复现固定版本输出。',
  },
];

export const MOSS_VOICE_DESIGN_MODELS: MossModelOption[] = [
  {
    id: 'moss-voice-design-2.0',
    label: 'MOSS Voice Design 2.0 (推荐)',
    category: 'voice_design',
    supportsStream: false,
    supportsLanguage: false,
    supportsPause: false,
    supportsExpectedDuration: false,
    description: '通过自然语言声音描述生成音色与试听音频，支持一键保存为 voice_id。',
  },
  {
    id: 'moss-voice-design-2.0-2026-11-05',
    label: 'MOSS Voice Design 2.0 (2026-11-05)',
    category: 'voice_design',
    isSnapshot: true,
    supportsStream: false,
    supportsLanguage: false,
    supportsPause: false,
    supportsExpectedDuration: false,
    description: 'Snapshot 版本，用于复现固定版本输出。',
  },
];

export const ALL_MOSS_MODELS: MossModelOption[] = [
  ...MOSS_TTS_MODELS,
  ...MOSS_TTSD_MODELS,
  ...MOSS_VOICE_DESIGN_MODELS,
];

export const AUDIO_RESPONSE_FORMATS = [
  { value: 'mp3', label: 'MP3 (推荐)', mime: 'audio/mpeg' },
  { value: 'wav', label: 'WAV (无损)', mime: 'audio/wav' },
  { value: 'pcm', label: 'PCM (原始流)', mime: 'audio/pcm' },
  { value: 'flac', label: 'FLAC (无损压缩)', mime: 'audio/flac' },
  { value: 'aac', label: 'AAC', mime: 'audio/aac' },
  { value: 'opus', label: 'Opus', mime: 'audio/opus' },
] as const;

export const VOICE_DESIGN_SAMPLE_RATES = [16000, 24000, 48000] as const;

export const TTS_LANGUAGES_V2 = [
  { value: '', label: '自动识别 (Auto)' },
  { value: 'Chinese', label: '中文 (Chinese)' },
  { value: 'English', label: '英语 (English)' },
  { value: 'Japanese', label: '日语 (Japanese)' },
  { value: 'Korean', label: '韩语 (Korean)' },
  { value: 'French', label: '法语 (French)' },
  { value: 'German', label: '德语 (German)' },
  { value: 'Spanish (Spain)', label: '西班牙语 (Spanish (Spain))' },
  { value: 'Portuguese (Portugal)', label: '葡萄牙语 (Portuguese (Portugal))' },
  { value: 'Russian', label: '俄语 (Russian)' },
  { value: 'Italian', label: '意大利语 (Italian)' },
  { value: 'Arabic', label: '阿拉伯语 (Arabic)' },
  { value: 'Hindi', label: '印地语 (Hindi)' },
  { value: 'Indonesian', label: '印度尼西亚语 (Indonesian)' },
  { value: 'Malay', label: '马来语 (Malay)' },
  { value: 'Thai', label: '泰语 (Thai)' },
  { value: 'Vietnamese', label: '越南语 (Vietnamese)' },
  { value: 'Turkish', label: '土耳其语 (Turkish)' },
  { value: 'Polish', label: '波兰语 (Polish)' },
  { value: 'Dutch', label: '荷兰语 (Dutch)' },
  { value: 'Swedish', label: '瑞典语 (Swedish)' },
  { value: 'Norwegian', label: '挪威语 (Norwegian)' },
  { value: 'Danish', label: '丹麦语 (Danish)' },
  { value: 'Finnish', label: '芬兰语 (Finnish)' },
  { value: 'Greek', label: '希腊语 (Greek)' },
  { value: 'Czech', label: '捷克语 (Czech)' },
  { value: 'Hungarian', label: '匈牙利语 (Hungarian)' },
  { value: 'Romanian', label: '罗马尼亚语 (Romanian)' },
  { value: 'Ukrainian', label: '乌克兰语 (Ukrainian)' },
  { value: 'Farsi', label: '波斯语 (Farsi)' },
  { value: 'Filipino', label: '菲律宾语 (Filipino)' },
] as const;

export const TTS_LANGUAGES_V15 = [
  { value: '', label: '自动识别 (Auto)' },
  { value: 'Chinese', label: '中文 (Chinese)' },
  { value: 'Cantonese', label: '粤语 (Cantonese)' },
  { value: 'English', label: '英语 (English)' },
  { value: 'Japanese', label: '日语 (Japanese)' },
  { value: 'Korean', label: '韩语 (Korean)' },
  { value: 'French', label: '法语 (French)' },
  { value: 'German', label: '德语 (German)' },
  { value: 'Spanish', label: '西班牙语 (Spanish)' },
  { value: 'Portuguese', label: '葡萄牙语 (Portuguese)' },
  { value: 'Russian', label: '俄语 (Russian)' },
  { value: 'Italian', label: '意大利语 (Italian)' },
  { value: 'Arabic', label: '阿拉伯语 (Arabic)' },
  { value: 'Hindi', label: '印地语 (Hindi)' },
  { value: 'Thai', label: '泰语 (Thai)' },
  { value: 'Vietnamese', label: '越南语 (Vietnamese)' },
] as const;

// Public voice 7-dimension filter taxonomies (GET /v1/audio/voices/public)
export const VOICE_FILTER_LANGUAGES = [
  { key: 'zh-CN', label: '中文' },
  { key: 'en-US', label: '英文' },
  { key: 'ja-JP', label: '日文' },
  { key: 'ko-KR', label: '韩文' },
  { key: 'french', label: '法语' },
  { key: 'german', label: '德语' },
  { key: 'spanish', label: '西班牙语' },
  { key: 'pt-PT', label: '葡萄牙语' },
  { key: 'russian', label: '俄语' },
  { key: 'polish', label: '波兰语' },
  { key: 'norwegian', label: '挪威语' },
  { key: 'farsi', label: '波斯语' },
] as const;

export const VOICE_FILTER_ACCENTS = [
  { key: 'standard-mandarin', label: '普通话', lang: 'zh-CN' },
  { key: 'cantonese', label: '粤语', lang: 'zh-CN' },
  { key: 'taiwan', label: '台湾口音', lang: 'zh-CN' },
  { key: 'beijing', label: '北京口音', lang: 'zh-CN' },
  { key: 'dongbei', label: '东北话', lang: 'zh-CN' },
  { key: 'sichuan', label: '四川口音', lang: 'zh-CN' },
  { key: 'henan', label: '河南口音', lang: 'zh-CN' },
  { key: 'guangxi', label: '广西口音', lang: 'zh-CN' },
  { key: 'american', label: '美式英语', lang: 'en-US' },
  { key: 'british', label: '英式英语', lang: 'en-US' },
  { key: 'australian-english', label: '澳式英语', lang: 'en-US' },
  { key: 'standard-japanese', label: '标准日语', lang: 'ja-JP' },
  { key: 'kansai-japanese', label: '关西日语', lang: 'ja-JP' },
  { key: 'standard-korean', label: '标准韩语', lang: 'ko-KR' },
] as const;

export const VOICE_FILTER_GENDERS = [
  { key: 'female', label: '女性' },
  { key: 'male', label: '男性' },
  { key: 'neutral', label: '中性' },
] as const;

export const VOICE_FILTER_AGE_RANGES = [
  { key: 'child', label: '幼年' },
  { key: 'juvenile', label: '少年' },
  { key: 'adult', label: '青年' },
  { key: 'middle', label: '中年' },
  { key: 'elder', label: '老年' },
] as const;

export const VOICE_FILTER_SCENES = [
  { key: 'natural_speech', label: '自然口语' },
  { key: 'podcast', label: '播客' },
  { key: 'audiobook', label: '有声书' },
  { key: 'customer_service', label: '智能客服' },
  { key: 'news_broadcast', label: '新闻播报' },
  { key: 'narration', label: '旁白' },
  { key: 'education', label: '教育' },
  { key: 'anime', label: '动漫' },
  { key: 'character_dubbing', label: '角色配音' },
  { key: 'audio_drama', label: '广播剧' },
  { key: 'game', label: '游戏' },
  { key: 'advertising', label: '广告' },
  { key: 'documentary', label: '纪录片' },
  { key: 'digital_human', label: '数字人' },
  { key: 'live_stream', label: '直播' },
  { key: 'social_media', label: '社交媒体' },
] as const;

export const VOICE_FILTER_STYLES = [
  { key: 'natural', label: '自然' },
  { key: 'gentle', label: '温柔' },
  { key: 'warm', label: '温暖亲近' },
  { key: 'calm', label: '沉稳' },
  { key: 'professional', label: '专业' },
  { key: 'bright', label: '明亮' },
  { key: 'lively', label: '活泼' },
  { key: 'sweet', label: '甜美' },
  { key: 'magnetic', label: '磁性' },
  { key: 'mature_sister', label: '御姐感' },
  { key: 'youthful', label: '少年感' },
  { key: 'confident', label: '自信有力' },
  { key: 'playful', label: '俏皮' },
  { key: 'funny', label: '搞笑' },
  { key: 'aloof', label: '高冷' },
  { key: 'ancient_style', label: '古风' },
  { key: 'passionate', label: '热血' },
  { key: 'mysterious', label: '神秘' },
] as const;

export const VOICE_FILTER_TONES = [
  { key: 'clear', label: '清亮' },
  { key: 'rounded', label: '圆润' },
  { key: 'deep', label: '浑厚' },
  { key: 'low', label: '低沉' },
  { key: 'breathy', label: '气声' },
  { key: 'hoarse', label: '沙哑' },
  { key: 'rough', label: '粗粝' },
  { key: 'sweet', label: '甜美' },
  { key: 'magnetic', label: '磁性' },
  { key: 'gentle', label: '温柔' },
] as const;
