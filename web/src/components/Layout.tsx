import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import {
  Activity,
  AudioLines,
  ExternalLink,
  KeyRound,
  LayoutDashboard,
  LogOut,
  Menu,
  MicVocal,
  ScrollText,
  Settings,
  ShieldCheck,
  X,
} from 'lucide-react';

export type NavTab = 'dashboard' | 'playground' | 'voices' | 'logs' | 'keys' | 'settings';

interface NavItem {
  id: NavTab;
  label: string;
  description: string;
  icon: typeof LayoutDashboard;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: '用量概览', description: '请求趋势与性能指标', icon: LayoutDashboard },
  { id: 'playground', label: '语音合成工坊', description: 'Playground · 单音色 / 多人对话', icon: AudioLines },
  { id: 'voices', label: '音色库与克隆', description: '公开音色 · 私有音色 · 声音设计', icon: MicVocal },
  { id: 'logs', label: '请求日志', description: '调用详情与错误排查', icon: ScrollText },
  { id: 'keys', label: '密钥与上游', description: '内网密钥 · 上游 MOSS 池', icon: KeyRound },
  { id: 'settings', label: '内网接入与设置', description: '代理策略与系统信息', icon: Settings },
];

const DOCS_URL = 'https://platform.moss.cn/docs/getting-started/quickstart';

export interface LayoutProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  authEnabled: boolean;
  onLogout: () => void;
  upstreamHealthyCount?: number;
  upstreamTotalCount?: number;
  children: ReactNode;
}

export function Layout({
  activeTab,
  onSelectTab,
  authEnabled,
  onLogout,
  upstreamHealthyCount = 0,
  upstreamTotalCount = 0,
  children,
}: LayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const current = NAV_ITEMS.find((item) => item.id === activeTab) ?? NAV_ITEMS[0];
  const healthy = Math.max(0, upstreamHealthyCount);
  const total = Math.max(0, upstreamTotalCount);
  const hasUpstreams = total > 0;
  const allHealthy = hasUpstreams && healthy >= total;
  const anyHealthy = healthy > 0;

  const statusDotClass = !hasUpstreams
    ? 'bg-slate-500'
    : allHealthy
      ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.8)]'
      : anyHealthy
        ? 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.8)]'
        : 'bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.8)]';

  const statusLabel = !hasUpstreams
    ? '尚未配置上游'
    : allHealthy
      ? '上游池运行正常'
      : anyHealthy
        ? '部分上游异常'
        : '上游不可用';

  const statusTextClass = !hasUpstreams
    ? 'text-slate-400'
    : allHealthy
      ? 'text-emerald-300'
      : anyHealthy
        ? 'text-amber-300'
        : 'text-rose-300';

  const handleSelect = (tab: NavTab) => {
    onSelectTab(tab);
    setMobileOpen(false);
  };

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 selection:bg-sky-500/30 selection:text-sky-100">
      {/* Mobile backdrop */}
      {mobileOpen && (
        <button
          type="button"
          aria-label="关闭导航菜单"
          onClick={() => setMobileOpen(false)}
          className="fixed inset-0 z-30 cursor-default bg-slate-950/70 backdrop-blur-sm lg:hidden"
        />
      )}

      {/* Sidebar */}
      <aside
        className={`fixed inset-y-0 left-0 z-40 flex w-72 max-w-[85vw] flex-col border-r border-slate-800/80 bg-slate-950/95 backdrop-blur-xl transition-transform duration-200 ease-out lg:w-64 lg:translate-x-0 ${
          mobileOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Brand */}
        <div className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-slate-800/70 px-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="relative flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-sky-500 to-cyan-400 text-slate-950 shadow-lg shadow-sky-500/25">
              <AudioLines className="h-5 w-5" strokeWidth={2.4} />
              <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full border-2 border-slate-950 bg-emerald-400" />
            </div>
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold tracking-tight text-white">
                MOSS-TTS-Proxy
              </div>
              <div className="truncate text-[11px] font-medium uppercase tracking-[0.16em] text-slate-500">
                Studio Console
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setMobileOpen(false)}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800/80 hover:text-slate-100 lg:hidden"
            aria-label="关闭侧边栏"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Navigation */}
        <nav className="flex-1 space-y-1 overflow-y-auto px-3 py-4" aria-label="主导航">
          <div className="px-2 pb-2 text-[10px] font-semibold uppercase tracking-[0.2em] text-slate-600">
            工作台
          </div>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = item.id === activeTab;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleSelect(item.id)}
                aria-current={active ? 'page' : undefined}
                className={`group relative flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-left transition-all duration-150 ${
                  active
                    ? 'border-sky-500/35 bg-gradient-to-r from-sky-500/15 via-cyan-500/8 to-transparent text-sky-100 shadow-[0_0_24px_-12px_rgba(56,189,248,0.7)]'
                    : 'border-transparent text-slate-400 hover:border-slate-800 hover:bg-slate-900/70 hover:text-slate-200'
                }`}
              >
                {active && (
                  <span className="absolute left-0 top-1/2 h-6 w-0.5 -translate-y-1/2 rounded-r-full bg-gradient-to-b from-sky-400 to-cyan-400" />
                )}
                <span
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border transition-colors ${
                    active
                      ? 'border-sky-500/30 bg-sky-500/15 text-sky-300'
                      : 'border-slate-800/80 bg-slate-900/60 text-slate-500 group-hover:text-slate-300'
                  }`}
                >
                  <Icon className="h-4 w-4" strokeWidth={2} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium leading-tight">
                    {item.label}
                  </span>
                  <span
                    className={`mt-0.5 block truncate text-[11px] leading-tight ${
                      active ? 'text-sky-300/70' : 'text-slate-600 group-hover:text-slate-500'
                    }`}
                  >
                    {item.description}
                  </span>
                </span>
              </button>
            );
          })}
        </nav>

        {/* Bottom status card */}
        <div className="shrink-0 space-y-2 border-t border-slate-800/70 p-3">
          <div className="rounded-xl border border-slate-800/80 bg-slate-900/70 p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="relative flex h-2.5 w-2.5">
                  {anyHealthy && (
                    <span
                      className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-50 ${
                        allHealthy ? 'bg-emerald-400' : 'bg-amber-400'
                      }`}
                    />
                  )}
                  <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${statusDotClass}`} />
                </span>
                <span className="text-xs font-medium text-slate-300">上游节点</span>
              </div>
              <span className="inline-flex items-center gap-1 rounded-full border border-slate-800 bg-slate-950/70 px-2 py-0.5 font-mono text-[11px] text-slate-400">
                <Activity className="h-3 w-3" />
                {healthy}/{total}
              </span>
            </div>
            <div className={`mt-2 text-xs font-medium ${statusTextClass}`}>{statusLabel}</div>
            <div className="mt-1 text-[11px] text-slate-500">
              {hasUpstreams ? `${healthy} 个健康 · ${Math.max(0, total - healthy)} 个异常/未知` : '前往「密钥与上游」添加 MOSS API Key'}
            </div>
          </div>

          {authEnabled && (
            <button
              type="button"
              onClick={onLogout}
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-800/80 bg-slate-900/60 px-3 py-2 text-xs font-medium text-slate-400 transition hover:border-rose-500/30 hover:bg-rose-500/10 hover:text-rose-300"
            >
              <LogOut className="h-3.5 w-3.5" />
              退出管理登录
            </button>
          )}

          <div className="flex items-center justify-center gap-1.5 pt-0.5 text-[10px] text-slate-600">
            <ShieldCheck className="h-3 w-3" />
            内网私有部署 · MOSS TTS Proxy
          </div>
        </div>
      </aside>

      {/* Main column */}
      <div className="flex min-h-screen min-w-0 flex-col lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center gap-3 border-b border-slate-800/80 bg-slate-950/80 px-4 backdrop-blur-xl sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-slate-800/80 bg-slate-900/70 text-slate-300 transition hover:border-sky-500/40 hover:text-sky-300 lg:hidden"
            aria-label="打开导航菜单"
          >
            <Menu className="h-4 w-4" />
          </button>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h1 className="truncate text-base font-semibold tracking-tight text-white sm:text-lg">
                {current.label}
              </h1>
              <span className="hidden truncate rounded-full border border-slate-800/80 bg-slate-900/70 px-2 py-0.5 text-[11px] text-slate-500 sm:inline-block">
                {current.description}
              </span>
            </div>
          </div>

          <a
            href={DOCS_URL}
            target="_blank"
            rel="noreferrer noopener"
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-800/80 bg-slate-900/70 px-2.5 py-2 text-xs font-medium text-slate-300 transition hover:border-cyan-400/40 hover:bg-cyan-500/10 hover:text-cyan-300 sm:px-3"
          >
            <span className="hidden sm:inline">MOSS 快速上手文档</span>
            <span className="sm:hidden">文档</span>
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </header>

        <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">
          <div className="mx-auto w-full max-w-[1480px]">{children}</div>
        </main>
      </div>
    </div>
  );
}

export default Layout;
