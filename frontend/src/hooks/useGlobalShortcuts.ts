import { useEffect, useRef } from 'react';
import type { View, Workspace } from '@/lib/workspace';
import type { LayoutPreset } from '@/views/grid/notchState';
import { isTauri } from '@/lib/tauri';
import { toggleWindowFullscreen } from '@/hooks/useWindowFullscreen';
import { TerminalManager } from '@/terminal/TerminalManager';

interface GlobalShortcutsOptions {
  view: View;
  onView: (v: View) => void;
  activeWorkspace?: Workspace;
  focusedTerminal: string | null;
  selectedPane: string | null;
  expandedPane?: string | null;
  onSelectTerminal: (id: string | null) => void;
  onSelectPane: (id: string | null) => void;
  onExpandPane?: (id: string | null) => void;
  onAddPane: (targetSlotIndex?: number) => void | Promise<void>;
  onRemovePane: (paneId: string) => void;
  onAddIdeTerminal?: () => Promise<string | undefined>;
  onRenameTerminal?: (tty: string) => void;
  onToast?: (msg: string, error?: boolean) => void;
  commandPaletteOpen?: boolean;
  onCloseCommandPalette?: () => void;
  onToggleCommandPalette?: () => void;
  onSetLayoutPreset?: (preset: LayoutPreset) => void;
  onToggleZoom?: () => void;
  onJumpToBlocker?: () => void;
  onToggleRightRail?: () => void;
  onToggleRightRailTab?: () => void;
  onCycleNotchMode?: () => void;
  onSelectGridAgentIndex?: (index: number) => boolean;
}

const PRESET_BY_CODE: Record<string, LayoutPreset> = {
  Digit1: '1up',
  Digit2: '2up',
  Digit3: '1plus2',
  Digit4: '2x2',
};

const PRESET_BY_KEY: Record<string, LayoutPreset> = {
  '1': '1up',
  '!': '1up',
  '2': '2up',
  '@': '2up',
  '3': '1plus2',
  '#': '1plus2',
  '4': '2x2',
  $: '2x2',
};

function isFormInput(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.tagName !== 'string') return false;
  if (el.classList?.contains('xterm-helper-textarea')) return false;
  return (
    el.tagName === 'INPUT' ||
    el.tagName === 'TEXTAREA' ||
    el.isContentEditable ||
    Boolean(el.closest?.('.cm-editor'))
  );
}

/**
 * useGlobalShortcuts — provides browser-grade keyboard shortcuts across the app.
 *
 * Supported shortcuts:
 *   - Cmd+K / Ctrl+Shift+K: Toggle Command Palette
 *   - Cmd+T / Ctrl+T: New Tab / New Terminal (auto-fills empty slot in Grid or appends tab in Workspace)
 *   - Cmd+W / Ctrl+W: Close active terminal tab or grid pane
 *   - Cmd+1..9 / Ctrl+1..9: Quick switch to terminal/agent 1 through 9 (priority-sorted in Grid)
 *   - Cmd+Shift+1..4 / Ctrl+Shift+1..4: Switch Grid layout preset (1-Up, 2-Up, 1+2, 2×2)
 *   - Cmd+Shift+Z / Ctrl+Shift+Z: Toggle Grid pane zoom
 *   - Cmd+Shift+B / Ctrl+Shift+B: Jump to next blocker (ASKING / ERROR)
 *   - Cmd+\ / Ctrl+\ (Grid): Toggle Right Unified Rail
 *   - Cmd+I / Ctrl+I (Grid): Switch Right Rail tab (Agents <-> Inspector)
 *   - Cmd+. / Ctrl+. (Grid): Cycle Floating Notch (Island <-> Orb)
 *   - Cmd+Shift+[ / Cmd+Shift+]: Cycle to previous / next terminal tab
 *   - Cmd+Shift+G / Ctrl+Shift+G: Toggle between Workspace and Grid views
 *   - Cmd+Alt+Arrow: Spatial navigation between cards in Grid View
 *   - Ctrl+Cmd+F / F11: Toggle native fullscreen window (Tauri)
 *   - Esc: Close Command Palette first, or restore expanded grid pane
 *
 * Registered with `{ capture: true }` so it intercepts keydown before child
 * elements, and works seamlessly alongside xterm.js custom key handler.
 */
export function useGlobalShortcuts({
  view,
  onView,
  activeWorkspace,
  focusedTerminal,
  selectedPane,
  expandedPane,
  onSelectTerminal,
  onSelectPane,
  onExpandPane,
  onAddPane,
  onRemovePane,
  onAddIdeTerminal,
  onRenameTerminal,
  onToast,
  commandPaletteOpen,
  onCloseCommandPalette,
  onToggleCommandPalette,
  onSetLayoutPreset,
  onToggleZoom,
  onJumpToBlocker,
  onToggleRightRail,
  onToggleRightRailTab,
  onCycleNotchMode,
  onSelectGridAgentIndex,
}: GlobalShortcutsOptions) {
  const stateRef = useRef({
    view,
    onView,
    activeWorkspace,
    focusedTerminal,
    selectedPane,
    expandedPane,
    onSelectTerminal,
    onSelectPane,
    onExpandPane,
    onAddPane,
    onRemovePane,
    onAddIdeTerminal,
    onRenameTerminal,
    onToast,
    commandPaletteOpen,
    onCloseCommandPalette,
    onToggleCommandPalette,
    onSetLayoutPreset,
    onToggleZoom,
    onJumpToBlocker,
    onToggleRightRail,
    onToggleRightRailTab,
    onCycleNotchMode,
    onSelectGridAgentIndex,
  });

  useEffect(() => {
    stateRef.current = {
      view,
      onView,
      activeWorkspace,
      focusedTerminal,
      selectedPane,
      expandedPane,
      onSelectTerminal,
      onSelectPane,
      onExpandPane,
      onAddPane,
      onRemovePane,
      onAddIdeTerminal,
      onRenameTerminal,
      onToast,
      commandPaletteOpen,
      onCloseCommandPalette,
      onToggleCommandPalette,
      onSetLayoutPreset,
      onToggleZoom,
      onJumpToBlocker,
      onToggleRightRail,
      onToggleRightRailTab,
      onCycleNotchMode,
      onSelectGridAgentIndex,
    };
  });

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const current = stateRef.current;

      // ── Ctrl+Cmd+F (macOS standard) / F11: Toggle native fullscreen in Tauri ──
      const isFullscreenShortcut =
        e.key === 'F11' ||
        (e.ctrlKey && e.metaKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'f');
      if (isFullscreenShortcut && isTauri()) {
        e.preventDefault();
        e.stopPropagation();
        void toggleWindowFullscreen();
        return;
      }

      // Esc closes Command Palette first, or restores a maximized grid pane.
      if (e.key === 'Escape') {
        if (current.commandPaletteOpen) {
          e.preventDefault();
          e.stopPropagation();
          current.onCloseCommandPalette?.();
          return;
        }
        if (current.view === 'grid' && current.expandedPane) {
          const active = document.activeElement as HTMLElement | null;
          const isRenaming = Boolean(
            active &&
              (active.tagName === 'INPUT' ||
                active.tagName === 'TEXTAREA' ||
                active.isContentEditable)
          );
          if (isRenaming) return;
          if (current.focusedTerminal && TerminalManager.isTui(current.focusedTerminal)) {
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          current.onExpandPane?.(null);
          current.onToast?.('Restored grid (Esc)');
        }
        return;
      }

      const isCmdOrCtrl = e.metaKey || e.ctrlKey;
      if (!isCmdOrCtrl) return;

      const key = e.key.toLowerCase();
      const ws = current.activeWorkspace;

      // ── Cmd+K / Ctrl+Shift+K: Toggle Command Palette (even inside xterm or palette input) ──
      // Bare Ctrl+K is intentionally left unhandled so terminal ^K (kill-to-EOL) passes through.
      const isCommandPaletteShortcut =
        key === 'k' &&
        !e.altKey &&
        ((e.metaKey && !e.ctrlKey && !e.shiftKey) || (e.ctrlKey && !e.metaKey && e.shiftKey));
      if (isCommandPaletteShortcut) {
        e.preventDefault();
        e.stopPropagation();
        current.onToggleCommandPalette?.();
        return;
      }

      // Command Palette Open Guard: only Cmd+K / Ctrl+Shift+K and Escape act globally while open.
      if (current.commandPaletteOpen) {
        return;
      }

      // ── Cmd+Shift+1..4 / Ctrl+Shift+1..4: Switch Grid Layout Preset ──
      if (e.shiftKey && !e.altKey && current.onSetLayoutPreset) {
        const nextPreset = PRESET_BY_CODE[e.code] || PRESET_BY_KEY[e.key];
        if (nextPreset) {
          e.preventDefault();
          e.stopPropagation();
          current.onSetLayoutPreset(nextPreset);
          return;
        }
      }

      // ── Cmd+Shift+Z / Ctrl+Shift+Z: Toggle Pane Zoom ──
      if (key === 'z' && e.shiftKey && !e.altKey) {
        if (isFormInput(e.target)) return;
        e.preventDefault();
        e.stopPropagation();
        current.onToggleZoom?.();
        return;
      }

      // ── Cmd+Shift+B / Ctrl+Shift+B: Jump to Next Blocker ──
      if (key === 'b' && e.shiftKey && !e.altKey) {
        e.preventDefault();
        e.stopPropagation();
        current.onJumpToBlocker?.();
        return;
      }

      // ── Cmd+\ / Ctrl+\ (Grid only): Toggle Right Unified Rail ──
      if ((e.code === 'Backslash' || key === '\\') && !e.shiftKey && !e.altKey) {
        if (current.view !== 'grid' || isFormInput(e.target)) return;
        e.preventDefault();
        e.stopPropagation();
        current.onToggleRightRail?.();
        return;
      }

      // ── Cmd+I / Ctrl+I (Grid only): Switch Right Rail Tab ──
      if (key === 'i' && !e.shiftKey && !e.altKey) {
        if (current.view !== 'grid' || isFormInput(e.target)) return;
        e.preventDefault();
        e.stopPropagation();
        current.onToggleRightRailTab?.();
        return;
      }

      // ── Cmd+. / Ctrl+. (Grid only): Cycle Floating Notch Island <-> Orb ──
      if ((e.code === 'Period' || key === '.') && !e.shiftKey && !e.altKey) {
        if (current.view !== 'grid' || isFormInput(e.target)) return;
        e.preventDefault();
        e.stopPropagation();
        current.onCycleNotchMode?.();
        return;
      }

      // ── Ctrl+R: Rename active terminal session (OpenCode-style) ──
      // Uses Ctrl+R specifically (never intercepts Cmd+R browser/webview reload).
      if (key === 'r' && e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        const active = document.activeElement as HTMLElement | null;
        if (!isFormInput(active) && current.onRenameTerminal) {
          let targetTty: string | null = null;
          if (current.view === 'grid' && current.selectedPane && ws) {
            targetTty = ws.panes.find((p) => p.id === current.selectedPane)?.tty || null;
          }
          if (!targetTty) targetTty = current.focusedTerminal;
          if (!targetTty && ws) {
            targetTty = ws.panes.find((p) => Boolean(p.tty))?.tty || null;
          }
          if (targetTty) {
            e.preventDefault();
            e.stopPropagation();
            current.onRenameTerminal(targetTty);
            return;
          }
        }
      }

      if (key === 'm' && e.shiftKey && !e.altKey) {
        if (current.view === 'grid' && current.expandedPane) {
          e.preventDefault();
          e.stopPropagation();
          current.onExpandPane?.(null);
          current.onToast?.('Restored grid (⌘⇧M)');
        }
        return;
      }

      // ── Cmd + T / Ctrl + T: New Tab / New Terminal ──
      if (key === 't' && !e.altKey && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();

        if (current.view === 'ide') {
          current.onAddIdeTerminal?.();
          current.onToast?.('Opened new IDE terminal (⌘T)');
          return;
        }

        // Workspace view: appends a new terminal tab and focuses it
        if (current.view === 'workspace') {
          current.onAddPane();
          current.onToast?.('New terminal tab (⌘T)');
          return;
        }

        // Grid view: fill next available empty slot or append to expand grid
        if (current.view === 'grid') {
          if (!ws) {
            current.onAddPane();
            return;
          }
          const templateCount = ws.template || 4;
          const rawPanes = ws.panes || [];
          const totalSlots = Math.max(templateCount, rawPanes.length);

          let firstEmptySlotIndex = -1;
          for (let i = 0; i < totalSlots; i++) {
            const p = rawPanes[i];
            if (!p || !p.tty) {
              firstEmptySlotIndex = i;
              break;
            }
          }

          if (firstEmptySlotIndex !== -1) {
            current.onAddPane(firstEmptySlotIndex);
            current.onToast?.(`New terminal in Slot ${firstEmptySlotIndex + 1} (⌘T)`);
          } else {
            current.onAddPane();
            current.onToast?.('New terminal added to grid (⌘T)');
          }
          return;
        }

        // Any other view: default to onAddPane
        current.onAddPane();
        current.onToast?.('New terminal created (⌘T)');
        return;
      }

      // ── Cmd + W / Ctrl + W: Close Active Tab / Pane ──
      if (key === 'w' && !e.shiftKey && !e.altKey) {
        // Do not intercept if user is typing in a form or code editor
        if (isFormInput(e.target)) return;

        e.preventDefault();
        e.stopPropagation();

        if (!ws) return;
        const terminalsInWs = ws.panes.filter((p) => p.tty);
        if (terminalsInWs.length <= 1) {
          current.onToast?.('Cannot close the only terminal in workspace', true);
          return;
        }

        if (current.view === 'workspace' && current.focusedTerminal) {
          const pane = ws.panes.find((p) => p.tty === current.focusedTerminal);
          if (pane) {
            current.onRemovePane(pane.id);
            current.onToast?.('Closed terminal tab (⌘W)');
          }
        } else if (current.view === 'grid') {
          const targetPaneId =
            current.selectedPane ||
            (current.focusedTerminal
              ? ws.panes.find((p) => p.tty === current.focusedTerminal)?.id
              : null) ||
            terminalsInWs[0]?.id;

          if (targetPaneId) {
            current.onRemovePane(targetPaneId);
            current.onToast?.('Closed grid pane (⌘W)');
          }
        }
        return;
      }

      // ── Cmd + 1..9 / Ctrl + 1..9: Jump to Priority Agent (Grid) or Tab 1..9 ──
      if (/^[1-9]$/.test(key) && !e.shiftKey && !e.altKey) {
        const index = parseInt(key, 10) - 1;
        if (current.view === 'grid' && current.onSelectGridAgentIndex) {
          if (current.onSelectGridAgentIndex(index)) {
            e.preventDefault();
            e.stopPropagation();
          }
          return;
        }
        if (!ws) return;
        const terminalsInWs = ws.panes.filter((p) => p.tty);
        const target = terminalsInWs[index];
        if (target && target.tty) {
          e.preventDefault();
          e.stopPropagation();
          current.onSelectTerminal(target.tty);
          current.onSelectPane(target.id);
          if (current.view === 'grid' && current.expandedPane) {
            current.onExpandPane?.(target.id);
          }
          try {
            TerminalManager.focus(target.tty);
          } catch {}
          current.onToast?.(`Switched to terminal ${index + 1} (⌘${key})`);
        }
        return;
      }

      // ── Cmd + Shift + [ / ]: Previous / Next Tab ──
      if ((key === '[' || key === ']') && e.shiftKey) {
        if (!ws) return;
        const terminalsInWs = ws.panes.filter((p) => p.tty);
        if (terminalsInWs.length <= 1) return;

        e.preventDefault();
        e.stopPropagation();

        const currentIdx = terminalsInWs.findIndex((p) => p.tty === current.focusedTerminal);
        let nextIdx = 0;
        if (key === '[') {
          nextIdx = currentIdx <= 0 ? terminalsInWs.length - 1 : currentIdx - 1;
        } else {
          nextIdx = currentIdx >= terminalsInWs.length - 1 ? 0 : currentIdx + 1;
        }

        const target = terminalsInWs[nextIdx];
        if (target && target.tty) {
          current.onSelectTerminal(target.tty);
          current.onSelectPane(target.id);
          try {
            TerminalManager.focus(target.tty);
          } catch {}
        }
        return;
      }

      // ── Cmd + Shift + G: Toggle Workspace <-> Grid View ──
      if (key === 'g' && e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        const nextView = current.view === 'grid' ? 'workspace' : 'grid';
        current.onView(nextView);
        current.onToast?.(`Switched to ${nextView === 'grid' ? 'Grid' : 'Workspace'} view (⌘⇧G)`);
        return;
      }

      // ── Cmd + Alt + Arrow Keys: Spatial Navigation in Grid ──
      if (current.view === 'grid' && e.altKey && ws) {
        const terminalsInWs = ws.panes.filter((p) => p.tty);
        if (terminalsInWs.length <= 1) return;

        const currentIdx = terminalsInWs.findIndex(
          (p) => p.id === current.selectedPane || p.tty === current.focusedTerminal
        );
        if (currentIdx === -1) return;

        let nextTargetIdx = -1;
        if (key === 'arrowleft') {
          nextTargetIdx = currentIdx > 0 ? currentIdx - 1 : terminalsInWs.length - 1;
        } else if (key === 'arrowright') {
          nextTargetIdx = currentIdx < terminalsInWs.length - 1 ? currentIdx + 1 : 0;
        } else if (key === 'arrowup') {
          // Assume 2-4 columns; jump back by estimated row step or wrap
          nextTargetIdx = Math.max(0, currentIdx - 2);
        } else if (key === 'arrowdown') {
          nextTargetIdx = Math.min(terminalsInWs.length - 1, currentIdx + 2);
        }

        if (nextTargetIdx !== -1 && nextTargetIdx !== currentIdx) {
          e.preventDefault();
          e.stopPropagation();
          const target = terminalsInWs[nextTargetIdx];
          if (target && target.tty) {
            current.onSelectTerminal(target.tty);
            current.onSelectPane(target.id);
            if (current.expandedPane) {
              current.onExpandPane?.(target.id);
            }
            try {
              TerminalManager.focus(target.tty);
            } catch {}
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, { capture: true });
    return () => {
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
    };
  }, []);
}
