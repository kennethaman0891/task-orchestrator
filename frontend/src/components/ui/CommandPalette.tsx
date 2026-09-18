'use client';

import { useState, useEffect, useRef } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { inputBase, scrollbarStyle } from '@/lib/theme';
import { Search, FileText, TerminalSquare, Plus } from 'lucide-react';

interface Props {
  open: boolean;
  onClose: () => void;
  onOpenFile: (path: string, name: string) => void;
}

export function CommandPalette({ open, onClose, onOpenFile }: Props) {
  const { theme: t } = useTheme();
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [open]);

  if (!open) return null;

  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: t.zIndex.modal,
        background: t.colors.bg.overlay,
        display: 'flex', justifyContent: 'center', paddingTop: '15vh',
      }}
      onClick={onClose}
    >
      <div
        style={{
          width: '500px', maxHeight: '400px',
          background: t.colors.bg.elevated,
          border: `1px solid ${t.colors.border.primary}`,
          borderRadius: t.borderRadius.xl,
          boxShadow: t.shadow.xl,
          display: 'flex', flexDirection: 'column',
          overflow: 'hidden',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Search input */}
        <div style={{ display: 'flex', alignItems: 'center', gap: t.spacing.sm, padding: t.spacing.md, borderBottom: `1px solid ${t.colors.border.primary}` }}>
          <Search size={16} color={t.colors.text.muted} />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search files, terminals..."
            style={{ ...inputBase(t), border: 'none', background: 'transparent', flex: 1, fontSize: t.fontSize.md, height: '28px' }}
            onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
          />
        </div>

        {/* Results */}
        <div style={{ flex: 1, overflow: 'auto', ...scrollbarStyle(t), padding: t.spacing.xs }}>
          <div style={{ padding: `${t.spacing.sm} ${t.spacing.md}`, fontSize: t.fontSize.xs, color: t.colors.text.muted }}>
            {query ? 'Type to search...' : 'No results'}
          </div>
        </div>
      </div>
    </div>
  );
}
