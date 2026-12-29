import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

declare global {
  interface Window {
    __HT23_APP_MOUNTED__?: boolean;
    __HT23_CLEAR_SPLASH_TIMERS__?: () => void;
  }
}

async function purgeCachesAndReload(clearLocalState = false): Promise<void> {
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {
    // ignore cache errors
  }

  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    }
  } catch {
    // ignore sw errors
  }

  if (clearLocalState) {
    try {
      localStorage.clear();
      sessionStorage.clear();
    } catch {
      // ignore storage errors
    }
  }

  try {
    const url = new URL(window.location.href);
    url.searchParams.delete('_r');
    window.location.replace(url.toString());
  } catch {
    window.location.reload();
  }
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message =
      error instanceof Error
        ? error.message || error.name
        : typeof error === 'string'
          ? error
          : 'Lỗi hiển thị giao diện';
    return { hasError: true, errorMessage: message };
  }

  componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    console.error('AppErrorBoundary caught runtime error:', error, info);
  }

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-[100dvh] bg-[#f4f7fb] flex items-center justify-center p-5">
        <div className="w-full max-w-sm rounded-2xl border border-[#e2e8f0] bg-white p-5 shadow-[0_14px_34px_rgba(15,23,42,0.1)] text-center">
          <h1 className="text-[17px] font-extrabold text-[#0f172a]">
            Ứng dụng gặp sự cố hiển thị
          </h1>
          <p className="mt-2 text-[13px] text-[#475569] leading-relaxed">
            Có thể dữ liệu đệm trên điện thoại đã cũ sau bản cập nhật mới. Hãy bấm tải lại ứng dụng.
          </p>
          {this.state.errorMessage && (
            <p className="mt-3 rounded-xl bg-[#fef2f2] border border-[#fecaca] px-3 py-2 text-[11.5px] text-[#b91c1c] text-left break-words">
              {this.state.errorMessage.slice(0, 220)}
            </p>
          )}
          <div className="mt-4 flex flex-col gap-2">
            <button
              type="button"
              onClick={() => void purgeCachesAndReload(false)}
              className="w-full h-11 rounded-xl bg-[#2563eb] hover:bg-[#1d4ed8] text-white text-[13.5px] font-bold cursor-pointer"
            >
              Làm mới bộ nhớ đệm &amp; Tải lại
            </button>
            <button
              type="button"
              onClick={() => void purgeCachesAndReload(true)}
              className="w-full h-10 rounded-xl border border-[#dce4ef] bg-white hover:bg-[#f8fafc] text-[#334155] text-[12.5px] font-semibold cursor-pointer"
            >
              Xóa dữ liệu cục bộ &amp; Đăng nhập lại
            </button>
          </div>
        </div>
      </div>
    );
  }
}

if (typeof window !== 'undefined') {
  window.__HT23_APP_MOUNTED__ = true;

  // Clean up cache-bust query param left by boot watchdog
  try {
    const url = new URL(window.location.href);
    if (url.searchParams.has('_r')) {
      url.searchParams.delete('_r');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    }
  } catch {
    // ignore URL errors
  }

  const triggerSafeReloadOnce = (guardKey: string) => {
    try {
      const lastTs = Number(sessionStorage.getItem(guardKey) || '0');
      const now = Date.now();
      if (!lastTs || now - lastTs > 15_000) {
        sessionStorage.setItem(guardKey, String(now));
        void purgeCachesAndReload(false);
      }
    } catch {
      window.location.reload();
    }
  };

  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    triggerSafeReloadOnce('ht23_chunk_reload_ts');
  });

  // Self-heal if a hashed CSS bundle fails to load after a fresh deployment or server restart
  window.addEventListener('load', () => {
    window.setTimeout(() => {
      try {
        const bodyStyle = window.getComputedStyle(document.body);
        const fontFamily = (bodyStyle.fontFamily || '').toLowerCase();
        const bgColor = (bodyStyle.backgroundColor || '').replace(/\s+/g, '');
        const hasLoadedAppStyles =
          fontFamily.includes('be vietnam pro') || bgColor === 'rgb(244,247,251)';
        if (!hasLoadedAppStyles) {
          triggerSafeReloadOnce('ht23_css_reload_ts');
        }
      } catch {
        // ignore style inspection errors
      }
    }, 600);
  });
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);

if (typeof document !== 'undefined') {
  const dismissLaunchSplash = () => {
    window.__HT23_CLEAR_SPLASH_TIMERS__?.();
    const splash = document.getElementById('ht23-launch-splash');
    if (!splash || splash.classList.contains('ht23-splash-exit')) return;
    splash.classList.add('ht23-splash-exit');
    window.setTimeout(() => {
      splash.remove();
    }, 340);
  };

  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(dismissLaunchSplash);
  });
  window.setTimeout(dismissLaunchSplash, 1400);
}
