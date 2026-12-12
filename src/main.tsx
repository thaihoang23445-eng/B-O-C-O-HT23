import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

if (typeof window !== 'undefined') {
  window.addEventListener('vite:preloadError', (event) => {
    try {
      const guardKey = 'ht23_chunk_reload_ts';
      const lastTs = Number(sessionStorage.getItem(guardKey) || '0');
      const now = Date.now();
      if (!lastTs || now - lastTs > 15_000) {
        event.preventDefault();
        sessionStorage.setItem(guardKey, String(now));
        window.location.reload();
      }
    } catch {
      // ignore storage errors
    }
  });
}

createRoot(document.getElementById('root')!).render(<App />);
