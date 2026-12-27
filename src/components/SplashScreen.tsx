import { useEffect, useState } from 'react';
import { MessageSquare } from 'lucide-react';
import { apiUrl } from '../utils/apiConfig';

interface SplashScreenProps {
  authReady: boolean;
  onReady: () => void;
}

export function SplashScreen({ authReady, onReady }: SplashScreenProps) {
  const [progress, setProgress] = useState(14);
  const [statusLabel, setStatusLabel] = useState('Starting NexChat...');
  const [minDelayDone, setMinDelayDone] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const online = typeof navigator !== 'undefined' ? navigator.onLine : true;

    const timer1 = setTimeout(() => {
      if (!cancelled) {
        setProgress(52);
        setStatusLabel(online ? 'Restoring Firebase session...' : 'Loading offline cache...');
      }
    }, 260);

    async function warmup() {
      const start = Date.now();
      if (online) {
        try {
          const controller = new AbortController();
          const tid = setTimeout(() => controller.abort(), 1100);
          await fetch(apiUrl('/api/health'), { signal: controller.signal });
          clearTimeout(tid);
        } catch {
          // Non-fatal if file relay wakes lazily
        }
      }
      if (cancelled) return;
      const elapsed = Date.now() - start;
      const remaining = Math.max(0, 820 - elapsed);
      setTimeout(() => {
        if (cancelled) return;
        setProgress(86);
        setMinDelayDone(true);
      }, remaining);
    }

    void warmup();

    return () => {
      cancelled = true;
      clearTimeout(timer1);
    };
  }, []);

  useEffect(() => {
    if (!minDelayDone || !authReady) return;
    setProgress(100);
    setStatusLabel('Ready');
    const tid = setTimeout(() => {
      onReady();
    }, 150);
    return () => clearTimeout(tid);
  }, [minDelayDone, authReady, onReady]);

  return (
    <div className="h-dvh w-full bg-[#F8F9FA] dark:bg-[#0B141A] flex flex-col items-center justify-center p-6 select-none">
      <div className="w-full max-w-xs flex flex-col items-center text-center">
        <div className="w-20 h-20 rounded-3xl bg-[#008069] text-white flex items-center justify-center shadow-lg shadow-[#008069]/25 mb-6">
          <MessageSquare className="w-10 h-10" />
        </div>

        <h1 className="text-2xl font-bold tracking-tight text-[#111B21] dark:text-[#E9EDEF]">
          NexChat
        </h1>
        <p className="text-xs text-[#667781] dark:text-[#8696A0] mt-1.5">
          {statusLabel}
        </p>

        <div className="w-full h-1.5 rounded-full bg-black/8 dark:bg-white/10 overflow-hidden mt-7">
          <div
            className="h-full rounded-full bg-[#00A884] transition-all duration-300 ease-out"
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>
    </div>
  );
}
