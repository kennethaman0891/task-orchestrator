import { test, expect, type Page, type Locator } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FRONTEND_DIR = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(FRONTEND_DIR, '..');

const MOD_KEY = process.platform === 'darwin' ? 'Meta' : 'Control';

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        const { port } = addr;
        server.close(() => resolve(port));
      } else {
        server.close(() => reject(new Error('Failed to allocate free port')));
      }
    });
  });
}

async function waitForHttp(url: string, timeoutMs = 15_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server not ready yet
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

async function stopProcess(proc: ChildProcess | null): Promise<void> {
  if (!proc || proc.killed || proc.exitCode !== null) return;
  proc.kill('SIGTERM');
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      if (proc.exitCode === null) proc.kill('SIGKILL');
      resolve();
    }, 3_000);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function attachErrorCollector(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message || String(err));
  });

  return {
    assertZeroErrors() {
      expect(pageErrors, `Unexpected pageerrors: ${pageErrors.join('\n')}`).toEqual([]);
      expect(consoleErrors, `Unexpected console.error: ${consoleErrors.join('\n')}`).toEqual([]);
    },
  };
}

async function getBox(locator: Locator) {
  const box = await locator.boundingBox();
  expect(box, 'Expected element to have a bounding box').not.toBeNull();
  return box!;
}

async function dragElementTo(page: Page, locator: Locator, targetX: number, targetY: number) {
  const box = await getBox(locator);
  const startX = box.x + Math.min(20, box.width / 2);
  const startY = box.y + Math.min(18, box.height / 2);

  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + (targetX - startX) * 0.5, startY + (targetY - startY) * 0.5, {
    steps: 6,
  });
  await page.mouse.move(targetX, targetY, { steps: 8 });
  await page.mouse.up();
}

async function pressShortcut(
  page: Page,
  key: string,
  opts?: { shift?: boolean; alt?: boolean; code?: string },
) {
  const combo = [MOD_KEY];
  if (opts?.shift) combo.push('Shift');
  if (opts?.alt) combo.push('Alt');
  combo.push(key);
  await page.keyboard.press(combo.join('+'));
}

/* ==========================================================================
   SUITE 1: Phase 1 Standalone HTML Prototype (grid_redesign_recommendations.html)
   ========================================================================== */
test.describe('Phase 1: Standalone HTML Prototype (grid_redesign_recommendations.html)', () => {
  let serverProc: ChildProcess | null = null;
  let baseUrl = process.env.PROTOTYPE_URL || '';

  test.beforeAll(async () => {
    if (baseUrl) return;
    const port = await getFreePort();
    serverProc = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], {
      cwd: REPO_ROOT,
      stdio: 'ignore',
    });
    baseUrl = `http://127.0.0.1:${port}/grid_redesign_recommendations.html`;
    await waitForHttp(baseUrl);
  });

  test.afterAll(async () => {
    await stopProcess(serverProc);
    serverProc = null;
  });

  test('left activity bar (48px & 240px) never collides with pill bar, stage, or floating GridNotch', async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });

    const activityBar = page.locator('#activityBar');
    const pillBar = page.locator('#pillBar');
    const stageWrapper = page.locator('#stageWrapper');
    const notch = page.locator('#gridNotch');

    const bar48 = await getBox(activityBar);
    expect(Math.round(bar48.width)).toBe(48);

    const pillsBox = await getBox(pillBar);
    const stageBox = await getBox(stageWrapper);
    const notchBox = await getBox(notch);

    expect(pillsBox.x).toBeGreaterThanOrEqual(bar48.x + bar48.width - 1);
    expect(stageBox.x).toBeGreaterThanOrEqual(bar48.x + bar48.width - 1);
    expect(notchBox.x).toBeGreaterThanOrEqual(stageBox.x);
    expect(notchBox.x + notchBox.width).toBeLessThanOrEqual(stageBox.x + stageBox.width + 1);

    // Expand simulated Activity Bar to 240px and ensure zero collision
    await page.locator('#btnToggleActivityBar').click();
    const bar240 = await getBox(activityBar);
    expect(Math.round(bar240.width)).toBe(240);

    const stageAfter = await getBox(stageWrapper);
    const notchAfter = await getBox(notch);
    const pillsAfter = await getBox(pillBar);

    expect(pillsAfter.x).toBeGreaterThanOrEqual(bar240.x + bar240.width - 1);
    expect(stageAfter.x).toBeGreaterThanOrEqual(bar240.x + bar240.width - 1);
    expect(notchAfter.x).toBeGreaterThanOrEqual(stageAfter.x);
    expect(notchAfter.x + notchAfter.width).toBeLessThanOrEqual(
      stageAfter.x + stageAfter.width + 1,
    );

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    errors.assertZeroErrors();
  });

  test('Floating GridNotch drags/snaps across island, rail (with popover menu), and orb (click-to-restore)', async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });

    const notch = page.locator('#gridNotch');
    const stageWrapper = page.locator('#stageWrapper');
    const popover = page.locator('#notchPopover');

    await expect(notch).toHaveClass(/mode-island/);

    // 1. Drag to left edge of Stage -> snaps to rail mode and respects >= 48+8px left boundary
    const stageBox = await getBox(stageWrapper);
    await dragElementTo(page, notch, stageBox.x + 12, stageBox.y + stageBox.height / 2);
    await expect(notch).toHaveClass(/mode-rail/);

    const railBox = await getBox(notch);
    expect(railBox.x).toBeGreaterThanOrEqual(48 + 8);
    expect(railBox.x).toBeGreaterThanOrEqual(stageBox.x + 7);

    // Open rail popover menu and verify it stays inside stage bounds and switches preset
    await page.locator('#btnNotchPresetMenu').click();
    await expect(popover).toHaveClass(/open/);
    const popBox = await getBox(popover);
    expect(popBox.x).toBeGreaterThanOrEqual(stageBox.x);
    expect(popBox.x + popBox.width).toBeLessThanOrEqual(stageBox.x + stageBox.width);

    await popover.locator('[data-preset="quad"]').click();
    await expect(page.locator('#stageGrid')).toHaveAttribute('data-preset', 'quad');
    await expect(page.locator('#stageGrid .term-pane')).toHaveCount(4);

    // 2. Drag to bottom-right corner of Stage -> snaps to orb mode
    const stageUpdated = await getBox(stageWrapper);
    await dragElementTo(
      page,
      notch,
      stageUpdated.x + stageUpdated.width - 10,
      stageUpdated.y + stageUpdated.height - 10,
    );
    await expect(notch).toHaveClass(/mode-orb/);
    await expect(notch.locator('.orb-count')).toHaveText('2');

    // 3. Click orb to restore back to expanded mode (rail)
    await notch.click();
    await expect(notch).not.toHaveClass(/mode-orb/);

    // 4. Drag to top center of Stage -> snaps to island mode
    const stageTop = await getBox(stageWrapper);
    await dragElementTo(page, notch, stageTop.x + stageTop.width / 2, stageTop.y + 10);
    await expect(notch).toHaveClass(/mode-island/);

    errors.assertZeroErrors();
  });

  test('presets, non-destructive zoom, blocker jump, + Spawn, right rail collapse, inspector, actions, and ⌘K palette', async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });

    const stageGrid = page.locator('#stageGrid');
    const notch = page.locator('#gridNotch');
    const rightRail = page.locator('#rightRail');

    // Preset switches (1-Up, 2-Up, 1+2, 2×2)
    await notch.locator('[data-preset="zen"]').click();
    await expect(stageGrid).toHaveAttribute('data-preset', 'zen');
    await expect(stageGrid.locator('.term-pane')).toHaveCount(1);

    await notch.locator('[data-preset="diff"]').click();
    await expect(stageGrid).toHaveAttribute('data-preset', 'diff');
    await expect(stageGrid.locator('.term-pane')).toHaveCount(2);

    await notch.locator('[data-preset="quad"]').click();
    await expect(stageGrid).toHaveAttribute('data-preset', 'quad');
    await expect(stageGrid.locator('.term-pane')).toHaveCount(4);

    await notch.locator('[data-preset="main-stack"]').click();
    await expect(stageGrid).toHaveAttribute('data-preset', 'main-stack');
    await expect(stageGrid.locator('.term-pane')).toHaveCount(3);

    // Non-destructive Zoom
    await notch.locator('[data-notch-act="zoom"]').click();
    await expect(stageGrid).toHaveAttribute('data-preset', 'zen');
    await expect(stageGrid.locator('.term-pane')).toHaveCount(1);
    await expect(page.locator('#pillBar .session-pill')).toHaveCount(8);

    await notch.locator('[data-notch-act="zoom"]').click();
    await expect(stageGrid).toHaveAttribute('data-preset', 'main-stack');
    await expect(stageGrid.locator('.term-pane')).toHaveCount(3);

    // ⚡ Blocker cycles focused blocker (#5 ASKING -> #7 ERROR -> #5 ASKING)
    await expect(page.locator('.term-pane.focused')).toHaveAttribute('data-select', '5');
    await notch.locator('[data-notch-act="blocker"]').click();
    await expect(page.locator('.term-pane.focused')).toHaveAttribute('data-select', '7');

    // + Spawn creates agent #9 and promotes onto Stage
    await notch.locator('[data-notch-act="spawn"]').click();
    await expect(page.locator('#pillBar .session-pill')).toHaveCount(9);
    await expect(page.locator('.term-pane.focused')).toHaveAttribute('data-select', '9');

    // Right Rail collapse (300px <-> 0px)
    const railOpenBox = await getBox(rightRail);
    expect(Math.round(railOpenBox.width)).toBe(300);

    await notch.locator('[data-notch-act="rail"]').click();
    await expect(rightRail).toHaveClass(/is-collapsed/);
    const railClosedWidth = await rightRail.evaluate((el) => el.getBoundingClientRect().width);
    expect(railClosedWidth).toBe(0);

    await notch.locator('[data-notch-act="rail"]').click();
    await expect(rightRail).not.toHaveClass(/is-collapsed/);
    const railRestoredBox = await getBox(rightRail);
    expect(Math.round(railRestoredBox.width)).toBe(300);

    // [Agents | Inspector] tabs & [Inspect ↗]
    await rightRail.locator('[data-rail-tab="inspector"]').click();
    await expect(page.locator('#inspectorQuickInput')).toBeVisible();
    await rightRail.locator('[data-rail-tab="agents"]').click();

    await rightRail.locator('.rail-agent-card[data-select="5"] [data-inspect="5"]').click();
    await expect(page.locator('#inspectorQuickInput')).toBeVisible();
    await expect(page.locator('.term-pane.focused')).toHaveAttribute('data-select', '5');

    // Approve / Reject / Retry & Quick-Input append
    await rightRail.locator('[data-act="approve"][data-id="5"]').click();
    await expect(notch.locator('[data-notch-act="blocker"]')).toContainText('(1)');

    // Focus #7 ERROR and Retry
    await page.locator('#btnRailNextBlocker').click();
    await expect(page.locator('.term-pane.focused')).toHaveAttribute('data-select', '7');
    await rightRail.locator('[data-act="retry"][data-id="7"]').click();
    await expect(notch.locator('[data-notch-act="blocker"]')).toContainText('(0)');

    // Quick-input append
    await page.locator('#inspectorQuickInput').fill('run smoke verification');
    await page.locator('#inspectorQuickForm button[type="submit"]').click();
    await expect(page.locator('.term-pane[data-select="7"] .term-body')).toContainText(
      'run smoke verification',
    );

    // Spawn/Reset so we also verify Reject path cleanly
    await page.locator('#btnResetDemo').click();
    await page.locator('.term-pane[data-select="5"] [data-act="reject"]').click();
    await expect(notch.locator('[data-notch-act="blocker"]')).toContainText('(1)');

    // ⌘K Command Palette (opens above GridNotch, Esc closes, Enter runs command)
    await pressShortcut(page, 'k');
    const cmdBackdrop = page.locator('#cmdBackdrop');
    await expect(cmdBackdrop).toHaveClass(/open/);
    const zCheck = await page.evaluate(() => {
      const cmdZ = Number(getComputedStyle(document.getElementById('cmdBackdrop')!).zIndex || 0);
      const notchZ = Number(getComputedStyle(document.getElementById('gridNotch')!).zIndex || 0);
      return cmdZ > notchZ;
    });
    expect(zCheck).toBe(true);

    await page.keyboard.press('Escape');
    await expect(cmdBackdrop).not.toHaveClass(/open/);

    await pressShortcut(page, 'k');
    await expect(cmdBackdrop).toHaveClass(/open/);
    await page.locator('#cmdInput').fill('2×2 Quad');
    await page.keyboard.press('Enter');
    await expect(cmdBackdrop).not.toHaveClass(/open/);
    await expect(stageGrid).toHaveAttribute('data-preset', 'quad');

    errors.assertZeroErrors();
  });

  test('primary pane width >= 68ch at 1440x900 across all presets and narrow 1120x800 clamping with zero overflow', async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });

    const presets = ['zen', 'diff', 'main-stack', 'quad'] as const;
    for (const preset of presets) {
      await page.locator(`#gridNotch [data-preset="${preset}"]`).click();
      const metrics = await page.evaluate(() => {
        const body = document.querySelector('.term-pane .term-body') as HTMLElement | null;
        if (!body) throw new Error('Missing .term-body');
        const cs = getComputedStyle(body);
        const probe = document.createElement('span');
        probe.textContent = '0'.repeat(68);
        probe.style.fontFamily = cs.fontFamily;
        probe.style.fontSize = cs.fontSize;
        probe.style.visibility = 'hidden';
        probe.style.position = 'absolute';
        document.body.appendChild(probe);
        const min68ChPx = probe.getBoundingClientRect().width;
        probe.remove();

        const padding = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
        const contentWidth = body.getBoundingClientRect().width - padding;
        const overflow =
          document.documentElement.scrollWidth - document.documentElement.clientWidth;
        return { contentWidth, min68ChPx, overflow };
      });
      expect(
        metrics.contentWidth,
        `Preset ${preset}: expected primary pane content width >= 68ch`,
      ).toBeGreaterThanOrEqual(metrics.min68ChPx);
      expect(metrics.overflow).toBeLessThanOrEqual(0);
    }

    // Narrow viewport 1120x800 + expanded Activity Bar clamping
    await page.setViewportSize({ width: 1120, height: 800 });
    await page.locator('#btnToggleActivityBar').click();
    await page.waitForTimeout(100);

    const narrowCheck = await page.evaluate(() => {
      const stage = document.getElementById('stageWrapper')!.getBoundingClientRect();
      const notch = document.getElementById('gridNotch')!.getBoundingClientRect();
      const rail = document.getElementById('rightRail')!.getBoundingClientRect();
      const overflow =
        document.documentElement.scrollWidth - document.documentElement.clientWidth;
      return {
        stage,
        notch,
        rail,
        overflow,
      };
    });

    expect(narrowCheck.notch.left).toBeGreaterThanOrEqual(narrowCheck.stage.left - 1);
    expect(narrowCheck.notch.right).toBeLessThanOrEqual(narrowCheck.stage.right + 1);
    expect(narrowCheck.notch.right).toBeLessThanOrEqual(narrowCheck.rail.left + 1);
    expect(narrowCheck.overflow).toBeLessThanOrEqual(0);

    errors.assertZeroErrors();
  });
});

/* ==========================================================================
   SUITE 2: Phase 2-4 Full Workbench React App (?workbenchPreview=1)
   ========================================================================== */
test.describe('Phase 2-4: Full Workbench React App (?workbenchPreview=1)', () => {
  let previewProc: ChildProcess | null = null;
  let appBaseUrl = process.env.WORKBENCH_APP_URL || '';

  test.beforeAll(async () => {
    if (appBaseUrl) return;
    const port = await getFreePort();
    previewProc = spawn(
      'npx',
      ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
      {
        cwd: FRONTEND_DIR,
        stdio: 'ignore',
      },
    );
    appBaseUrl = `http://127.0.0.1:${port}`;
    await waitForHttp(appBaseUrl);
  });

  test.afterAll(async () => {
    await stopProcess(previewProc);
    previewProc = null;
  });

  function previewUrl() {
    return `${appBaseUrl}/?workbenchPreview=1`;
  }

  test('fresh storage & legacy tto-grid-notch migration preserve tto-workspaces and bypass IntroVideo/LoginGate', async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    // 1. Fresh storage lands directly on Grid view with multi-tier agents
    await page.goto(previewUrl(), { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.workbench-shell')).toBeVisible();
    await expect(page.locator('.stage-grid')).toHaveAttribute('data-preset', '1plus2');
    await expect(page.locator('.right-rail')).not.toHaveClass(/is-collapsed/);
    await expect(page.locator('.session-pill-bar .session-pill').first()).toBeVisible();

    // Verify all 4 tiers are represented across pills/cards
    await expect(page.locator('.session-pill.state-ASKING').first()).toBeVisible();
    await expect(page.locator('.session-pill.state-ERROR').first()).toBeVisible();
    await expect(page.locator('.session-pill.state-RUNNING').first()).toBeVisible();
    await expect(page.locator('.session-pill.state-IDLE').first()).toBeVisible();

    // 2. Legacy tto-grid-notch JSON migration & tto-workspaces preservation
    const customWorkspaces = JSON.stringify([
      { id: 'user-ws-keep', name: 'My Real Workspace', panes: [{ id: 'p1', tty: 'tty-keep' }] },
    ]);
    await page.addInitScript(
      ({ wsJson }) => {
        localStorage.setItem(
          'tto-grid-notch',
          JSON.stringify({ mode: 'island', dock: 'top', x: 300, y: 12 }),
        );
        localStorage.setItem('tto-workspaces', wsJson);
      },
      { wsJson: customWorkspaces },
    );

    await page.goto(previewUrl(), { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.workbench-shell')).toBeVisible();
    await expect(page.locator('.stage-grid')).toHaveAttribute('data-preset', '1plus2');
    await expect(page.locator('.right-rail')).not.toHaveClass(/is-collapsed/);
    await expect(page.getByRole('tab', { name: /Agents/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );

    const stored = await page.evaluate(() => ({
      notch: JSON.parse(localStorage.getItem('tto-grid-notch') || '{}'),
      workspaces: localStorage.getItem('tto-workspaces'),
    }));

    expect(stored.notch.mode).toBe('island');
    expect(stored.notch.layoutPreset).toBe('1plus2');
    expect(stored.notch.rightRailOpen).toBe(true);
    expect(stored.notch.rightRailTab).toBe('agents');
    expect(stored.workspaces).toBe(customWorkspaces);

    errors.assertZeroErrors();
  });

  test('GridNotch 1+4+6 controls, drag/snap clamping inside .stage-wrapper, island/rail/orb modes, and narrow 1120x800 + expanded Sidebar clamping', async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(previewUrl(), { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.workbench-shell')).toBeVisible();

    const notch = page.locator('[data-notch-mode]');
    const stageWrapper = page.locator('.stage-wrapper');
    const sidebar = page.locator('aside').first();
    const rightRail = page.locator('.right-rail');
    const pillBar = page.locator('.session-pill-bar');

    await expect(notch).toHaveAttribute('data-notch-mode', 'island');

    // Initial Sidebar is expanded (300px) and GridNotch sits inside .stage-wrapper without overlapping Pill Bar
    const initialRects = await Promise.all([
      getBox(notch),
      getBox(stageWrapper),
      getBox(sidebar),
      getBox(rightRail),
      getBox(pillBar),
    ]);
    const [n0, s0, sb0, rr0, pb0] = initialRects;
    expect(Math.round(sb0.width)).toBeGreaterThanOrEqual(240);
    expect(n0.x).toBeGreaterThanOrEqual(s0.x);
    expect(n0.x).toBeGreaterThanOrEqual(sb0.x + sb0.width - 1);
    expect(n0.x + n0.width).toBeLessThanOrEqual(s0.x + s0.width + 1);
    expect(n0.x + n0.width).toBeLessThanOrEqual(rr0.x + 1);
    expect(n0.y).toBeGreaterThanOrEqual(pb0.y + pb0.height - 1);

    // Collapse Sidebar (300px -> 48px) and verify GridNotch remains clamped inside .stage-wrapper
    await page.getByRole('button', { name: 'Collapse sidebar' }).click();
    await page.waitForTimeout(300);
    const sbCollapsed = await getBox(sidebar);
    const sCollapsed = await getBox(stageWrapper);
    const nCollapsed = await getBox(notch);
    expect(Math.round(sbCollapsed.width)).toBe(48);
    expect(nCollapsed.x).toBeGreaterThanOrEqual(sCollapsed.x - 1);
    expect(nCollapsed.x).toBeGreaterThanOrEqual(sbCollapsed.x + sbCollapsed.width - 1);
    expect(nCollapsed.x + nCollapsed.width).toBeLessThanOrEqual(
      sCollapsed.x + sCollapsed.width + 1,
    );

    // Drag to left edge of .stage-wrapper -> snaps to rail mode
    await dragElementTo(page, notch, sCollapsed.x + 10, sCollapsed.y + sCollapsed.height / 2);
    await expect(notch).toHaveAttribute('data-notch-mode', 'rail');
    const railNotchBox = await getBox(notch);
    expect(railNotchBox.x).toBeGreaterThanOrEqual(sCollapsed.x);
    expect(railNotchBox.x).toBeGreaterThanOrEqual(sbCollapsed.x + sbCollapsed.width - 1);

    // Open rail preset popover menu and verify it stays inside stage bounds
    await notch.locator('button[title*="Click to switch preset"]').click();
    const menu = page.locator('[data-notch-menu]');
    await expect(menu).toBeVisible();
    const menuBox = await getBox(menu);
    expect(menuBox.x).toBeGreaterThanOrEqual(sCollapsed.x);
    expect(menuBox.x + menuBox.width).toBeLessThanOrEqual(sCollapsed.x + sCollapsed.width + 1);
    await menu.getByRole('button', { name: /2×2 Quad/i }).click();
    await expect(page.locator('.stage-grid')).toHaveAttribute('data-preset', '2x2');

    // Drag to bottom-right corner of .stage-wrapper -> snaps to orb mode
    const s1 = await getBox(stageWrapper);
    await dragElementTo(page, notch, s1.x + s1.width - 10, s1.y + s1.height - 10);
    await expect(notch).toHaveAttribute('data-notch-mode', 'orb');

    // Click orb to restore
    await notch.click();
    await expect(notch).not.toHaveAttribute('data-notch-mode', 'orb');

    // Drag to top-center -> island
    await dragElementTo(page, notch, s1.x + s1.width / 2, s1.y + 10);
    await expect(notch).toHaveAttribute('data-notch-mode', 'island');

    // Narrow 1120x800: verify clamping with collapsed (48px) and expanded (300px) Sidebar
    await page.setViewportSize({ width: 1120, height: 800 });
    await expect
      .poll(
        async () => {
          const s = await getBox(stageWrapper);
          const n = await getBox(notch);
          return n.x >= s.x - 1 && n.x + n.width <= s.x + s.width + 1;
        },
        { timeout: 2_000 },
      )
      .toBe(true);
    const sNarrow48 = await getBox(stageWrapper);
    const nNarrow48 = await getBox(notch);
    expect(nNarrow48.x).toBeGreaterThanOrEqual(sNarrow48.x - 1);
    expect(nNarrow48.x + nNarrow48.width).toBeLessThanOrEqual(sNarrow48.x + sNarrow48.width + 1);

    await page.getByRole('button', { name: 'Expand sidebar' }).click();
    await expect
      .poll(
        async () => {
          const sb = await getBox(sidebar);
          const s = await getBox(stageWrapper);
          const n = await getBox(notch);
          return (
            sb.width > 200 &&
            n.x >= s.x - 1 &&
            n.x >= sb.x + sb.width - 1 &&
            n.x + n.width <= s.x + s.width + 1
          );
        },
        { timeout: 2_000 },
      )
      .toBe(true);

    const sbExp = await getBox(sidebar);
    const sNarrow = await getBox(stageWrapper);
    const nNarrow = await getBox(notch);
    const rrNarrow = await getBox(rightRail);

    expect(sbExp.width).toBeGreaterThan(200);
    expect(nNarrow.x).toBeGreaterThanOrEqual(sNarrow.x - 1);
    expect(nNarrow.x).toBeGreaterThanOrEqual(sbExp.x + sbExp.width - 1);
    expect(nNarrow.x + nNarrow.width).toBeLessThanOrEqual(sNarrow.x + sNarrow.width + 1);
    expect(nNarrow.x + nNarrow.width).toBeLessThanOrEqual(rrNarrow.x + 1);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    errors.assertZeroErrors();
  });

  test('max 4 panes, clean fill, non-destructive zoom, priority sorting, inline Approve/Reject/Retry/Quick-Input, + Add, and Right Rail collapse', async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(previewUrl(), { waitUntil: 'domcontentloaded' });

    const stageGrid = page.locator('.stage-grid');
    const notch = page.locator('[data-notch-mode]');
    const rightRail = page.locator('.right-rail');

    // Presets & max 4 panes
    await notch.getByRole('button', { name: '1-Up' }).click();
    await expect(stageGrid).toHaveAttribute('data-preset', '1up');
    await expect(stageGrid).toHaveAttribute('data-count', '1');
    await expect(stageGrid.locator('.ws-pane')).toHaveCount(1);

    // Single pane fills 100% of stage width
    const stageBox = await getBox(page.locator('.stage-wrapper'));
    const singlePaneBox = await getBox(stageGrid.locator('.ws-pane').first());
    expect(singlePaneBox.width).toBeGreaterThan(stageBox.width - 40);

    await notch.getByRole('button', { name: '2-Up' }).click();
    await expect(stageGrid).toHaveAttribute('data-preset', '2up');
    await expect(stageGrid).toHaveAttribute('data-count', '2');
    await expect(stageGrid.locator('.ws-pane')).toHaveCount(2);

    await notch.getByRole('button', { name: '1+2' }).click();
    await expect(stageGrid).toHaveAttribute('data-preset', '1plus2');
    await expect(stageGrid).toHaveAttribute('data-count', '3');
    await expect(stageGrid.locator('.ws-pane')).toHaveCount(3);

    await notch.getByRole('button', { name: '2×2' }).click();
    await expect(stageGrid).toHaveAttribute('data-preset', '2x2');
    await expect(stageGrid).toHaveAttribute('data-count', '4');
    await expect(stageGrid.locator('.ws-pane')).toHaveCount(4);

    // Non-destructive Zoom
    const totalPillsBefore = await page.locator('.session-pill-bar .session-pill').count();
    await notch.getByRole('button', { name: /Zoom/i }).click();
    await expect(stageGrid).toHaveAttribute('data-preset', '1up');
    await expect(stageGrid.locator('.ws-pane')).toHaveCount(1);
    await expect(page.locator('.session-pill-bar .session-pill')).toHaveCount(totalPillsBefore);

    await notch.getByRole('button', { name: /Zoom/i }).click();
    await expect(stageGrid).toHaveAttribute('data-preset', '2x2');
    await expect(stageGrid.locator('.ws-pane')).toHaveCount(4);

    // Priority order in Pill Bar & Right Rail Agents tab: ASKING -> ERROR -> RUNNING -> IDLE
    const pillClasses = await page
      .locator('.session-pill-bar .session-pill')
      .evaluateAll((els) => els.map((e) => e.className));
    const tiersOrder = pillClasses.map((c) => {
      if (c.includes('state-ASKING')) return 0;
      if (c.includes('state-ERROR')) return 1;
      if (c.includes('state-RUNNING')) return 2;
      return 3;
    });
    for (let i = 1; i < tiersOrder.length; i++) {
      expect(tiersOrder[i]).toBeGreaterThanOrEqual(tiersOrder[i - 1]);
    }

    // Inline Approve on ASKING pane
    const askingApprove = stageGrid.locator('.ws-pane.state-ASKING .btn-asking-allow').first();
    await askingApprove.click();
    await expect(page.locator('.ws-pane.state-ASKING')).toHaveCount(0);

    // Inline Retry on ERROR pane
    const errorRetry = stageGrid.locator('.ws-pane.state-ERROR .btn-error-retry').first();
    await errorRetry.click();
    await expect(page.locator('.ws-pane.state-ERROR')).toHaveCount(0);

    // [Agents | Inspector] tab switch & Quick-Input in preview
    await rightRail.getByRole('tab', { name: 'Inspector' }).click();
    const quickInput = rightRail.getByLabel('Send prompt to focused agent');
    await expect(quickInput).toBeVisible();
    await quickInput.fill('verify quick prompt dispatch');
    await rightRail.getByRole('button', { name: /Send/i }).click();
    await expect(quickInput).toHaveValue('');

    // + Add works in preview
    await notch.getByRole('button', { name: /Add/i }).click();
    await expect(page.locator('.session-pill-bar .session-pill')).toHaveCount(
      totalPillsBefore + 1,
    );

    // Right Rail 300px <-> 0px collapse with zero horizontal overflow
    const railOpenBox = await getBox(rightRail);
    expect(Math.round(railOpenBox.width)).toBe(300);

    await notch.getByRole('button', { name: /Rail/i }).click();
    await expect(rightRail).toHaveClass(/is-collapsed/);
    const railClosedW = await rightRail.evaluate((el) => el.getBoundingClientRect().width);
    expect(railClosedW).toBe(0);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);

    await notch.getByRole('button', { name: /Rail/i }).click();
    await expect(rightRail).not.toHaveClass(/is-collapsed/);

    errors.assertZeroErrors();
  });

  test('global shortcuts (⌘1-9, ⌘⇧1-4, ⌘⇧Z, ⌘⇧B from Workspace, ⌘\\, ⌘I, ⌘. scoped to Grid) and ⌘K Command Palette', async ({
    page,
  }) => {
    const errors = attachErrorCollector(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(previewUrl(), { waitUntil: 'domcontentloaded' });
    await expect(page.locator('.workbench-shell')).toBeVisible();

    const stageGrid = page.locator('.stage-grid');
    const rightRail = page.locator('.right-rail');
    const notch = page.locator('[data-notch-mode]');

    await expect(stageGrid).toHaveAttribute('data-preset', '1plus2');
    await page.evaluate(
      () =>
        new Promise<void>((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
        ),
    );

    // ⌘⇧1–4 presets
    await pressShortcut(page, '1', { shift: true });
    await expect(stageGrid).toHaveAttribute('data-preset', '1up');

    await pressShortcut(page, '2', { shift: true });
    await expect(stageGrid).toHaveAttribute('data-preset', '2up');

    await pressShortcut(page, '4', { shift: true });
    await expect(stageGrid).toHaveAttribute('data-preset', '2x2');

    await pressShortcut(page, '3', { shift: true });
    await expect(stageGrid).toHaveAttribute('data-preset', '1plus2');

    // ⌘1–9 focuses priority-sorted #N agent (promote #5 off-stage onto stage)
    await pressShortcut(page, '5');
    const fifthPill = page.locator('.session-pill-bar .session-pill').nth(4);
    await expect(fifthPill).toHaveClass(/active/);
    await expect(fifthPill.locator('.session-pill-stage-tag')).toBeVisible();

    // ⌘⇧Z toggles Zoom, and non-hijack inside input
    await pressShortcut(page, 'z', { shift: true });
    await expect(stageGrid).toHaveClass(/has-expanded/);

    await rightRail.getByRole('tab', { name: 'Inspector' }).click();
    const quickInput = rightRail.getByLabel('Send prompt to focused agent');
    await quickInput.focus();
    await pressShortcut(page, 'z', { shift: true });
    // Still zoomed because input is focused!
    await expect(stageGrid).toHaveClass(/has-expanded/);

    // Blur input and unzoom via ⌘⇧Z
    await page.locator('.stage-wrapper').click();
    await pressShortcut(page, 'z', { shift: true });
    await expect(stageGrid).not.toHaveClass(/has-expanded/);

    // ⌘\ toggles Right Rail, ⌘I toggles tab, ⌘. cycles orb <-> island in Grid view
    await pressShortcut(page, '\\');
    await expect(rightRail).toHaveClass(/is-collapsed/);
    await pressShortcut(page, 'i');
    await expect(rightRail).not.toHaveClass(/is-collapsed/);
    await expect(rightRail.getByRole('tab', { name: /Agents/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await pressShortcut(page, '.');
    await expect(notch).toHaveAttribute('data-notch-mode', 'orb');
    await pressShortcut(page, '.');
    await expect(notch).not.toHaveAttribute('data-notch-mode', 'orb');

    // Switch to Workspace view: ⌘\, ⌘I, ⌘. are no-ops; ⌘⇧B switches back to Grid & jumps to blocker
    await page.getByRole('button', { name: 'Workspace', exact: true }).click();
    await expect(page.locator('.workbench-shell')).toHaveCount(0);

    await pressShortcut(page, '\\');
    await pressShortcut(page, 'i');
    await pressShortcut(page, '.');

    await pressShortcut(page, 'b', { shift: true });
    await expect(page.locator('.workbench-shell')).toBeVisible();
    // Verify rail state was NOT mutated while on Workspace view
    await expect(rightRail).not.toHaveClass(/is-collapsed/);
    await expect(rightRail.getByRole('tab', { name: /Agents/i })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(notch).not.toHaveAttribute('data-notch-mode', 'orb');

    // ⌘K Command Palette: z-index: 2000 above GridNotch, Esc closes palette first without unzooming
    await pressShortcut(page, 'z', { shift: true });
    await expect(stageGrid).toHaveClass(/has-expanded/);

    await pressShortcut(page, 'k');
    const dialog = page.getByRole('dialog', { name: 'Command Palette' });
    await expect(dialog).toBeVisible();

    const zAboveNotch = await page.evaluate(() => {
      const overlay = document.querySelector('.cmd-palette-overlay') as HTMLElement | null;
      const notchEl = document.querySelector('[data-notch-mode]') as HTMLElement | null;
      if (!overlay || !notchEl) return false;
      return (
        Number(getComputedStyle(overlay).zIndex || 0) >
        Number(getComputedStyle(notchEl).zIndex || 0)
      );
    });
    expect(zAboveNotch).toBe(true);

    // Esc closes palette FIRST and preserves Zoom!
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(stageGrid).toHaveClass(/has-expanded/);

    // Open ⌘K and execute action ("2-Up Diff")
    await pressShortcut(page, 'k');
    await expect(dialog).toBeVisible();
    await dialog.locator('.cmd-palette-input').fill('2-Up Diff');
    await page.keyboard.press('Enter');
    await expect(dialog).toHaveCount(0);
    await expect(stageGrid).toHaveAttribute('data-preset', '2up');

    errors.assertZeroErrors();
  });
});
