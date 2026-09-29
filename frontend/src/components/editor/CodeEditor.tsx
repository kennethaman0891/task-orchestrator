'use client';

import { useEffect, useRef, useState } from 'react';
import { EditorView, highlightActiveLine } from '@codemirror/view';
import { basicSetup } from 'codemirror';
import { EditorState } from '@codemirror/state';
import { indentWithTab } from '@codemirror/commands';
import { foldGutter, foldKeymap } from '@codemirror/language';
import { searchKeymap, highlightSelectionMatches } from '@codemirror/search';
import { showMinimap } from '@oeyoews/codemirror-minimap';
import { getLanguage } from '@/lib/format';
import { useTheme } from '@/contexts/ThemeContext';

// Import language extensions statically for better tree-shaking
import { javascript as cmJavascript } from '@codemirror/lang-javascript';
import { python as cmPython } from '@codemirror/lang-python';
import { html as cmHtml } from '@codemirror/lang-html';
import { css as cmCss } from '@codemirror/lang-css';
import { json as cmJson } from '@codemirror/lang-json';

interface Props {
  path: string;
  initialContent: string;
  onSave: (content: string) => void;
  onChange?: (content: string) => void;
  loading?: boolean;
  error?: string | null;
}

function getLanguageExtension(lang: string): any[] {
  switch (lang) {
    case 'javascript':
    case 'typescript':
      return [cmJavascript({ typescript: lang === 'typescript' })];
    case 'python':
      return [cmPython()];
    case 'html':
      return [cmHtml()];
    case 'css':
      return [cmCss()];
    case 'json':
      return [cmJson()];
    default:
      return [];
  }
}

export function CodeEditor({ path, initialContent, onSave, onChange, loading, error }: Props) {
  const { theme: t } = useTheme();
  const containerRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const initialContentRef = useRef(initialContent);
  const [isDirty, setIsDirty] = useState(false);

  // Sync initial content when file changes
  useEffect(() => {
    initialContentRef.current = initialContent;
    setIsDirty(false);
  }, [initialContent]);

  // Setup CodeMirror editor
  useEffect(() => {
    if (!containerRef.current) return;

    const lang = getLanguage(path);
    const languageExtensions = getLanguageExtension(lang);

    const state = EditorState.create({
      doc: initialContent,
      extensions: [
        basicSetup,
        ...languageExtensions,
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            const newContent = update.state.doc.toString();
            setIsDirty(newContent !== initialContentRef.current);
            onChange?.(newContent);
          }
        }),
        EditorView.lineWrapping,
        foldGutter(),
        showMinimap.compute(['doc'], () => ({
          create: () => {
            const dom = document.createElement('div');
            dom.style.width = '80px';
            dom.style.height = '100%';
            return { dom };
          },
          displayText: 'blocks',
          showOverlay: 'mouse-over',
        })),
        highlightActiveLine(),
        indentWithTab,
        searchKeymap,
        foldKeymap,
        highlightSelectionMatches,
        EditorView.theme({
          '&': {
            height: '100%',
            background: t.colors.bg.primary,
            color: t.colors.text.primary,
          },
          '.cm-scroller': {
            fontFamily: t.fontFamily.mono,
            fontSize: t.fontSize.xs,
            lineHeight: '1.5',
          },
          '.cm-gutters': {
            background: t.colors.bg.secondary,
            borderColor: t.colors.border.subtle,
            color: t.colors.text.muted,
          },
          '.cm-activeLine': {
            background: t.colors.bg.hover,
          },
          '.cm-cursor': {
            borderLeftColor: t.colors.text.primary,
          },
          '.cm-content': {
            color: t.colors.text.primary,
          },
          '.cm-matchingBracket': {
            background: t.colors.accent.light,
          },
          '.cm-selectionBackground': {
            background: t.colors.accent.light,
          },
          '.cm-tooltip': {
            background: t.colors.bg.elevated,
            border: `1px solid ${t.colors.border.primary}`,
            color: t.colors.text.primary,
          },
          '.cm-tooltip-autocomplete': {
            '& > ul': {
              fontFamily: t.fontFamily.mono,
              fontSize: t.fontSize.xs,
            },
            '& li': {
              padding: `${t.spacing.xs} ${t.spacing.sm}`,
            },
            '& li[aria-selected]': {
              background: t.colors.bg.hover,
              color: t.colors.text.primary,
            },
          },
          '.cm-panel': {
            background: t.colors.bg.secondary,
            border: `1px solid ${t.colors.border.subtle}`,
            color: t.colors.text.primary,
          },
          '.cm-searching': {
            background: t.colors.warning.light,
            color: t.colors.warning.primary,
          },
        }),
      ],
    });

    const view = new EditorView({
      state,
      parent: containerRef.current,
    });
    viewRef.current = view;

    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, [path, initialContent, t, onChange]);

  // Handle Cmd/Ctrl+S shortcut
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 's') {
        e.preventDefault();
        if (isDirty && !loading) {
          const content = viewRef.current?.state.doc.toString() || initialContent;
          onSave(content);
        }
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isDirty, loading, initialContent, onSave]);

  if (loading) {
    return (
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flex: 1,
        color: t.colors.text.muted,
        fontSize: t.fontSize.xs,
      }}>
        Loading...
      </div>
    );
  }

  if (error) {
    return (
      <div style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flex: 1,
        color: t.colors.danger.primary,
        fontSize: t.fontSize.xs,
        padding: t.spacing.md,
      }}>
        {error}
      </div>
    );
  }

  return (
    <div style={{
      display: 'flex',
      flexDirection: 'column',
      gap: t.spacing.xs,
      minHeight: 0,
      flex: 1,
    }}>
      {/* Header with filename and save button */}
      <div style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
      }}>
        <div style={{
          fontSize: t.fontSize.xs,
          fontWeight: t.fontWeight.semibold,
          color: t.colors.text.muted,
          textTransform: 'uppercase',
          letterSpacing: '0.5px',
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}>
          {path.split('/').pop() || path}
        </div>
        <div style={{ display: 'flex', gap: t.spacing.xs, alignItems: 'center' }}>
          {isDirty && (
            <button
              onClick={() => {
                const content = viewRef.current?.state.doc.toString() || initialContent;
                onSave(content);
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: t.spacing.xs,
                border: 'none',
                borderRadius: t.borderRadius.sm,
                fontFamily: t.fontFamily.sans,
                fontWeight: t.fontWeight.medium,
                cursor: 'pointer',
                transition: 'all 0.1s ease',
                whiteSpace: 'nowrap',
                userSelect: 'none',
                outline: 'none',
                padding: `4px ${t.spacing.md}`,
                fontSize: t.fontSize.xs,
                height: '28px',
                background: t.colors.accent.primary,
                color: t.colors.text.inverse,
              }}
              title="Save (Cmd/Ctrl+S)"
            >
              Save
            </button>
          )}
        </div>
      </div>

      {/* Editor container */}
      <div
        ref={containerRef}
        style={{
          flex: 1,
          minHeight: 0,
          border: `1px solid ${t.colors.border.subtle}`,
          borderRadius: t.borderRadius.sm,
          overflow: 'hidden',
        }}
      />
    </div>
  );
}
