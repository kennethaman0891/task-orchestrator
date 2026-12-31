import { ACTION_PARAM_SCHEMAS, ALL_ACTION_TYPES, useActionBus, type TtoActionType } from './actionBus';

function assert(cond: boolean, message: string) {
  if (!cond) throw new Error(message);
}

async function runTests() {
  const bus = useActionBus.getState();

  // Reset state
  bus.clearTimeline();
  bus.setHudState('armed', '');

  let sentCommands: string[] = [];
  let observedCalls: Array<{ paneId?: string; label?: string; lines?: number }> = [];
  let editInputCalls: Array<{ operation: string; count?: number; text?: string; submit?: boolean }> = [];
  let screenCaptureCount = 0;
  let guiCalls: Array<{ appName: string; targetLabel: string }> = [];
  let stopAllCount = 0;

  bus.registerHandlers({
    'workspace.list': async () => ['alpha', 'beta'],
    'pane.observe': async (params) => {
      observedCalls.push(params);
      return { tty: 'tty1', label: params.label ?? 'Claude', cli: 'claude', busy: false, lines: ['ready>'], text: 'ready>' };
    },
    'pane.editInput': async (params) => {
      editInputCalls.push(params);
      return { ok: true, operation: params.operation };
    },
    'pane.sendCommand': async (params) => {
      sentCommands.push(params.command);
      return { ok: true, command: params.command };
    },
    'screen.capture': async () => {
      screenCaptureCount += 1;
      return { activeApp: 'Terminal', width: 1920, height: 1080, timestampMs: 123456, hasImage: true };
    },
    'gui.action': async (params) => {
      guiCalls.push({ appName: params.appName, targetLabel: params.targetLabel });
      return { clicked: true };
    },
    'skydive.stopAll': () => {
      stopAllCount += 1;
    },
  });

  // 1. Zod validation rejects invalid params
  const invalidEntry = await useActionBus.getState().dispatchAction({
    action: 'pane.sendCommand',
    params: { command: '' },
    source: 'chat',
    skydiveSettings: { operatingMode: 'background', dryRun: false },
  });
  assert(invalidEntry.status === 'failed', `Expected failed for invalid params, got ${invalidEntry.status}`);
  assert(sentCommands.length === 0, 'Handler should not run on invalid params');

  // 2. SAFE action executes immediately when dryRun is false
  const listEntry = await useActionBus.getState().dispatchAction({
    action: 'workspace.list',
    params: {},
    source: 'wake-word',
    transcript: 'list workspaces',
    skydiveSettings: { operatingMode: 'background', dryRun: false },
  });
  assert(listEntry.status === 'done', `Expected done for workspace.list, got ${listEntry.status}`);
  assert(listEntry.risk === 'SAFE', `Expected SAFE risk, got ${listEntry.risk}`);
  assert(JSON.stringify(listEntry.output) === JSON.stringify(['alpha', 'beta']), 'Output recorded');
  assert(typeof listEntry.durationMs === 'number' && listEntry.durationMs >= 0, 'durationMs recorded');

  // 3. Dry-run mode intercepts execution
  const dryEntry = await useActionBus.getState().dispatchAction({
    action: 'pane.sendCommand',
    params: { command: 'npm test' },
    source: 'hotkey',
    skydiveSettings: { operatingMode: 'dry-run', dryRun: true },
  });
  assert(dryEntry.status === 'dry_run', `Expected dry_run, got ${dryEntry.status}`);
  assert(sentCommands.length === 0, 'Dry-run must not execute handler');

  // 4. BLOCKED command refused immediately (even when dryRun=false)
  const blockedEntry = await useActionBus.getState().dispatchAction({
    action: 'pane.sendCommand',
    params: { command: 'echo ok && rm -rf /tmp/x' },
    source: 'wake-word',
    skydiveSettings: { operatingMode: 'drive', dryRun: false },
  });
  assert(blockedEntry.risk === 'BLOCKED', `Expected BLOCKED risk, got ${blockedEntry.risk}`);
  assert(blockedEntry.status === 'rejected', `Expected rejected status, got ${blockedEntry.status}`);
  assert(sentCommands.length === 0, 'BLOCKED command must never execute');
  assert((await useActionBus.getState().approveEntry(blockedEntry.id)) === null, 'BLOCKED cannot be approved');

  // 5. DANGEROUS command queues as awaiting_approval, then executes on approveEntry
  const dangerousEntry = await useActionBus.getState().dispatchAction({
    action: 'pane.sendCommand',
    params: { command: 'git reset --hard HEAD~1' },
    source: 'qwen-prime',
    skydiveSettings: { operatingMode: 'background', dryRun: false },
  });
  assert(dangerousEntry.risk === 'DANGEROUS', `Expected DANGEROUS risk, got ${dangerousEntry.risk}`);
  assert(dangerousEntry.status === 'awaiting_approval', `Expected awaiting_approval, got ${dangerousEntry.status}`);
  assert(useActionBus.getState().hudState === 'awaiting_approval', 'HUD transitions to awaiting_approval');
  assert(sentCommands.length === 0, 'DANGEROUS command must wait for approval');

  const approved = await useActionBus.getState().approveEntry(dangerousEntry.id);
  assert(approved !== null && approved.status === 'done', 'Approved DANGEROUS entry should execute and finish');
  assert(sentCommands.length === 1 && sentCommands[0] === 'git reset --hard HEAD~1', 'Approved command executed once');

  // 6. Rejecting a DANGEROUS entry marks it rejected without executing
  const rejectTarget = await useActionBus.getState().dispatchAction({
    action: 'pane.sendCommand',
    params: { command: 'kill -9 9999' },
    source: 'skill',
    skydiveSettings: { operatingMode: 'background', dryRun: false },
  });
  assert(rejectTarget.status === 'awaiting_approval', 'kill -9 awaits approval');
  useActionBus.getState().rejectEntry(rejectTarget.id);
  const afterReject = useActionBus.getState().timeline.find((e) => e.id === rejectTarget.id);
  assert(afterReject?.status === 'rejected', 'Rejected entry marked rejected');
  assert(sentCommands.length === 1, 'Rejected command did not execute');

  // 7. GUI actions respect allowlist and hard blocks
  const guiBlocked = await useActionBus.getState().dispatchAction({
    action: 'gui.action',
    params: { appName: '1Password', targetLabel: 'Unlock' },
    source: 'wake-word',
    skydiveSettings: { operatingMode: 'drive', dryRun: false, appAllowlist: ['Google Chrome'] },
  });
  assert(guiBlocked.risk === 'BLOCKED' && guiBlocked.status === 'rejected', '1Password GUI action blocked');

  const guiOutside = await useActionBus.getState().dispatchAction({
    action: 'gui.action',
    params: { appName: 'Slack', targetLabel: 'Click channel' },
    source: 'wake-word',
    skydiveSettings: { operatingMode: 'drive', dryRun: false, appAllowlist: ['Google Chrome'] },
  });
  assert(guiOutside.risk === 'DANGEROUS' && guiOutside.status === 'awaiting_approval', 'Out-of-allowlist GUI awaits approval');

  const guiAllowed = await useActionBus.getState().dispatchAction({
    action: 'gui.action',
    params: { appName: 'Google Chrome', targetLabel: 'Reload tab', actionType: 'click' },
    source: 'wake-word',
    skydiveSettings: { operatingMode: 'drive', dryRun: false, appAllowlist: ['Google Chrome'] },
  });
  assert(guiAllowed.risk === 'MUTATE' && guiAllowed.status === 'done', 'Allowlisted GUI action executes');
  assert(guiCalls.length === 1, 'GUI handler invoked once');

  // 8. approveAllPending approves remaining queued entries
  const approvedAll = await useActionBus.getState().approveAllPending();
  assert(approvedAll.length === 1 && approvedAll[0].id === guiOutside.id && approvedAll[0].status === 'done', 'approveAllPending executed queued GUI action');
  assert(guiCalls.length === 2, 'GUI handler invoked second time after approveAllPending');

  // 9. Kill switch marks pending as killed, calls stopAll, blocks new dispatches, and resets on re-arm
  const pendingBeforeKill = await useActionBus.getState().dispatchAction({
    action: 'pane.sendCommand',
    params: { command: 'git clean -fd' },
    source: 'chat',
    skydiveSettings: { operatingMode: 'background', dryRun: false },
  });
  assert(pendingBeforeKill.status === 'awaiting_approval', 'Pending before kill switch');

  useActionBus.getState().triggerKillSwitch();
  assert(useActionBus.getState().isKilled === true, 'isKilled is true after triggerKillSwitch');
  assert(useActionBus.getState().hudState === 'killed', 'hudState is killed');
  assert(stopAllCount === 1, 'skydive.stopAll handler called once');
  const killedItem = useActionBus.getState().timeline.find((e) => e.id === pendingBeforeKill.id);
  assert(killedItem?.status === 'killed', 'Pending entry marked killed');

  const whileKilled = await useActionBus.getState().dispatchAction({
    action: 'workspace.list',
    params: {},
    source: 'chat',
    skydiveSettings: { operatingMode: 'background', dryRun: false },
  });
  assert(whileKilled.status === 'killed', 'New dispatch while killed is immediately killed');

  // Re-arming resets isKilled cleanly
  useActionBus.getState().setHudState('armed', 'ready');
  assert(useActionBus.getState().isKilled === false, 'Re-arming resets isKilled to false');
  assert(useActionBus.getState().hudTranscript === 'ready', 'setHudState updates transcript');

  const afterRearm = await useActionBus.getState().dispatchAction({
    action: 'workspace.list',
    params: {},
    source: 'chat',
    skydiveSettings: { operatingMode: 'background', dryRun: false },
  });
  assert(afterRearm.status === 'done', 'Dispatch works again after re-arming');

  // 10. Drawer and Studio toggles
  useActionBus.getState().setDrawerOpen(true);
  useActionBus.getState().setStudioOpen(true);
  assert(useActionBus.getState().drawerOpen === true, 'drawerOpen toggled');
  assert(useActionBus.getState().studioOpen === true, 'studioOpen toggled');

  // 11. Workspace observer
  useActionBus.getState().setWorkspaceObserver(null);
  assert(
    JSON.stringify(useActionBus.getState().getWorkspaceContext()) === JSON.stringify({ panes: [] }),
    'getWorkspaceContext returns empty panes when unset',
  );
  useActionBus.getState().setWorkspaceObserver(() => ({
    activeWorkspaceId: 'ws-1',
    activeWorkspaceName: 'Main',
    activeView: 'grid',
    focusedTerminal: 'tty-1',
    panes: [
      {
        paneId: 'p-1',
        tty: 'tty-1',
        label: 'Claude',
        cli: 'claude',
        category: 'agent',
        busy: false,
        cwd: '/repo',
        lastLines: ['>'],
      },
    ],
  }));
  const ctx = useActionBus.getState().getWorkspaceContext();
  assert(ctx.activeWorkspaceId === 'ws-1' && ctx.panes.length === 1 && ctx.panes[0].cli === 'claude', 'getWorkspaceContext returns observed snapshot');
  useActionBus.getState().setWorkspaceObserver(null);

  // 12. pane.observe (Tier 2, SAFE)
  const observeInvalid = await useActionBus.getState().dispatchAction({
    action: 'pane.observe',
    params: { lines: 0 },
    source: 'chat',
    skydiveSettings: { operatingMode: 'background', dryRun: false },
  });
  assert(observeInvalid.status === 'failed', 'pane.observe rejects lines < 1');

  const observeEntry = await useActionBus.getState().dispatchAction({
    action: 'pane.observe',
    params: { label: 'Claude', lines: 25 },
    source: 'chat',
    skydiveSettings: { operatingMode: 'background', dryRun: false },
  });
  assert(observeEntry.tier === 2 && observeEntry.risk === 'SAFE' && observeEntry.status === 'done', 'pane.observe is Tier 2 SAFE and executes');
  assert(observedCalls.length === 1 && observedCalls[0].lines === 25, 'pane.observe handler called with lines');

  // 13. pane.editInput (Tier 2; navigation ops SAFE, edit ops MUTATE, dangerous replace gated)
  for (const op of ['arrow_up', 'arrow_down', 'tab', 'escape'] as const) {
    const entry = await useActionBus.getState().dispatchAction({
      action: 'pane.editInput',
      params: { label: 'Claude', operation: op, count: 2 },
      source: 'chat',
      skydiveSettings: { operatingMode: 'background', dryRun: false },
    });
    assert(entry.tier === 2 && entry.risk === 'SAFE' && entry.status === 'done', `pane.editInput ${op} is Tier 2 SAFE`);
  }
  for (const op of ['clear', 'backspace', 'delete_word', 'replace', 'interrupt', 'enter'] as const) {
    const entry = await useActionBus.getState().dispatchAction({
      action: 'pane.editInput',
      params: { label: 'Claude', operation: op, count: 1, text: op === 'replace' ? 'hello' : undefined, submit: false },
      source: 'chat',
      skydiveSettings: { operatingMode: 'background', dryRun: false },
    });
    assert(entry.tier === 2 && entry.risk === 'MUTATE' && entry.status === 'done', `pane.editInput ${op} is Tier 2 MUTATE`);
  }
  const replaceBlocked = await useActionBus.getState().dispatchAction({
    action: 'pane.editInput',
    params: { label: 'Claude', operation: 'replace', text: 'rm -rf /tmp/x', submit: true },
    source: 'chat',
    skydiveSettings: { operatingMode: 'drive', dryRun: false },
  });
  assert(replaceBlocked.risk === 'BLOCKED' && replaceBlocked.status === 'rejected', 'pane.editInput replace still enforces BLOCKED guard');
  const replaceDangerous = await useActionBus.getState().dispatchAction({
    action: 'pane.editInput',
    params: { label: 'Claude', operation: 'replace', text: 'git reset --hard HEAD~1', submit: true },
    source: 'chat',
    skydiveSettings: { operatingMode: 'background', dryRun: false },
  });
  assert(replaceDangerous.risk === 'DANGEROUS' && replaceDangerous.status === 'awaiting_approval', 'pane.editInput replace still enforces DANGEROUS guard');
  assert(editInputCalls.length === 10, `Expected 10 executed editInput calls, got ${editInputCalls.length}`);

  // 14. screen.capture (Tier 2, SAFE)
  const captureEntry = await useActionBus.getState().dispatchAction({
    action: 'screen.capture',
    params: {},
    source: 'chat',
    skydiveSettings: { operatingMode: 'background', dryRun: false },
  });
  assert(
    captureEntry.tier === 2 &&
      captureEntry.risk === 'SAFE' &&
      captureEntry.status === 'done' &&
      captureEntry.summary === 'Capture active screen',
    'screen.capture is Tier 2 SAFE with expected summary',
  );
  assert(screenCaptureCount === 1, 'screen.capture handler invoked once');

  // 15. ALL_ACTION_TYPES is exported and matches ACTION_PARAM_SCHEMAS (53 actions)
  assert(ALL_ACTION_TYPES.length === 53, `Expected 53 total actions, got ${ALL_ACTION_TYPES.length}`);
  assert(
    JSON.stringify(ALL_ACTION_TYPES) === JSON.stringify(Object.keys(ACTION_PARAM_SCHEMAS)),
    'ALL_ACTION_TYPES matches Object.keys(ACTION_PARAM_SCHEMAS)',
  );

  // 16. New action schemas validate properly and enforce tiers/risks
  const executedNewActions: string[] = [];
  const registerOk = (names: TtoActionType[]) => {
    const handlers: Record<string, () => unknown> = {};
    for (const name of names) {
      handlers[name] = () => {
        executedNewActions.push(name);
        return { ok: true, action: name };
      };
    }
    useActionBus.getState().registerHandlers(handlers);
  };

  registerOk([
    'ui.toggleSidebar',
    'ui.toggleRightRail',
    'ui.setRightRailTab',
    'ui.setNotchMode',
    'ui.setLayoutPreset',
    'ui.openCommandPalette',
    'ui.closeModal',
    'workspace.rename',
    'workspace.setTemplate',
    'workspace.close',
    'pane.rename',
    'pane.clear',
    'pane.restart',
    'pane.reorder',
    'desk.list',
    'desk.diff',
    'desk.merge',
    'desk.remove',
    'ide.saveFile',
    'ide.closeFile',
    'ide.searchFiles',
    'ide.createFile',
    'ide.renameFile',
    'ide.deleteFile',
    'ide.dropFileToTerminal',
    'blocker.next',
    'blocker.respond',
    'notifications.list',
    'notifications.dismiss',
    'notifications.mute',
    'theme.set',
    'settings.openTab',
    'settings.setSkydive',
    'city.selectBuilding',
    'collab.toggleLan',
  ]);

  const liveSettings = { operatingMode: 'background' as const, dryRun: false };

  // Navigation & Chrome (Tier 1, SAFE)
  const uiChecks: Array<[TtoActionType, Record<string, unknown>]> = [
    ['ui.toggleSidebar', { open: true }],
    ['ui.toggleRightRail', {}],
    ['ui.setRightRailTab', { tab: 'inspector' }],
    ['ui.setNotchMode', { mode: 'peek' }],
    ['ui.setLayoutPreset', { preset: '2up' }],
    ['ui.openCommandPalette', { extra: true }], // passthrough
    ['ui.closeModal', { extra: true }], // passthrough
  ];
  for (const [action, params] of uiChecks) {
    const entry = await useActionBus.getState().dispatchAction({
      action,
      params,
      source: 'chat',
      skydiveSettings: liveSettings,
    });
    assert(entry.tier === 1 && entry.risk === 'SAFE' && entry.status === 'done', `${action} should be Tier 1 SAFE and done`);
  }

  // Invalid enum validation
  const badTab = await useActionBus.getState().dispatchAction({
    action: 'ui.setRightRailTab',
    params: { tab: 'unknown' },
    source: 'chat',
    skydiveSettings: liveSettings,
  });
  assert(badTab.status === 'failed', 'ui.setRightRailTab rejects invalid tab');

  const badPreset = await useActionBus.getState().dispatchAction({
    action: 'ui.setLayoutPreset',
    params: { preset: '9up' },
    source: 'chat',
    skydiveSettings: liveSettings,
  });
  assert(badPreset.status === 'failed', 'ui.setLayoutPreset rejects invalid preset');

  // Tier 1 SAFE triage/notifications/theme/settings/city
  for (const [action, params] of [
    ['blocker.next', { extra: 1 }],
    ['notifications.list', { extra: 1 }],
    ['notifications.dismiss', { all: true }],
    ['notifications.mute', { muted: true }],
    ['theme.set', { theme: 'midnight' }],
    ['settings.openTab', { tab: 'skydive' }],
    ['city.selectBuilding', { projectName: 'tto' }],
  ] as Array<[TtoActionType, Record<string, unknown>]>) {
    const entry = await useActionBus.getState().dispatchAction({
      action,
      params,
      source: 'chat',
      skydiveSettings: liveSettings,
    });
    assert(entry.tier === 1 && entry.risk === 'SAFE' && entry.status === 'done', `${action} should be Tier 1 SAFE and done`);
  }

  // Tier 1 MUTATE
  for (const [action, params] of [
    ['workspace.rename', { newName: 'Core' }],
    ['workspace.setTemplate', { template: 2 }],
    ['blocker.respond', { response: 'yes', submit: true }],
    ['settings.setSkydive', { enabled: true, operatingMode: 'background', dryRun: false }],
    ['collab.toggleLan', { enabled: true }],
  ] as Array<[TtoActionType, Record<string, unknown>]>) {
    const entry = await useActionBus.getState().dispatchAction({
      action,
      params,
      source: 'chat',
      skydiveSettings: liveSettings,
    });
    assert(entry.tier === 1 && entry.risk === 'MUTATE' && entry.status === 'done', `${action} should be Tier 1 MUTATE and done`);
  }

  // Tier 2 SAFE
  for (const [action, params] of [
    ['desk.list', { extra: true }],
    ['desk.diff', { branch: 'feat/x' }],
    ['ide.closeFile', { path: 'src/a.ts' }],
    ['ide.searchFiles', { query: 'actionBus' }],
  ] as Array<[TtoActionType, Record<string, unknown>]>) {
    const entry = await useActionBus.getState().dispatchAction({
      action,
      params,
      source: 'chat',
      skydiveSettings: liveSettings,
    });
    assert(entry.tier === 2 && entry.risk === 'SAFE' && entry.status === 'done', `${action} should be Tier 2 SAFE and done`);
  }

  // Tier 2 MUTATE
  for (const [action, params] of [
    ['pane.rename', { newName: 'Builder' }],
    ['pane.clear', { label: 'Builder' }],
    ['pane.restart', { label: 'Builder' }],
    ['pane.reorder', { fromIndex: 0, toIndex: 1 }],
    ['ide.saveFile', { path: 'src/a.ts' }],
    ['ide.createFile', { path: 'src/new.ts', content: 'export const x = 1;' }],
    ['ide.renameFile', { oldPath: 'src/new.ts', newPath: 'src/renamed.ts' }],
    ['ide.dropFileToTerminal', { path: 'src/renamed.ts', label: 'Builder' }],
  ] as Array<[TtoActionType, Record<string, unknown>]>) {
    const entry = await useActionBus.getState().dispatchAction({
      action,
      params,
      source: 'chat',
      skydiveSettings: liveSettings,
    });
    assert(entry.tier === 2 && entry.risk === 'MUTATE' && entry.status === 'done', `${action} should be Tier 2 MUTATE and done`);
  }

  // Invalid pane.reorder & ide.searchFiles
  const badReorder = await useActionBus.getState().dispatchAction({
    action: 'pane.reorder',
    params: { fromIndex: -1, toIndex: 0 },
    source: 'chat',
    skydiveSettings: liveSettings,
  });
  assert(badReorder.status === 'failed', 'pane.reorder rejects negative index');

  const badSearch = await useActionBus.getState().dispatchAction({
    action: 'ide.searchFiles',
    params: { query: '' },
    source: 'chat',
    skydiveSettings: liveSettings,
  });
  assert(badSearch.status === 'failed', 'ide.searchFiles rejects empty query');

  // 17. DANGEROUS gating on workspace.close, desk.merge, desk.remove, ide.deleteFile
  const dangerousCases: Array<[TtoActionType, Record<string, unknown>, 1 | 2]> = [
    ['workspace.close', { workspaceName: 'Scratch' }, 1],
    ['desk.merge', { branch: 'feat/operator' }, 2],
    ['desk.remove', { branch: 'feat/old' }, 2],
    ['ide.deleteFile', { path: 'src/tmp.ts' }, 2],
  ];
  for (const [action, params, expectedTier] of dangerousCases) {
    const countBefore = executedNewActions.length;
    const entry = await useActionBus.getState().dispatchAction({
      action,
      params,
      source: 'wake-word',
      skydiveSettings: liveSettings,
    });
    assert(entry.tier === expectedTier, `${action} expected tier ${expectedTier}, got ${entry.tier}`);
    assert(entry.risk === 'DANGEROUS', `${action} expected DANGEROUS risk, got ${entry.risk}`);
    assert(
      typeof entry.riskReason === 'string' && entry.riskReason.length > 0,
      `${action} must include a riskReason`,
    );
    assert(entry.status === 'awaiting_approval', `${action} must wait for approval`);
    assert(executedNewActions.length === countBefore, `${action} must not run before approval`);

    // Explicit approval executes the handler
    const approvedEntry = await useActionBus.getState().approveEntry(entry.id);
    assert(approvedEntry?.status === 'done', `${action} executes after explicit approval`);
    assert(executedNewActions.length === countBefore + 1, `${action} handler ran once after approval`);
  }

  console.log('actionBus.test.ts ok');
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
