import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ApiError, api } from '../lib/api';
import {
  AudioLines,
  CircleAlert,
  Eye,
  EyeOff,
  LoaderCircle,
  Lock,
  LogIn,
  ShieldCheck,
} from 'lucide-react';

export interface LoginModalProps {
  onLoginSuccess: () => void;
}

export function LoginModal({ onLoginSuccess }: LoginModalProps) {
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (submitting) return;
    const pwd = password;
    if (!pwd) {
      setError('请输入管理密码');
      inputRef.current?.focus();
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await api.login(pwd);
      onLoginSuccess();
    } catch (err) {
      let message = '登录失败，请稍后重试';
      if (err instanceof ApiError) {
        if (err.status === 401) {
          const raw = err.message?.trim() || '';
          message =
            raw && !/unauthorized|401/i.test(raw)
              ? raw
              : '密码错误，请重新输入';
        } else {
          message = err.message || `登录失败 (HTTP ${err.status})`;
        }
      } else if (err instanceof Error && err.message) {
        message = `登录失败：${err.message}`;
      }
      setError(message);
      setPassword('');
      inputRef.current?.focus();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/90 p-4 backdrop-blur-xl">
      {/* Ambient background glow */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden" aria-hidden="true">
        <div className="absolute -left-32 -top-32 h-96 w-96 rounded-full bg-sky-500/15 blur-[120px]" />
        <div className="absolute -bottom-40 -right-24 h-[28rem] w-[28rem] rounded-full bg-cyan-400/10 blur-[130px]" />
        <div
          className="absolute inset-0 opacity-[0.035]"
          style={{
            backgroundImage:
              'linear-gradient(rgba(148,163,184,1) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,1) 1px, transparent 1px)',
            backgroundSize: '48px 48px',
          }}
        />
      </div>

      <div className="relative w-full max-w-md">
        <div className="overflow-hidden rounded-2xl border border-slate-800/80 bg-slate-900/80 shadow-2xl shadow-black/60 backdrop-blur-xl">
          <div className="h-1 w-full bg-gradient-to-r from-sky-500 via-cyan-400 to-sky-500" />

          <div className="p-6 sm:p-8">
            <div className="flex items-center gap-3">
              <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-cyan-400 text-slate-950 shadow-lg shadow-sky-500/25">
                <AudioLines className="h-6 w-6" strokeWidth={2.4} />
              </div>
              <div className="min-w-0">
                <div className="text-lg font-semibold tracking-tight text-white">
                  MOSS-TTS-Proxy
                </div>
                <div className="text-xs font-medium uppercase tracking-[0.18em] text-sky-400/80">
                  Admin Studio Console
                </div>
              </div>
            </div>

            <div className="mt-6">
              <h2 className="text-xl font-semibold tracking-tight text-white">管理控制台登录</h2>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-400">
                当前实例已启用管理员密码保护。请输入管理密码以访问用量概览、语音合成工坊与密钥配置。
              </p>
            </div>

            <form onSubmit={handleSubmit} className="mt-6 space-y-4" noValidate>
              <div className="space-y-1.5">
                <label
                  htmlFor="moss-admin-password"
                  className="block text-xs font-medium text-slate-300"
                >
                  管理密码
                </label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500">
                    <Lock className="h-4 w-4" />
                  </span>
                  <input
                    ref={inputRef}
                    id="moss-admin-password"
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder="输入管理密码"
                    autoComplete="current-password"
                    autoCapitalize="off"
                    autoCorrect="off"
                    spellCheck={false}
                    disabled={submitting}
                    aria-invalid={Boolean(error)}
                    aria-describedby={error ? 'moss-login-error' : undefined}
                    className={`w-full rounded-xl border bg-slate-950/70 py-2.5 pl-10 pr-11 text-sm text-slate-100 placeholder:text-slate-600 outline-none transition disabled:cursor-not-allowed disabled:opacity-60 ${
                      error
                        ? 'border-rose-500/60 focus:border-rose-400 focus:ring-2 focus:ring-rose-500/20'
                        : 'border-slate-800/90 focus:border-sky-500/60 focus:ring-2 focus:ring-sky-500/20'
                    }`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    tabIndex={-1}
                    aria-label={showPassword ? '隐藏密码' : '显示密码'}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-slate-500 transition hover:bg-slate-800/80 hover:text-slate-300"
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {error && (
                <div
                  id="moss-login-error"
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2.5 text-sm text-rose-300"
                >
                  <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span className="min-w-0 break-words leading-snug">{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || !password}
                className="group flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-sky-500 to-cyan-400 px-4 py-2.5 text-sm font-semibold text-slate-950 shadow-lg shadow-sky-500/20 transition hover:brightness-110 focus:outline-none focus:ring-2 focus:ring-sky-400/40 disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
              >
                {submitting ? (
                  <>
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                    正在验证...
                  </>
                ) : (
                  <>
                    <LogIn className="h-4 w-4 transition-transform group-hover:translate-x-0.5" />
                    登录控制台
                  </>
                )}
              </button>
            </form>

            <div className="mt-6 flex items-center gap-2 border-t border-slate-800/80 pt-4 text-[11px] leading-relaxed text-slate-500">
              <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-emerald-400/80" />
              密码仅用于当前内网管理会话，会话 Cookie 保存在本机浏览器中。
            </div>
          </div>
        </div>

        <p className="mt-4 text-center text-[11px] text-slate-600">
          MOSS-TTS-Proxy · 内网语音合成代理与工作室
        </p>
      </div>
    </div>
  );
}

export default LoginModal;
