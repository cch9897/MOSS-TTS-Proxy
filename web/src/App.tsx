import { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, AlertCircle, Info, X, Loader2 } from 'lucide-react';
import type { MossVoice } from '@shared/types';
import { api } from './lib/api';
import { Layout, type NavTab } from './components/Layout';
import { LoginModal } from './components/LoginModal';
import { DashboardPage } from './pages/DashboardPage';
import { PlaygroundPage } from './pages/PlaygroundPage';
import { VoicesPage } from './pages/VoicesPage';
import { LogsPage } from './pages/LogsPage';
import { KeysUpstreamsPage } from './pages/KeysUpstreamsPage';
import { SettingsGuidePage } from './pages/SettingsGuidePage';

interface ToastItem {
  id: number;
  type: 'success' | 'error' | 'info';
  message: string;
}

export function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('dashboard');
  const [sessionLoading, setSessionLoading] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [authEnabled, setAuthEnabled] = useState(false);
  const [selectedVoiceForPlayground, setSelectedVoiceForPlayground] = useState<MossVoice | null>(null);
  const [upstreamCounts, setUpstreamCounts] = useState<{ healthy: number; total: number }>({
    healthy: 0,
    total: 0,
  });
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const notify = useCallback((type: 'success' | 'error' | 'info', message: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-4), { id, type, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4000);
  }, []);

  const checkSession = useCallback(async () => {
    try {
      const s = await api.getSession();
      setAuthenticated(s.authenticated);
      setAuthEnabled(s.authEnabled);
    } catch {
      setAuthenticated(false);
      setAuthEnabled(true);
    } finally {
      setSessionLoading(false);
    }
  }, []);

  const refreshHealthCounts = useCallback(async () => {
    try {
      const ov = await api.getOverview('24h');
      setUpstreamCounts({
        healthy: ov.healthyUpstreams,
        total: ov.totalUpstreams,
      });
    } catch {
      // Ignore if unauthenticated or offline
    }
  }, []);

  useEffect(() => {
    checkSession();
  }, [checkSession]);

  useEffect(() => {
    if (authenticated) {
      refreshHealthCounts();
    }
  }, [authenticated, activeTab, refreshHealthCounts]);

  const handleLogout = async () => {
    try {
      await api.logout();
    } finally {
      await checkSession();
    }
  };

  const handleUseVoice = (voice: MossVoice) => {
    setSelectedVoiceForPlayground(voice);
    setActiveTab('playground');
    notify('info', `已选择音色「${voice.name || voice.voice_name || voice.id}」，可直接合成语音`);
  };

  if (sessionLoading) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center text-slate-400">
        <div className="flex items-center gap-3">
          <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
          <span>正在连接 MOSS-TTS-Proxy...</span>
        </div>
      </div>
    );
  }

  if (authEnabled && !authenticated) {
    return (
      <LoginModal
        onLoginSuccess={() => {
          setAuthenticated(true);
          refreshHealthCounts();
        }}
      />
    );
  }

  return (
    <>
      <Layout
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        authEnabled={authEnabled}
        onLogout={handleLogout}
        upstreamHealthyCount={upstreamCounts.healthy}
        upstreamTotalCount={upstreamCounts.total}
      >
        {activeTab === 'dashboard' && (
          <DashboardPage
            onNavigate={(tab) => setActiveTab(tab)}
          />
        )}
        {activeTab === 'playground' && (
          <PlaygroundPage
            initialVoice={selectedVoiceForPlayground}
            onNotify={notify}
          />
        )}
        {activeTab === 'voices' && (
          <VoicesPage
            onUseVoice={handleUseVoice}
            onNotify={notify}
          />
        )}
        {activeTab === 'logs' && <LogsPage onNotify={notify} />}
        {activeTab === 'keys' && <KeysUpstreamsPage onNotify={notify} />}
        {activeTab === 'settings' && (
          <SettingsGuidePage
            onNotify={notify}
            onAuthChanged={checkSession}
          />
        )}
      </Layout>

      {/* Global Toast Stack */}
      <div className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none">
        {toasts.map((t) => (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-start gap-2.5 px-4 py-3 rounded-xl border shadow-xl backdrop-blur-md text-sm ${
              t.type === 'success'
                ? 'bg-emerald-950/90 border-emerald-500/40 text-emerald-100'
                : t.type === 'error'
                  ? 'bg-rose-950/90 border-rose-500/40 text-rose-100'
                  : 'bg-slate-900/95 border-sky-500/40 text-slate-100'
            }`}
          >
            {t.type === 'success' && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />}
            {t.type === 'error' && <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />}
            {t.type === 'info' && <Info className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />}
            <span className="flex-1 leading-snug">{t.message}</span>
            <button
              onClick={() => setToasts((prev) => prev.filter((item) => item.id !== t.id))}
              className="text-slate-400 hover:text-white transition-colors"
              aria-label="关闭提示"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
    </>
  );
}

export default App;
