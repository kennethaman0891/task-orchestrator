import assert from 'node:assert/strict';
import {
  deriveWorkbenchTier,
  sortWorkbenchAgents,
  selectStageAgents,
  findNextBlocker,
  extractTailLine,
  extractTelemetry,
  isBlockerTier,
  presetMaxPanes,
  type WorkbenchTier,
} from './stageModel';
import { deriveTaskStatus, minTerminal } from '@/lib/status';
import { TerminalManager } from '@/terminal/TerminalManager';
import type { Pane } from '@/lib/workspace';
import type { UnifiedTerminal } from '@/types';

function makeEntry(overrides: Partial<UnifiedTerminal> = {}): UnifiedTerminal {
  return {
    ...minTerminal('tty-test'),
    is_live: true,
    ...overrides,
  };
}

function makeItem(id: string, tty: string | null, tier: WorkbenchTier, slotIndex: number) {
  return {
    pane: { id, tty } as Pane,
    tier,
    slotIndex,
  };
}

// 1. Transient !entry invariant: closed / stopped without entry MUST map to IDLE, never ERROR
assert.equal(deriveWorkbenchTier('closed', undefined, []), 'IDLE');
assert.equal(deriveWorkbenchTier('stopped', undefined, []), 'IDLE');
assert.equal(deriveWorkbenchTier('idle', undefined, []), 'IDLE');
assert.equal(deriveWorkbenchTier('empty', undefined, []), 'IDLE');

// 2. ERROR tier mappings when entry exists or process/task failed
assert.equal(deriveWorkbenchTier('closed', makeEntry({ is_live: false }), []), 'ERROR');
assert.equal(deriveWorkbenchTier('stopped', makeEntry({ is_live: true }), []), 'ERROR');
assert.equal(
  deriveWorkbenchTier('idle', makeEntry({ rust_status: 'exited' }), []),
  'ERROR',
);
assert.equal(
  deriveWorkbenchTier('idle', makeEntry({ rust_status: 'killed' }), []),
  'ERROR',
);
for (const badStatus of ['failed', 'error', 'blocked', 'cancelled', 'canceled']) {
  assert.equal(
    deriveWorkbenchTier(
      'idle',
      makeEntry({
        current_task: {
          id: 't1',
          description: 'test',
          status: badStatus as any,
          created_at: 0,
          started_at: null,
          completed_at: null,
          summary: '',
          context: '',
          output: '',
        },
      }),
      [],
    ),
    'ERROR',
    `task status ${badStatus} should map to ERROR`,
  );
}

// 3. ASKING & RUNNING & IDLE with live buffer or preview empty-buffer fallback
assert.equal(deriveWorkbenchTier('asking', makeEntry(), ['Do you want to proceed? [y/N]']), 'ASKING');
assert.equal(deriveWorkbenchTier('running', makeEntry(), ['thinking...']), 'RUNNING');
assert.equal(deriveWorkbenchTier('over', makeEntry(), ['>']), 'IDLE');

// Empty-buffer preview signals (lines.length === 0)
assert.equal(
  deriveWorkbenchTier(
    'idle',
    makeEntry({
      current_task: {
        id: 't2',
        description: 'ask',
        status: 'asking' as any,
        created_at: 0,
        started_at: null,
        completed_at: null,
        summary: '',
        context: '',
        output: '',
      },
    }),
    [],
  ),
  'ASKING',
);
assert.equal(
  deriveWorkbenchTier(
    'idle',
    makeEntry({ live_output: 'Allow bash command: rm -rf /tmp/test? [y/N]' }),
    [],
  ),
  'ASKING',
);
assert.equal(
  deriveWorkbenchTier(
    'idle',
    makeEntry({
      opencode_status: {
        state: 'waiting',
        last_update_ms: 1,
        last_text: 'Do you want to continue with migration?',
      },
    }),
    [],
  ),
  'ASKING',
);
assert.equal(
  deriveWorkbenchTier(
    'idle',
    makeEntry({
      opencode_status: {
        state: 'working',
        last_update_ms: 1,
        last_text: 'Refactoring stageModel',
      },
    }),
    [],
  ),
  'RUNNING',
);
assert.equal(
  deriveWorkbenchTier(
    'idle',
    makeEntry({
      current_task: {
        id: 't3',
        description: 'run',
        status: 'running',
        created_at: 0,
        started_at: null,
        completed_at: null,
        summary: '',
        context: '',
        output: '',
      },
    }),
    [],
  ),
  'RUNNING',
);

// 4. Priority sort: ASKING (0) -> ERROR (1) -> RUNNING (2) -> IDLE (3), tie-break slotIndex asc
const unsorted = [
  makeItem('p4', 'tty-4', 'IDLE', 0),
  makeItem('p2', 'tty-2', 'RUNNING', 1),
  makeItem('p5', 'tty-5', 'ASKING', 4),
  makeItem('p1', 'tty-1', 'ERROR', 2),
  makeItem('p3', 'tty-3', 'ASKING', 1),
  makeItem('p6', 'tty-6', 'RUNNING', 0),
];
const sorted = sortWorkbenchAgents(unsorted);
assert.deepEqual(
  sorted.map((x) => x.pane.id),
  ['p3', 'p5', 'p1', 'p6', 'p2', 'p4'],
);

// 5. Stage slicing & filled filtering & off-stage promotion & on-stage preservation & non-destructive zoom
const withEmpty = [
  makeItem('p-asking', 'tty-a', 'ASKING', 0),
  makeItem('p-empty', null, 'IDLE', 1),
  makeItem('p-error', 'tty-e', 'ERROR', 2),
  makeItem('p-run1', 'tty-r1', 'RUNNING', 3),
  makeItem('p-run2', 'tty-r2', 'RUNNING', 4),
  makeItem('p-idle', 'tty-i', 'IDLE', 5),
];

// Filled filter & maxPanes=3 (1plus2)
const stage3 = selectStageAgents(withEmpty, null, presetMaxPanes('1plus2'), false);
assert.deepEqual(
  stage3.map((x) => x.pane.id),
  ['p-asking', 'p-error', 'p-run1'],
);

// On-stage focus preserves slot positions (does NOT reshuffle p-error to slot 0)
const stage3OnStageFocus = selectStageAgents(withEmpty, 'p-error', 3, false);
assert.deepEqual(
  stage3OnStageFocus.map((x) => x.pane.id),
  ['p-asking', 'p-error', 'p-run1'],
);

// Off-stage focus promotes focused pane to slot 0 and caps at maxPanes
const stage3Promoted = selectStageAgents(withEmpty, 'p-idle', 3, false);
assert.deepEqual(
  stage3Promoted.map((x) => x.pane.id),
  ['p-idle', 'p-asking', 'p-error'],
);

// Zoomed returns strictly [focused] non-destructively
const zoomed = selectStageAgents(withEmpty, 'tty-r2', 4, true);
assert.deepEqual(
  zoomed.map((x) => x.pane.id),
  ['p-run2'],
);

// Empty filled panes -> []
assert.deepEqual(selectStageAgents([makeItem('g1', null, 'IDLE', 0)], null, 4, false), []);

// 6. Blocker detection & cycling
assert.equal(isBlockerTier('ASKING'), true);
assert.equal(isBlockerTier('ERROR'), true);
assert.equal(isBlockerTier('RUNNING'), false);
assert.equal(isBlockerTier('IDLE'), false);

const blockerItems = [
  makeItem('b1', 't1', 'ASKING', 0),
  makeItem('b2', 't2', 'ERROR', 1),
  makeItem('r1', 't3', 'RUNNING', 2),
];
assert.equal(findNextBlocker(blockerItems, null)?.pane.id, 'b1');
assert.equal(findNextBlocker(blockerItems, 'b1')?.pane.id, 'b2');
assert.equal(findNextBlocker(blockerItems, 'b2')?.pane.id, 'b1');
assert.equal(findNextBlocker([makeItem('r1', 't3', 'RUNNING', 0)], null), null);

// 7. Tail extraction & telemetry extraction
assert.equal(
  extractTailLine(['\u001b[32m✔ Build ok\u001b[0m', '   '], undefined),
  '✔ Build ok',
);
assert.equal(
  extractTailLine([], makeEntry({ live_output: 'line 1\nline 2' })),
  'line 2',
);

const tel = extractTelemetry({
  cli: 'claude',
  cliName: 'Claude Code',
  entry: makeEntry({ cwd: '/Users/dev/tto-golden', window_name: 'main' }),
  elapsedStr: '1m 20s',
  layoutPreset: '1plus2',
});
assert.equal(tel.runtime, 'Claude Code');
assert.equal(tel.workspaceBranch, 'tto-golden · main');
assert.equal(tel.elapsed, '1m 20s');
assert.equal(tel.presetLabel, '1+2 Main & Stack');

// 8. deriveTaskStatus preview (!isTauri) empty-buffer fallback
{
  const prevLastLines = TerminalManager.lastLines;
  TerminalManager.lastLines = () => [];
  try {
    assert.equal(
      deriveTaskStatus(
        'preview-ask-1',
        makeEntry({
          current_task: {
            id: 'a1',
            description: 'ask',
            status: 'asking' as any,
            created_at: 0,
            started_at: null,
            completed_at: null,
            summary: '',
            context: '',
            output: '',
          },
        }),
        false,
      ),
      'asking',
    );
    assert.equal(
      deriveTaskStatus(
        'preview-ask-2',
        makeEntry({ live_output: 'Do you want to proceed? [y/N]' }),
        false,
      ),
      'asking',
    );
    assert.equal(
      deriveTaskStatus(
        'preview-work-1',
        makeEntry({
          opencode_status: { state: 'working', last_update_ms: 1, last_text: 'Editing' },
        }),
        false,
      ),
      'running',
    );
    assert.equal(
      deriveTaskStatus(
        'preview-work-2',
        makeEntry({
          current_task: {
            id: 'r1',
            description: 'run',
            status: 'running',
            created_at: 0,
            started_at: null,
            completed_at: null,
            summary: '',
            context: '',
            output: '',
          },
        }),
        false,
      ),
      'running',
    );
    assert.equal(deriveTaskStatus('preview-idle', makeEntry(), false), 'idle');
  } finally {
    TerminalManager.lastLines = prevLastLines;
  }
}

// 9. Regression: completed ('over') task with empty buffer & stale live_output question/marker must remain IDLE
assert.equal(
  deriveWorkbenchTier(
    'over',
    makeEntry({
      current_task: {
        id: 't-done-ask',
        description: 'completed task',
        status: 'done' as any,
        created_at: 0,
        started_at: 1,
        completed_at: 2,
        summary: '',
        context: '',
        output: '',
      },
      live_output: 'Allow tool execution? [y/N]',
    }),
    [],
  ),
  'IDLE',
  'completed over task with stale question in live_output must map to IDLE, not ASKING',
);
assert.equal(
  deriveWorkbenchTier(
    'over',
    makeEntry({
      current_task: {
        id: 't-done-work',
        description: 'completed task',
        status: 'completed' as any,
        created_at: 0,
        started_at: 1,
        completed_at: 2,
        summary: '',
        context: '',
        output: '',
      },
      live_output: 'thinking...',
    }),
    [],
  ),
  'IDLE',
  'completed over task with stale active marker in live_output must map to IDLE, not RUNNING',
);

console.log('stageModel checks passed');
