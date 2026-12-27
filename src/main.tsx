import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined') {
  const triggerSafeReloadOnce = (guardKey: string) => {
    try {
      const lastTs = Number(sessionStorage.getItem(guardKey) || '0');
      const now = Date.now();
      if (!lastTs || now - lastTs > 15_000) {
        sessionStorage.setItem(guardKey, String(now));
        window.location.reload();
      }
    } catch {
      // ignore storage errors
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

createRoot(document.getElementById('root')!).render(<App />);
