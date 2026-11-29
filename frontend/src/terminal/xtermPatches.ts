// DECRQM (`CSI $ p` / `CSI ? $ p`) must be answered.
//
// xterm's requestMode used to throw `ReferenceError: Can't find variable: i`
// on WKWebView (diag 2026-10-16, opencode crash loop). A consuming no-op
// stopped the throw by never replying. Antigravity's `/usage` panel queries
// terminal modes and waits for DECRPM (`CSI ... $ y`). With no reply the CLI
// sits in kevent: the quota screen is already painted and the pane is dead.
//
// Later registrations run first. This handler calls requestMode when it
// works, and on a throw still replies "not recognized" (Pm=0) so the parser
// does not abort and the CLI does not wait.

import type { Terminal } from '@xterm/xterm';

interface CsiId {
  prefix?: string;
  intermediates?: string;
  final: string;
}

interface ModeParamsObject {
  params?: ArrayLike<number>;
}

type ModeParams = ModeParamsObject | (number | number[])[];

interface ModeParser {
  registerCsiHandler?: (id: CsiId, handler: (params: ModeParams) => boolean) => unknown;
}

function extractFirstMode(params: ModeParams | null | undefined): number {
  if (!params) return 0;
  if (Array.isArray(params)) {
    const first = params[0];
    return Array.isArray(first) ? (first[0] ?? 0) : (first ?? 0);
  }
  return params.params?.[0] ?? 0;
}

function reportUnrecognized(term: Terminal, ansi: boolean, mode: number): void {
  const core = (term as unknown as {
    _core?: { _coreService?: { triggerDataEvent?: (data: string) => void } };
  })._core?._coreService;
  const safeMode = Number.isFinite(mode) ? mode : 0;
  const seq = `\x1b[${ansi ? '' : '?'}${safeMode};0$y`;
  try { core?.triggerDataEvent?.(seq); } catch { /* no reply path */ }
}

function modeHandler(term: Terminal, ansi: boolean): (params: ModeParams) => boolean {
  return (params) => {
    const input = (term as unknown as {
      _core?: { _inputHandler?: { requestMode?: (p: ModeParamsObject, ansi: boolean) => boolean } };
    })._core?._inputHandler;
    try {
      if (!Array.isArray(params) && input?.requestMode) {
        return input.requestMode(params, ansi) !== false;
      }
    } catch {
      // WebKit threw inside requestMode. Fall through and answer.
    }
    reportUnrecognized(term, ansi, extractFirstMode(params));
    return true;
  };
}

function register(parser: ModeParser | null | undefined, term: Terminal): void {
  if (!parser?.registerCsiHandler) return;
  parser.registerCsiHandler({ intermediates: '$', final: 'p' }, modeHandler(term, true));
  parser.registerCsiHandler({ prefix: '?', intermediates: '$', final: 'p' }, modeHandler(term, false));
}

export function patchXtermDecrqm(term: Terminal): void {
  try {
    register(term.parser as ModeParser | undefined, term);
    const coreParser = (term as unknown as {
      _core?: { _inputHandler?: { _parser?: ModeParser } };
    })._core?._inputHandler?._parser;
    if (coreParser && coreParser !== (term.parser as unknown)) {
      register(coreParser, term);
    }
  } catch {
    /* patch unavailable — non-fatal */
  }
}
