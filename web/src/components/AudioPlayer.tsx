import { useEffect, useRef, useState } from 'react';
import {
  CircleAlert,
  Download,
  LoaderCircle,
  Pause,
  Play,
  RotateCcw,
  Volume2,
  VolumeX,
} from 'lucide-react';

const PLAYBACK_RATES = [0.75, 1, 1.25, 1.5, 2] as const;

export interface AudioPlayerProps {
  src: string;
  title?: string;
  subtitle?: string;
  format?: string;
  autoPlay?: boolean;
  compact?: boolean;
  downloadFileName?: string;
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${String(h).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`;
}

function buildDownloadName(
  downloadFileName: string | undefined,
  title: string | undefined,
  format: string | undefined
): string {
  const ext = (format || 'mp3').toLowerCase().replace(/[^a-z0-9]/g, '') || 'mp3';
  const explicit = downloadFileName?.trim();
  if (explicit) {
    return /\.[a-z0-9]{2,5}$/i.test(explicit) ? explicit : `${explicit}.${ext}`;
  }
  const base = (title || 'moss-audio')
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/\s+/g, ' ')
    .slice(0, 60);
  return `${base || 'moss-audio'}.${ext}`;
}

const EQ_BARS = [0, 1, 2, 3];

export function AudioPlayer({
  src,
  title,
  subtitle,
  format,
  autoPlay = false,
  compact = false,
  downloadFileName,
}: AudioPlayerProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const autoPlayRef = useRef(autoPlay);
  autoPlayRef.current = autoPlay;

  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [loading, setLoading] = useState(Boolean(src));
  const [error, setError] = useState<string | null>(null);

  // Reset all transport state whenever the audio source changes.
  useEffect(() => {
    const audio = audioRef.current;
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setError(null);
    setPlaybackRate(1);
    setLoading(Boolean(src));

    if (!audio) return;
    audio.pause();
    audio.playbackRate = 1;
    try {
      audio.currentTime = 0;
    } catch {
      // Ignore: some streams are not seekable before metadata loads.
    }

    if (!src) return;
    audio.load();

    if (autoPlayRef.current) {
      const promise = audio.play();
      if (promise) {
        promise.catch(() => {
          // Autoplay may be blocked by the browser or the source may have failed.
          setLoading(false);
          setPlaying(false);
        });
      }
    }
  }, [src]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = volume;
    audio.muted = muted;
  }, [volume, muted, src]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = playbackRate;
  }, [playbackRate, src]);

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio || !src) return;
    if (playing) {
      audio.pause();
      return;
    }
    if (error) {
      setError(null);
      audio.load();
    }
    setLoading(true);
    const promise = audio.play();
    if (promise) {
      promise.catch(() => {
        setLoading(false);
        setPlaying(false);
        if (audio.error) {
          setError('音频加载失败，链接可能已过期或音频源不可用');
        }
      });
    }
  };

  const handleSeek = (value: number) => {
    const audio = audioRef.current;
    if (!audio || !Number.isFinite(duration) || duration <= 0) return;
    const clamped = Math.min(duration, Math.max(0, value));
    audio.currentTime = clamped;
    setCurrentTime(clamped);
  };

  const toggleMute = () => {
    if (muted) {
      setMuted(false);
      if (volume === 0) setVolume(0.8);
    } else {
      setMuted(true);
    }
  };

  const handleRetry = () => {
    const audio = audioRef.current;
    if (!audio || !src) return;
    setError(null);
    setCurrentTime(0);
    setLoading(true);
    audio.load();
    const promise = audio.play();
    if (promise) {
      promise.catch(() => {
        setLoading(false);
        setPlaying(false);
        if (audio.error) {
          setError('音频加载失败，链接可能已过期或音频源不可用');
        }
      });
    }
  };

  const safeDuration = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const progressPct = safeDuration > 0 ? Math.min(100, Math.max(0, (currentTime / safeDuration) * 100)) : 0;
  const isMutedEffective = muted || volume === 0;
  const fileName = buildDownloadName(downloadFileName, title, format);
  const formatLabel = format ? format.toUpperCase() : null;
  const displayTitle = title || '语音合成结果';

  return (
    <div
      className={`relative overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-900/80 shadow-lg shadow-black/20 backdrop-blur-sm ${
        compact ? 'p-3' : 'p-4 sm:p-5'
      }`}
    >
      <style>{`
        @keyframes moss-eq {
          0%, 100% { transform: scaleY(0.28); }
          50% { transform: scaleY(1); }
        }
        .moss-audio-range {
          -webkit-appearance: none;
          appearance: none;
          outline: none;
          cursor: pointer;
        }
        .moss-audio-range::-webkit-slider-thumb {
          -webkit-appearance: none;
          appearance: none;
          width: 14px;
          height: 14px;
          border-radius: 9999px;
          background: #38bdf8;
          border: 2px solid #0f172a;
          box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.22);
          cursor: pointer;
          transition: transform 0.12s ease;
        }
        .moss-audio-range::-webkit-slider-thumb:hover {
          transform: scale(1.12);
        }
        .moss-audio-range::-moz-range-thumb {
          width: 14px;
          height: 14px;
          border-radius: 9999px;
          background: #38bdf8;
          border: 2px solid #0f172a;
          box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.22);
          cursor: pointer;
        }
        .moss-audio-range:disabled {
          cursor: not-allowed;
          opacity: 0.55;
        }
        .moss-audio-range:disabled::-webkit-slider-thumb {
          cursor: not-allowed;
        }
      `}</style>

      <audio
        ref={audioRef}
        src={src || undefined}
        preload="metadata"
        className="hidden"
        onLoadStart={() => {
          if (src) setLoading(true);
        }}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          setDuration(Number.isFinite(d) ? d : 0);
          setLoading(false);
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration;
          setDuration(Number.isFinite(d) ? d : 0);
        }}
        onCanPlay={() => setLoading(false)}
        onWaiting={() => {
          if (!audioRef.current?.paused) setLoading(true);
        }}
        onPlaying={() => {
          setPlaying(true);
          setLoading(false);
        }}
        onPlay={() => {
          setPlaying(true);
          setLoading(false);
        }}
        onPause={() => {
          setPlaying(false);
          setLoading(false);
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onEnded={() => {
          setPlaying(false);
          setCurrentTime(0);
          const audio = audioRef.current;
          if (audio) {
            try {
              audio.currentTime = 0;
            } catch {
              // Ignore seek errors on ended streams.
            }
          }
        }}
        onError={() => {
          setError('音频加载失败，链接可能已过期或音频源不可用');
          setPlaying(false);
          setLoading(false);
        }}
      />

      <div className={`flex items-center gap-3 ${compact ? 'sm:gap-3' : 'sm:gap-4'}`}>
        {/* Play / Pause */}
        <button
          type="button"
          onClick={togglePlay}
          disabled={!src}
          aria-label={playing ? '暂停' : '播放'}
          className={`group relative flex shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-sky-500 to-cyan-400 text-slate-950 shadow-lg shadow-sky-500/25 transition hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-sky-400/50 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none ${
            compact ? 'h-10 w-10' : 'h-12 w-12'
          }`}
        >
          {loading ? (
            <LoaderCircle className={`animate-spin ${compact ? 'h-4 w-4' : 'h-5 w-5'}`} />
          ) : playing ? (
            <Pause className={`${compact ? 'h-4 w-4' : 'h-5 w-5'}`} fill="currentColor" strokeWidth={0} />
          ) : (
            <Play
              className={`${compact ? 'ml-0.5 h-4 w-4' : 'ml-0.5 h-5 w-5'}`}
              fill="currentColor"
              strokeWidth={0}
            />
          )}
        </button>

        {/* Main body */}
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <span
                className={`truncate font-medium text-slate-100 ${
                  compact ? 'text-xs' : 'text-sm'
                }`}
                title={displayTitle}
              >
                {displayTitle}
              </span>
              {formatLabel && (
                <span className="shrink-0 rounded-md border border-slate-700/80 bg-slate-950/70 px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-sky-300/90">
                  {formatLabel}
                </span>
              )}
            </div>

            {/* Animated equalizer bars */}
            <span
              className="flex h-4 w-4 shrink-0 items-end justify-between gap-[2px]"
              aria-hidden="true"
              title={playing ? '正在播放' : '已暂停'}
            >
              {EQ_BARS.map((i) => (
                <span
                  key={i}
                  className="w-[2.5px] origin-bottom rounded-full bg-gradient-to-t from-sky-500 to-cyan-300"
                  style={{
                    height: '100%',
                    opacity: playing ? 1 : 0.4,
                    transform: playing ? undefined : 'scaleY(0.28)',
                    animation: playing ? `moss-eq 0.9s ease-in-out ${i * 0.14}s infinite` : 'none',
                  }}
                />
              ))}
            </span>
          </div>

          {subtitle && !compact && (
            <div className="mt-0.5 truncate text-xs text-slate-500" title={subtitle}>
              {subtitle}
            </div>
          )}

          {/* Seek bar + time */}
          <div className={`flex items-center gap-2.5 ${compact ? 'mt-1.5' : 'mt-2.5'}`}>
            <span className="w-[86px] shrink-0 font-mono text-[11px] tabular-nums text-slate-400">
              {formatTime(currentTime)} / {safeDuration > 0 ? formatTime(safeDuration) : '--:--'}
            </span>
            <input
              type="range"
              min={0}
              max={safeDuration || 1}
              step={0.01}
              value={Math.min(currentTime, safeDuration || 1)}
              disabled={safeDuration <= 0 || !src}
              onChange={(e) => handleSeek(Number(e.target.value))}
              aria-label="播放进度"
              aria-valuetext={`${formatTime(currentTime)} / ${formatTime(safeDuration)}`}
              className="moss-audio-range h-1.5 min-w-0 flex-1 rounded-full"
              style={{
                background: `linear-gradient(to right, rgb(56 189 248) ${progressPct}%, rgb(30 41 59) ${progressPct}%)`,
              }}
            />
          </div>
        </div>

        {/* Right-side controls */}
        <div className={`flex shrink-0 items-center ${compact ? 'gap-1.5' : 'gap-2'}`}>
          {/* Playback speed */}
          <select
            value={playbackRate}
            onChange={(e) => setPlaybackRate(Number(e.target.value))}
            aria-label="播放速度"
            title="播放速度"
            className={`cursor-pointer rounded-lg border border-slate-800/90 bg-slate-950/70 font-mono text-slate-300 outline-none transition hover:border-sky-500/40 focus:border-sky-500/60 focus:ring-2 focus:ring-sky-500/20 ${
              compact ? 'h-8 px-1.5 text-[11px]' : 'h-9 px-2 text-xs'
            }`}
          >
            {PLAYBACK_RATES.map((rate) => (
              <option key={rate} value={rate} className="bg-slate-900 text-slate-200">
                {rate}x
              </option>
            ))}
          </select>

          {/* Mute / Volume */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={toggleMute}
              disabled={!src}
              aria-label={isMutedEffective ? '取消静音' : '静音'}
              title={isMutedEffective ? '取消静音' : '静音'}
              className={`inline-flex items-center justify-center rounded-lg border border-slate-800/90 bg-slate-950/70 text-slate-400 transition hover:border-sky-500/40 hover:text-sky-300 focus:outline-none focus:ring-2 focus:ring-sky-500/20 disabled:cursor-not-allowed disabled:opacity-40 ${
                compact ? 'h-8 w-8' : 'h-9 w-9'
              }`}
            >
              {isMutedEffective ? (
                <VolumeX className="h-4 w-4" />
              ) : (
                <Volume2 className="h-4 w-4" />
              )}
            </button>
            {!compact && (
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={isMutedEffective ? 0 : volume}
                disabled={!src}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setVolume(v);
                  if (v > 0 && muted) setMuted(false);
                }}
                aria-label="音量"
                className="moss-audio-range hidden h-1.5 w-16 rounded-full sm:block"
                style={{
                  background: `linear-gradient(to right, rgb(56 189 248) ${
                    (isMutedEffective ? 0 : volume) * 100
                  }%, rgb(30 41 59) ${(isMutedEffective ? 0 : volume) * 100}%)`,
                }}
              />
            )}
          </div>

          {/* Download */}
          {src && !error && (
            <a
              href={src}
              download={fileName}
              aria-label="下载音频"
              title={`下载音频 (${fileName})`}
              className={`inline-flex items-center justify-center rounded-lg border border-slate-800/90 bg-slate-950/70 text-slate-400 transition hover:border-cyan-400/40 hover:bg-cyan-500/10 hover:text-cyan-300 focus:outline-none focus:ring-2 focus:ring-cyan-400/30 ${
                compact ? 'h-8 w-8' : 'h-9 w-9'
              }`}
            >
              <Download className="h-4 w-4" />
            </a>
          )}
        </div>
      </div>

      {/* Error state */}
      {error && (
        <div
          role="alert"
          className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
        >
          <span className="flex min-w-0 items-center gap-2">
            <CircleAlert className="h-3.5 w-3.5 shrink-0" />
            <span className="break-words">{error}</span>
          </span>
          <button
            type="button"
            onClick={handleRetry}
            disabled={!src}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-rose-400/30 bg-rose-500/10 px-2 py-1 text-[11px] font-medium text-rose-200 transition hover:bg-rose-500/20 disabled:opacity-50"
          >
            <RotateCcw className="h-3 w-3" />
            重试
          </button>
        </div>
      )}
    </div>
  );
}

export default AudioPlayer;
