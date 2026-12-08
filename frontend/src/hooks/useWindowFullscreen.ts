'use client';

import { useCallback, useEffect, useState } from 'react';
import { isTauri } from '@/lib/tauri';

const listeners = new Set<(fs: boolean) => void>();
let currentFullscreen = false;

function notifyFullscreen(fs: boolean) {
  currentFullscreen = fs;
  listeners.forEach((listener) => listener(fs));
}

export async function toggleWindowFullscreen(): Promise<void> {
  if (!isTauri()) return;
  try {
    const { getCurrentWindow } = await import('@tauri-apps/api/window');
    const win = getCurrentWindow();
    const fs = await win.isFullscreen();
    const next = !fs;
    await win.setFullscreen(next);
    notifyFullscreen(next);
    setTimeout(() => window.dispatchEvent(new Event('resize')), 150);
  } catch {
    // Ignore errors outside desktop window context
  }
}

export function useWindowFullscreen() {
  const [isFullscreen, setIsFullscreen] = useState(currentFullscreen);

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    const onChange = (fs: boolean) => {
      if (active) setIsFullscreen(fs);
    };
    listeners.add(onChange);

    const syncFullscreen = () => {
      void import('@tauri-apps/api/window')
        .then(async ({ getCurrentWindow }) => {
          const fs = await getCurrentWindow().isFullscreen();
          if (active) {
            notifyFullscreen(fs);
          }
        })
        .catch(() => {});
    };

    syncFullscreen();
    window.addEventListener('resize', syncFullscreen);

    return () => {
      active = false;
      listeners.delete(onChange);
      window.removeEventListener('resize', syncFullscreen);
    };
  }, []);

  const toggleFullscreen = useCallback(() => {
    void toggleWindowFullscreen();
  }, []);

  return { isFullscreen, toggleFullscreen };
}
