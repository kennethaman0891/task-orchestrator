import assert from 'node:assert/strict';
import { playSkydiveChime, type SkydiveChimeKind } from './wakeChime';

async function runTests() {
  // 1. SSR / Node fallback without window
  assert.equal(playSkydiveChime('none'), false, 'none chime returns false without window');
  assert.doesNotThrow(() => {
    assert.equal(playSkydiveChime('orbital'), false);
    assert.equal(playSkydiveChime('terminal'), false);
  });

  // 2. Mock AudioContext tracking creation, start, and resume
  let createdOscillators = 0;
  let startedOscillators = 0;
  let stoppedOscillators = 0;
  let resumeCalls = 0;
  let initialState: AudioContextState | 'interrupted' = 'suspended';
  let resolveResume: (() => void) | null = null;
  let latestCtx: MockAudioContext | null = null;

  class MockGainNode {
    gain = {
      setValueAtTime: (_val: number, _time: number) => {},
      exponentialRampToValueAtTime: (_val: number, _time: number) => {},
    };
    connect(_target: unknown) {}
    disconnect() {}
  }

  class MockOscillatorNode {
    type: OscillatorType = 'sine';
    frequency = {
      setValueAtTime: (_freq: number, _startTime: number) => {},
    };
    constructor() {
      createdOscillators += 1;
    }
    connect(_target: unknown) {}
    disconnect() {}
    start(_time?: number) {
      startedOscillators += 1;
    }
    stop(_time?: number) {
      stoppedOscillators += 1;
    }
  }

  class MockAudioContext {
    state: AudioContextState | 'interrupted' = initialState;
    currentTime = 1.0;
    destination = {};
    constructor() {
      latestCtx = this;
    }
    createOscillator() {
      return new MockOscillatorNode() as unknown as OscillatorNode;
    }
    createGain() {
      return new MockGainNode() as unknown as GainNode;
    }
    resume() {
      resumeCalls += 1;
      return new Promise<void>((resolve) => {
        resolveResume = () => {
          this.state = 'running';
          resolve();
        };
      });
    }
  }

  const listeners = new Map<string, Array<() => void>>();
  let removedListeners = 0;

  (globalThis as Record<string, unknown>).window = {
    AudioContext: MockAudioContext,
    addEventListener: (event: string, fn: () => void) => {
      const list = listeners.get(event) ?? [];
      list.push(fn);
      listeners.set(event, list);
    },
    removeEventListener: (event: string, fn: () => void) => {
      const list = listeners.get(event) ?? [];
      listeners.set(
        event,
        list.filter((item) => item !== fn),
      );
      removedListeners += 1;
    },
  };

  // 3. 'none' returns false even with AudioContext present
  assert.equal(playSkydiveChime('none'), false, 'none chime must return false');
  assert.equal(createdOscillators, 0, 'none chime must not create oscillators');

  // 4. Suspended AudioContext: must NOT create/start oscillators before resume() resolves
  initialState = 'suspended';
  const suspendedResult = playSkydiveChime('orbital');
  assert.equal(suspendedResult, true, 'suspended chime returns true while resuming');
  assert.equal(resumeCalls, 1, 'resume() should be called once for suspended context');
  assert.equal(createdOscillators, 0, 'oscillators must not be created while suspended');
  assert.equal(startedOscillators, 0, 'oscillators must not be started while suspended');
  assert.equal(listeners.get('pointerdown')?.length, 1, 'pointerdown unlock listener should be installed eagerly');
  assert.equal(listeners.get('keydown')?.length, 1, 'keydown unlock listener should be installed eagerly');

  assert.ok(resolveResume, 'resume resolver should be captured');
  (resolveResume as () => void)();
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(createdOscillators, 3, 'orbital chime should create 3 oscillators after resume');
  assert.equal(startedOscillators, 3, 'orbital chime should start 3 oscillators after resume');
  assert.equal(stoppedOscillators, 3, 'orbital chime should stop 3 oscillators after resume');

  // 5. Running AudioContext: creates and starts oscillators synchronously
  createdOscillators = 0;
  startedOscillators = 0;
  stoppedOscillators = 0;
  resumeCalls = 0;
  assert.ok(latestCtx);
  (latestCtx as MockAudioContext).state = 'running';

  const runningResult = playSkydiveChime('terminal');
  assert.equal(runningResult, true, 'running chime returns true');
  assert.equal(resumeCalls, 0, 'resume() should not be called when already running');
  assert.equal(createdOscillators, 2, 'terminal chime creates 2 oscillators synchronously');
  assert.equal(startedOscillators, 2, 'terminal chime starts 2 oscillators synchronously');
  assert.equal(stoppedOscillators, 2, 'terminal chime stops 2 oscillators synchronously');

  // 6. All chime kinds run cleanly without throwing
  const allKinds: SkydiveChimeKind[] = [
    'orbital',
    'terminal',
    'stealth',
    'approval',
    'success',
    'kill',
    'none',
  ];
  for (const kind of allKinds) {
    assert.doesNotThrow(() => {
      const ok = playSkydiveChime(kind);
      assert.equal(ok, kind !== 'none', `unexpected result for ${kind}`);
    });
  }

  // 7. Gesture unlock removes both listeners once fired
  const pointerUnlock = listeners.get('pointerdown')?.[0];
  assert.ok(pointerUnlock, 'pointerdown unlock callback should exist');
  pointerUnlock();
  assert.equal(removedListeners, 2, 'unlock should remove pointerdown and keydown listeners');

  // 8. resume() rejection logs via console.warn instead of failing silently
  const originalWarn = console.warn;
  const warnMessages: unknown[][] = [];
  console.warn = (...args: unknown[]) => {
    warnMessages.push(args);
  };
  try {
    assert.ok(latestCtx);
    (latestCtx as MockAudioContext).state = 'suspended';
    (latestCtx as MockAudioContext).resume = () => Promise.reject(new Error('autoplay blocked'));
    assert.equal(playSkydiveChime('orbital'), true);
    await Promise.resolve();
    await Promise.resolve();
    assert.equal(warnMessages.length, 1, 'resume rejection should log a warning');
  } finally {
    console.warn = originalWarn;
  }

  console.log('All wake chime tests passed successfully.');
}

void runTests();
