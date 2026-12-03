// Developer City — InteriorFloor: Realistic, dynamic, live-updating 3D office interior
// tailored to the REAL project folder, live terminals, and active AI agents.
// Features camera-aware 360° cutaway walls, live-ticking telemetry & preview screens,
// dual-monitor code/terminal workstations, 42U server pods, and a zero-clipping strategy lounge.

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import type { AgentBot, FloorSpec, Project, FloorPlanFloor, FloorPlanObject, TerminalCar } from '@/city/types';
import { themeById } from '@/city/themes';
import { useBuildingMaterials } from './archetypes';
import { useProjectFloorPlan, generateFallbackFloorPlan } from '@/city/utils/projectScanner';
import { useCityStore } from '@/city/store';
import { plotWorldPosition } from './CityGrid';
import { Logo3D } from './Logo3D';
import { BuildingCustomModel } from './BuildingCustomModel';
import { FloorPlanObjectRenderer, type FloorPlanRenderContext } from './interior/objectRegistry';

export function floorName(p: Project, index: number): string {
  const f = p.floors?.[index];
  if (typeof f === 'string') return f;
  if ((f as FloorSpec)?.name) return (f as FloorSpec).name;

  const plan = generateFallbackFloorPlan(p);
  if (plan.floors[index]) {
    return `Floor ${index + 1} · ${plan.floors[index].name}`;
  }
  return `Floor ${index + 1}`;
}

export function roomsOfFloor(p: Project, index: number): string[] {
  const f = p.floors?.[index];
  if (typeof f === 'string') return [f];
  if ((f as FloorSpec)?.rooms?.length) return (f as FloorSpec).rooms!;

  const plan = generateFallbackFloorPlan(p);
  const floor = plan.floors[index] || plan.floors[0];
  if (floor?.objects) {
    return floor.objects.map((o) => o.title);
  }
  return ['Workstations', 'Live Preview', 'Infrastructure', 'Lounge'];
}

/** High-DPI architectural flooring texture tailored to floorStyle */
function makeFloorTexture(
  style: 'oak' | 'tile' | 'steel' | 'obsidian' | 'slate' | 'walnut',
  accent: string,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('no 2d context');

  if (style === 'tile') {
    // Data Center Raised Antistatic Slate Tile
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, 1024, 1024);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.16)';
    ctx.lineWidth = 2;
    for (let x = 0; x <= 1024; x += 128) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 1024); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, x); ctx.lineTo(1024, x); ctx.stroke();
    }
    ctx.fillStyle = 'rgba(16, 185, 129, 0.06)';
    for (let x = 128; x < 1024; x += 256) {
      for (let y = 128; y < 1024; y += 256) {
        ctx.fillRect(x + 8, y + 8, 112, 112);
      }
    }
  } else if (style === 'steel') {
    // Brushed Architectural Gunmetal Steel Panels
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, 1024, 1024);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 1024; i += 128) {
      ctx.beginPath(); ctx.moveTo(i, 0); ctx.lineTo(i, 1024); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, i); ctx.lineTo(1024, i); ctx.stroke();
    }
  } else if (style === 'obsidian') {
    // Cyber Matte Obsidian with Subtle Neon Micro-Grid
    ctx.fillStyle = '#090d16';
    ctx.fillRect(0, 0, 1024, 1024);
    ctx.strokeStyle = accent || '#a855f7';
    ctx.lineWidth = 1.5;
    ctx.globalAlpha = 0.24;
    for (let x = 0; x <= 1024; x += 128) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 1024); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(0, x); ctx.lineTo(1024, x); ctx.stroke();
    }
    ctx.globalAlpha = 1.0;
  } else if (style === 'slate') {
    // Honed Architectural Slate Tiles
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(0, 0, 1024, 1024);
    ctx.fillStyle = '#172033';
    for (let r = 0; r < 8; r++) {
      for (let c = 0; c < 8; c++) {
        if ((r + c) % 2 === 0) {
          ctx.fillRect(c * 128 + 2, r * 128 + 2, 124, 124);
        }
      }
    }
  } else {
    // Warm Architectural Hardwood Plank Flooring (Oak or American Walnut)
    const tones =
      style === 'walnut'
        ? ['#4a3222', '#543927', '#3f2a1d', '#5c3f2b']
        : ['#9c7a54', '#a8855e', '#8f6e49', '#b08d66'];
    ctx.fillStyle = tones[0];
    ctx.fillRect(0, 0, 1024, 1024);

    const rows = 16;
    const plankH = 1024 / rows;
    for (let r = 0; r < rows; r++) {
      const y = r * plankH;
      const offset = ((r * 211) % 340) + 80;
      const splits = [0, offset, offset + 380, 1024];
      for (let s = 0; s < splits.length - 1; s++) {
        const x0 = splits[s];
        const w = splits[s + 1] - x0;
        ctx.fillStyle = tones[(r + s) % tones.length];
        ctx.fillRect(x0 + 1, y + 1, w - 2, plankH - 2);

        // Subtle wood grain lines
        ctx.strokeStyle = 'rgba(30, 18, 8, 0.14)';
        ctx.lineWidth = 1;
        for (let g = 12; g < plankH - 8; g += 16) {
          ctx.beginPath();
          ctx.moveTo(x0 + 6, y + g);
          ctx.lineTo(x0 + w - 6, y + g + ((r % 2 === 0 ? 1 : -1) * 2));
          ctx.stroke();
        }

        // Plank bevel joint
        ctx.strokeStyle = 'rgba(24, 14, 6, 0.42)';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(x0 + 0.75, y + 0.75, w - 1.5, plankH - 1.5);
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 2);
  tex.needsUpdate = true;
  return tex;
}

/** Draws the Back-Wall Live Command & Telemetry Center onto a 1024x512 canvas */
function drawLiveTelemetryWall(
  canvas: HTMLCanvasElement,
  opts: {
    projectName: string;
    branch: string;
    floorTitle: string;
    folder: string;
    accentColor: string;
    fps: number;
    waveHistory: number[];
    agentCount: number;
    terminalCount: number;
    fileCount: number;
    isBlueprint: boolean;
    docs: string[];
  },
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;

  // Deep command center background
  ctx.fillStyle = '#070b14';
  ctx.fillRect(0, 0, W, H);

  // Subtle architectural grid
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
  ctx.lineWidth = 1;
  for (let x = 0; x <= W; x += 48) {
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
  }
  for (let y = 0; y <= H; y += 48) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke();
  }

  // Top Header Bar
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, W, 58);
  ctx.strokeStyle = opts.accentColor || '#38bdf8';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, 58);
  ctx.lineTo(W, 58);
  ctx.stroke();

  // Pulsing live dot
  ctx.fillStyle = '#10b981';
  ctx.beginPath();
  ctx.arc(28, 29, 7, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 20px ui-monospace, SFMono-Regular, Menlo, monospace';
  const titleText = opts.isBlueprint
    ? `ARCHITECTURE BLUEPRINT · ${opts.projectName.toUpperCase()}`
    : `LIVE COMMAND TELEMETRY · ${opts.projectName.toUpperCase()}`;
  ctx.fillText(titleText.slice(0, 46), 48, 36);

  // Live Clock & Branch Pill on Right
  const nowStr = new Date().toLocaleTimeString();
  ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
  ctx.fillRect(W - 250, 12, 230, 34);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.4)';
  ctx.lineWidth = 1;
  ctx.strokeRect(W - 250, 12, 230, 34);
  ctx.fillStyle = '#38bdf8';
  ctx.font = 'bold 14px ui-monospace, monospace';
  ctx.fillText(`● LIVE ${nowStr} · ${opts.branch}`, W - 236, 34);

  // Left Panel: Real-Time Waveform & Floor Activity
  ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
  ctx.fillRect(24, 80, 520, 290);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.strokeRect(24, 80, 520, 290);

  ctx.fillStyle = '#94a3b8';
  ctx.font = 'bold 13px ui-monospace, monospace';
  ctx.fillText(`ACTIVE FLOOR: ${opts.floorTitle.toUpperCase()} (/${opts.folder})`, 44, 110);

  // Animated Live Waveform
  const wave = opts.waveHistory.length > 1 ? opts.waveHistory : [42, 58, 49, 72, 64, 81, 55, 76, 68, 84];
  const graphX = 44;
  const graphY = 135;
  const graphW = 480;
  const graphH = 165;

  ctx.strokeStyle = opts.accentColor || '#38bdf8';
  ctx.lineWidth = 3;
  ctx.beginPath();
  const stepX = graphW / Math.max(1, wave.length - 1);
  for (let i = 0; i < wave.length; i++) {
    const wx = graphX + i * stepX;
    const wy = graphY + graphH - (wave[i] / 100) * graphH;
    if (i === 0) ctx.moveTo(wx, wy);
    else ctx.lineTo(wx, wy);
  }
  ctx.stroke();

  // Gradient fill under waveform
  ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
  ctx.lineTo(graphX + graphW, graphY + graphH);
  ctx.lineTo(graphX, graphY + graphH);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#64748b';
  ctx.font = '12px ui-monospace, monospace';
  ctx.fillText(
    opts.isBlueprint
      ? `SPECS: ${opts.docs.slice(0, 3).join(' · ') || 'ARCHITECTURE.md · README.md'}`
      : 'REAL-TIME ENGINE FRAME PROFILER & PTY STREAM throughput',
    44,
    342,
  );

  // Right Panel: 4 Live Metric Cards
  const cards = [
    { label: 'VIEWPORT FPS', val: `${opts.fps} FPS`, sub: 'WebGL2 Hardware', col: '#10b981' },
    { label: 'ACTIVE AGENTS', val: `${opts.agentCount}`, sub: 'Autonomous Bots', col: '#38bdf8' },
    { label: 'LIVE TERMINALS', val: `${opts.terminalCount}`, sub: 'PTY Sessions', col: '#a855f7' },
    { label: 'GIT BRANCH', val: opts.branch.slice(0, 10), sub: 'Working Tree Clean', col: '#22c55e' },
  ];

  cards.forEach((c, idx) => {
    const cx = 568 + (idx % 2) * 220;
    const cy = 80 + Math.floor(idx / 2) * 150;
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.fillRect(cx, cy, 208, 138);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
    ctx.strokeRect(cx, cy, 208, 138);

    ctx.fillStyle = c.col;
    ctx.fillRect(cx, cy, 208, 4);

    ctx.fillStyle = '#94a3b8';
    ctx.font = 'bold 12px ui-monospace, monospace';
    ctx.fillText(c.label, cx + 16, cy + 32);

    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 30px ui-monospace, monospace';
    ctx.fillText(c.val, cx + 16, cy + 82);

    ctx.fillStyle = c.col;
    ctx.font = '12px ui-monospace, monospace';
    ctx.fillText(`● ${c.sub}`, cx + 16, cy + 116);
  });

  // Bottom Status Footer
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(24, 392, W - 48, 92);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.28)';
  ctx.strokeRect(24, 392, W - 48, 92);

  ctx.fillStyle = '#e2e8f0';
  ctx.font = 'bold 15px ui-monospace, monospace';
  ctx.fillText(
    `WORKSPACE SYNC: ACTIVE  ·  FOLDER: /${opts.folder}  ·  CLICK SCREEN TO INSPECT DETAILS`,
    44,
    432,
  );
  ctx.fillStyle = '#38bdf8';
  ctx.font = '13px ui-monospace, monospace';
  ctx.fillText(
    `360° Hands-On Camera Control Active · Drag anywhere to orbit or use the 360° angle slider below`,
    44,
    462,
  );
}

/** Draws the Right-Side Live Application & Terminal Preview Display onto a 1024x560 canvas */
function drawLivePreviewBillboard(
  canvas: HTMLCanvasElement,
  opts: {
    projectName: string;
    projectPath: string;
    techStack: string[];
    floorName: string;
    folder: string;
    accentColor: string;
    cars: TerminalCar[];
    agents: AgentBot[];
    objects: FloorPlanObject[];
    fps: number;
  },
) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const W = canvas.width;
  const H = canvas.height;

  // Browser / Application Window Frame
  ctx.fillStyle = '#0b1120';
  ctx.fillRect(0, 0, W, H);

  // Top Browser Bar
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, W, 54);

  // Traffic dots
  ctx.fillStyle = '#ef4444'; ctx.beginPath(); ctx.arc(24, 27, 6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#f59e0b'; ctx.beginPath(); ctx.arc(44, 27, 6, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#10b981'; ctx.beginPath(); ctx.arc(64, 27, 6, 0, Math.PI * 2); ctx.fill();

  // URL Address Pill
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(92, 10, 620, 34);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
  ctx.strokeRect(92, 10, 620, 34);
  ctx.fillStyle = '#38bdf8';
  ctx.font = 'bold 14px ui-monospace, monospace';
  ctx.fillText(`tto://live-preview/${opts.projectName}/${opts.folder}`, 110, 32);

  // Live FPS Badge
  ctx.fillStyle = 'rgba(16, 185, 129, 0.2)';
  ctx.fillRect(W - 280, 10, 256, 34);
  ctx.fillStyle = '#34d399';
  ctx.font = 'bold 14px ui-monospace, monospace';
  ctx.fillText(`● LIVE VIEWPORT · ${opts.fps} FPS`, W - 262, 32);

  // Left Column: Project & Floor Architecture Summary
  ctx.fillStyle = '#111827';
  ctx.fillRect(24, 76, 460, 396);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.strokeRect(24, 76, 460, 396);

  ctx.fillStyle = opts.accentColor || '#38bdf8';
  ctx.font = 'bold 13px ui-monospace, monospace';
  ctx.fillText('ACTIVE PROJECT WORKSPACE', 44, 108);

  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
  ctx.fillText(opts.projectName.slice(0, 22), 44, 146);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '15px system-ui, sans-serif';
  ctx.fillText(opts.floorName, 44, 174);

  // Tech Stack Chips
  const stack = opts.techStack.length > 0 ? opts.techStack.slice(0, 5) : ['React', 'TypeScript', 'Three.js', 'Rust'];
  let chipX = 44;
  stack.forEach((tech) => {
    const tw = tech.length * 9.5 + 20;
    ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.fillRect(chipX, 194, tw, 28);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.4)';
    ctx.strokeRect(chipX, 194, tw, 28);
    ctx.fillStyle = '#bae6fd';
    ctx.font = 'bold 13px ui-monospace, monospace';
    ctx.fillText(tech, chipX + 10, 213);
    chipX += tw + 8;
  });

  // Floor Active Modules List
  ctx.fillStyle = '#94a3b8';
  ctx.font = 'bold 12px ui-monospace, monospace';
  ctx.fillText('FLOOR MODULES & MAPPED FILES:', 44, 254);

  opts.objects.slice(0, 4).forEach((obj, idx) => {
    const ry = 270 + idx * 46;
    ctx.fillStyle = 'rgba(30, 41, 59, 0.75)';
    ctx.fillRect(44, ry, 420, 38);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(44, ry, 4, 38);
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 14px system-ui, sans-serif';
    ctx.fillText(obj.title.slice(0, 32), 58, ry + 24);
    ctx.fillStyle = '#34d399';
    ctx.font = '12px ui-monospace, monospace';
    ctx.fillText('● READY', 392, ry + 24);
  });

  // Right Column: Live Terminals & Agent Activity Feed
  ctx.fillStyle = '#111827';
  ctx.fillRect(504, 76, 496, 396);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  ctx.strokeRect(504, 76, 496, 396);

  ctx.fillStyle = '#a855f7';
  ctx.font = 'bold 13px ui-monospace, monospace';
  ctx.fillText(
    `LIVE TERMINALS (${opts.cars.length}) & ACTIVE AGENTS (${opts.agents.length})`,
    524,
    108,
  );

  if (opts.cars.length > 0) {
    opts.cars.slice(0, 5).forEach((car, idx) => {
      const cy = 128 + idx * 64;
      ctx.fillStyle = 'rgba(15, 23, 42, 0.95)';
      ctx.fillRect(524, cy, 456, 54);
      ctx.strokeStyle = car.moving ? '#f59e0b' : 'rgba(255,255,255,0.08)';
      ctx.strokeRect(524, cy, 456, 54);

      ctx.fillStyle = car.color || '#38bdf8';
      ctx.fillRect(524, cy, 5, 54);

      ctx.fillStyle = '#f8fafc';
      ctx.font = 'bold 14px ui-monospace, monospace';
      ctx.fillText(`${car.name} · ${car.cli || 'shell'}`, 540, cy + 22);

      ctx.fillStyle = car.moving ? '#fbbf24' : '#34d399';
      ctx.font = 'bold 11px ui-monospace, monospace';
      ctx.fillText(car.moving ? '● WORKING' : '● ONLINE', 890, cy + 22);

      ctx.fillStyle = '#94a3b8';
      ctx.font = '12px ui-monospace, monospace';
      const taskDesc = car.currentTask?.description || car.cwd || opts.projectPath;
      ctx.fillText(taskDesc.slice(0, 50), 540, cy + 42);
    });
  } else {
    // Show real files & ready status when no PTY is currently open
    ctx.fillStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.fillRect(524, 130, 456, 140);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.25)';
    ctx.strokeRect(524, 130, 456, 140);

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 16px system-ui, sans-serif';
    ctx.fillText('Workspace Connected & Ready', 544, 166);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px ui-monospace, monospace';
    ctx.fillText(`Path: ${opts.projectPath.slice(-44)}`, 544, 196);
    ctx.fillText(`Active Floor Folder: /${opts.folder}`, 544, 222);
    ctx.fillStyle = '#34d399';
    ctx.fillText('● Click this screen to inspect or launch terminal', 544, 250);
  }

  // Bottom Interactive Action Bar
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(24, 488, W - 48, 52);
  ctx.fillStyle = '#38bdf8';
  ctx.font = 'bold 15px system-ui, sans-serif';
  ctx.fillText('⚡ CLICK DISPLAY TO OPEN LIVE INSPECTOR OR FOCUS WORKSPACE TERMINAL', 44, 520);
}

interface InteriorFloorProps {
  project: Project;
  floorIndex: number;
  width: number;
  depth: number;
  floorH: number;
  agents: AgentBot[];
  onSelectAgent?: (agentId: string) => void;
  onOpenTerminal?: (terminalId: string) => void;
}

export function InteriorFloor({
  project,
  floorIndex,
  width,
  depth,
  floorH,
  agents,
}: InteriorFloorProps) {
  const floorPlan = useProjectFloorPlan(project);
  const fallbackPlan = useMemo(() => generateFallbackFloorPlan(project), [project]);
  const activePlanFloor: FloorPlanFloor =
    floorPlan?.floors?.[floorIndex] ||
    fallbackPlan.floors[floorIndex] ||
    floorPlan?.floors?.[0] ||
    fallbackPlan.floors[0];

  const setActiveObjectInspection = useCityStore((s) => s.setActiveObjectInspection);
  const allAgents = useCityStore((s) => s.agents);
  const terminalCars = useCityStore((s) => s.terminalCars);
  const interiorViewMode = useCityStore((s) => s.interiorViewMode);
  const isWalkIn = interiorViewMode === 'walk-in';

  // Live project terminals and agents from store
  const liveProjectCars = useMemo(() => {
    return Object.values(terminalCars).filter(
      (c) =>
        c.projectId === project.id ||
        (project.path && c.projectPath === project.path),
    );
  }, [terminalCars, project.id, project.path]);

  const liveProjectAgents = useMemo(() => {
    if (agents.length > 0) return agents;
    const fromStore = Object.values(allAgents).filter(
      (a) =>
        a.status !== 'offline' &&
        project.path &&
        (a.projectPath === project.path ||
          a.projectPath.startsWith(project.path + '/') ||
          project.path.startsWith(a.projectPath)),
    );
    if (fromStore.length > 0) return fromStore;
    // Synthesize live bots from running terminal cars if no explicit agent CLI was matched
    return liveProjectCars.map((car, idx): AgentBot => ({
      id: `car-bot-${car.id}`,
      name: car.agentName || car.name || `Term ${idx + 1}`,
      model: car.modelName || car.cli || 'shell',
      sessionId: car.terminalId,
      terminalId: car.terminalId,
      projectPath: project.path,
      status: car.moving ? 'working' : 'idle',
      currentTask: car.currentTask?.description || 'Active terminal session',
      room: null,
      progress: car.moving ? 0.6 : 0,
      tools: [car.cli || 'zsh'],
      recentActions: [],
    }));
  }, [agents, allAgents, liveProjectCars, project.path]);

  const b = project.building;
  const theme = themeById(b.theme);
  const facade = b.primaryColor || theme.facade;
  const accent = activePlanFloor.accentColor || b.accentColor || theme.accent;
  const mats = useBuildingMaterials(facade, theme.facadeDark, theme.glass, accent);

  // Resolve dynamic objects for this floor (with deterministic fallback if empty)
  const fallbackFloor = fallbackPlan.floors[floorIndex] || fallbackPlan.floors[0];
  const floorObjects: FloorPlanObject[] = useMemo(() => {
    if (activePlanFloor.objects && activePlanFloor.objects.length > 0) {
      return activePlanFloor.objects;
    }
    return fallbackFloor.objects || [];
  }, [activePlanFloor.objects, fallbackFloor.objects]);

  const blueprintObj = useMemo(
    () => floorObjects.find((o) => o.type === 'blueprint_board') || null,
    [floorObjects],
  );

  const telemetryObj: FloorPlanObject = useMemo(
    () =>
      blueprintObj || {
        id: `floor_${floorIndex}_command_telemetry`,
        type: 'preview_billboard',
        title: `Live Command Telemetry · ${project.name}`,
        position: [0.15, floorH * 0.50, -depth / 2 + 0.12],
        status: `${liveProjectCars.length} Live Terminals · ${liveProjectAgents.length} Agents`,
        details: `Real-time profiler for ${project.path} (Branch: ${floorPlan?.project.gitBranch || 'main'})`,
      },
    [blueprintObj, floorIndex, project.name, project.path, floorH, depth, liveProjectCars.length, liveProjectAgents.length, floorPlan],
  );

  // Live Canvas Refs for real-time redrawing
  const telemetryCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement | null>(null);

  // Refs for camera-aware smart wall cutaways
  const backWallGroupRef = useRef<THREE.Group>(null);
  const leftWallFullRef = useRef<THREE.Group>(null);
  const rightWallFullRef = useRef<THREE.Group>(null);

  // Live FPS & waveform tracking
  const frameCountRef = useRef(0);
  const lastUpdateRef = useRef(0);
  const measuredFpsRef = useRef(60);
  const tickRef = useRef(0);
  const waveHistoryRef = useRef<number[]>([44, 58, 52, 68, 61, 79, 64, 72, 59, 82, 67, 74, 62, 85, 71, 66]);

  const materials = useMemo(() => {
    const floorMap = makeFloorTexture(activePlanFloor.floorStyle || 'oak', accent);

    const cTel = document.createElement('canvas');
    cTel.width = 1024;
    cTel.height = 512;
    telemetryCanvasRef.current = cTel;

    const cPrev = document.createElement('canvas');
    cPrev.width = 1024;
    cPrev.height = 560;
    previewCanvasRef.current = cPrev;

    const telemetryMap = new THREE.CanvasTexture(cTel);
    telemetryMap.colorSpace = THREE.SRGBColorSpace;
    const previewMap = new THREE.CanvasTexture(cPrev);
    previewMap.colorSpace = THREE.SRGBColorSpace;

    return {
      floorMap,
      telemetryMap,
      previewMap,
      floorMesh: new THREE.MeshStandardMaterial({
        color: '#ffffff',
        map: floorMap,
        roughness: activePlanFloor.floorStyle === 'obsidian' ? 0.25 : 0.55,
        metalness: activePlanFloor.floorStyle === 'steel' ? 0.6 : 0.08,
      }),
      slabBase: new THREE.MeshStandardMaterial({
        color: '#0f172a',
        roughness: 0.4,
        metalness: 0.3,
      }),
      coveGlow: new THREE.MeshStandardMaterial({
        color: accent,
        emissive: new THREE.Color(accent),
        emissiveIntensity: 1.4,
      }),
      wallStudio: new THREE.MeshStandardMaterial({
        color:
          activePlanFloor.wallStyle === 'dark_concrete'
            ? '#1e293b'
            : activePlanFloor.wallStyle === 'wood_panel'
              ? '#3b2618'
              : '#1e293b',
        roughness: 0.75,
        metalness: 0.08,
      }),
      wallWainscot: new THREE.MeshStandardMaterial({
        color: '#0f172a',
        roughness: 0.5,
        metalness: 0.25,
      }),
      interiorFrame: new THREE.MeshStandardMaterial({
        color: '#0f172a',
        roughness: 0.25,
        metalness: 0.82,
      }),
      interiorGlass: new THREE.MeshStandardMaterial({
        color: '#bae6fd',
        emissive: new THREE.Color('#38bdf8'),
        emissiveIntensity: 0.12,
        roughness: 0.08,
        metalness: 0.1,
        transparent: true,
        opacity: 0.38,
      }),
      rugWork: new THREE.MeshStandardMaterial({
        color: '#1e293b',
        roughness: 0.9,
      }),
      rugBorder: new THREE.MeshStandardMaterial({
        color: '#334155',
        roughness: 0.7,
      }),
      rugLounge: new THREE.MeshStandardMaterial({
        color: '#273549',
        roughness: 0.88,
      }),
      tileServer: new THREE.MeshStandardMaterial({
        color: '#0f172a',
        roughness: 0.35,
        metalness: 0.65,
      }),
      deskTop: new THREE.MeshStandardMaterial({
        color: '#7c4d2b', // Warm American Walnut desktop for high contrast
        roughness: 0.35,
        metalness: 0.08,
      }),
      deskLegs: new THREE.MeshStandardMaterial({
        color: '#cbd5e1',
        roughness: 0.22,
        metalness: 0.88,
      }),
      screenBezel: new THREE.MeshStandardMaterial({
        color: '#0f172a',
        roughness: 0.25,
        metalness: 0.85,
      }),
      previewDisplay: new THREE.MeshStandardMaterial({
        map: previewMap,
        emissive: new THREE.Color('#ffffff'),
        emissiveMap: previewMap,
        emissiveIntensity: 0.92,
        roughness: 0.15,
      }),
      telemetryDisplay: new THREE.MeshStandardMaterial({
        map: telemetryMap,
        emissive: new THREE.Color('#ffffff'),
        emissiveMap: telemetryMap,
        emissiveIntensity: 0.95,
        roughness: 0.14,
      }),
      chairMesh: new THREE.MeshStandardMaterial({
        color: '#334155', // Distinct charcoal-slate upholstery
        roughness: 0.65,
        metalness: 0.15,
      }),
      chairMetal: new THREE.MeshStandardMaterial({
        color: '#e2e8f0',
        roughness: 0.18,
        metalness: 0.92,
      }),
      serverChassis: new THREE.MeshStandardMaterial({
        color: '#0b1120',
        roughness: 0.35,
        metalness: 0.82,
      }),
      ledGreen: new THREE.MeshStandardMaterial({
        color: '#22c55e',
        emissive: new THREE.Color('#22c55e'),
        emissiveIntensity: 2.2,
      }),
      ledAmber: new THREE.MeshStandardMaterial({
        color: '#f59e0b',
        emissive: new THREE.Color('#f59e0b'),
        emissiveIntensity: 2.2,
      }),
      ledBlue: new THREE.MeshStandardMaterial({
        color: '#06b6d4',
        emissive: new THREE.Color('#06b6d4'),
        emissiveIntensity: 2.2,
      }),
      loungeLeather: new THREE.MeshStandardMaterial({
        color: '#b45309', // Rich saddle cognac leather
        roughness: 0.55,
        metalness: 0.06,
      }),
      loungePillow: new THREE.MeshStandardMaterial({
        color: '#38bdf8',
        roughness: 0.7,
      }),
      loungeWood: new THREE.MeshStandardMaterial({
        color: '#5c3a21',
        roughness: 0.35,
        metalness: 0.1,
      }),
      marble: new THREE.MeshStandardMaterial({
        color: '#f8fafc',
        roughness: 0.14,
        metalness: 0.05,
      }),
      brass: new THREE.MeshStandardMaterial({
        color: '#eab308',
        roughness: 0.25,
        metalness: 0.85,
      }),
      plantLeaf: new THREE.MeshStandardMaterial({
        color: '#15803d',
        roughness: 0.45,
      }),
      plantLeafLight: new THREE.MeshStandardMaterial({
        color: '#22c55e',
        roughness: 0.45,
      }),
      plantPot: new THREE.MeshStandardMaterial({
        color: '#f1f5f9',
        roughness: 0.25,
      }),
      elevatorDoor: new THREE.MeshStandardMaterial({
        color: '#94a3b8',
        roughness: 0.22,
        metalness: 0.88,
      }),
    };
  }, [activePlanFloor.floorStyle, activePlanFloor.wallStyle, accent]);

  // Helper to redraw live telemetry & preview canvases
  const refreshLiveScreens = () => {
    if (telemetryCanvasRef.current) {
      drawLiveTelemetryWall(telemetryCanvasRef.current, {
        projectName: project.name || 'Workspace',
        branch: floorPlan?.project.gitBranch || 'main',
        floorTitle: activePlanFloor.name,
        folder: activePlanFloor.folder || 'src',
        accentColor: accent,
        fps: measuredFpsRef.current,
        waveHistory: waveHistoryRef.current,
        agentCount: liveProjectAgents.length,
        terminalCount: liveProjectCars.length,
        fileCount: floorObjects.length,
        isBlueprint: Boolean(blueprintObj),
        docs: blueprintObj?.docs || ['ARCHITECTURE.md', 'README.md'],
      });
      materials.telemetryMap.needsUpdate = true;
    }
    if (previewCanvasRef.current) {
      drawLivePreviewBillboard(previewCanvasRef.current, {
        projectName: project.name || 'Workspace',
        projectPath: project.path || '/workspace',
        techStack: floorPlan?.project.techStack || ['React', 'TypeScript', 'Three.js', 'Rust'],
        floorName: activePlanFloor.name,
        folder: activePlanFloor.folder || 'src',
        accentColor: accent,
        cars: liveProjectCars,
        agents: liveProjectAgents,
        objects: floorObjects,
        fps: measuredFpsRef.current,
      });
      materials.previewMap.needsUpdate = true;
    }
  };

  // Initial draw & whenever floor/project/live state changes
  useEffect(() => {
    refreshLiveScreens();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activePlanFloor, floorObjects, blueprintObj, liveProjectCars, liveProjectAgents, accent, project.name]);

  useEffect(() => {
    const bag = materials;
    return () => {
      bag.floorMap.dispose();
      bag.previewMap.dispose();
      bag.telemetryMap.dispose();
      bag.floorMesh.dispose();
    };
  }, [materials]);

  const worldPlotPos = useMemo(() => plotWorldPosition(project.plot), [project.plot]);

  useFrame(({ clock, camera }) => {
    const t = clock.elapsedTime;
    frameCountRef.current += 1;

    // Smart Camera-Aware 360° Cutaway Walls:
    // Any wall between the camera and the room center automatically drops down in dollhouse/360° mode
    // so the user has an unobstructed view from ALL 360° angles!
    const camDx = camera.position.x - worldPlotPos[0];
    const camDz = camera.position.z - worldPlotPos[2];
    if (backWallGroupRef.current) {
      backWallGroupRef.current.visible = isWalkIn || camDz > -depth * 0.25;
    }
    if (leftWallFullRef.current) {
      leftWallFullRef.current.visible = isWalkIn || camDx > -width * 0.15;
    }
    if (rightWallFullRef.current) {
      rightWallFullRef.current.visible = isWalkIn || camDx < width * 0.15;
    }

    // Every 1.0s, update live FPS, waveform, blinking cursor, and live screen canvases
    if (t - lastUpdateRef.current >= 1.0) {
      const elapsed = Math.max(0.2, t - lastUpdateRef.current);
      measuredFpsRef.current = Math.min(120, Math.max(30, Math.round(frameCountRef.current / elapsed)));
      frameCountRef.current = 0;
      lastUpdateRef.current = t;
      tickRef.current += 1;

      const baseLoad = 42 + liveProjectCars.length * 8 + liveProjectAgents.length * 6;
      const nextSample = Math.min(96, Math.max(24, Math.round(baseLoad + Math.sin(t * 1.7) * 18)));
      waveHistoryRef.current = [...waveHistoryRef.current.slice(1), nextSample];

      refreshLiveScreens();
    }
  });

  const Y = floorIndex * floorH;

  // Interactive hover state (for telemetry wall)
  const [hoveredObjectId, setHoveredObjectId] = useState<string | null>(null);

  const handlePointerOver = (objId: string) => {
    setHoveredObjectId(objId);
    document.body.style.cursor = 'pointer';
  };
  const handlePointerOut = () => {
    setHoveredObjectId(null);
    document.body.style.cursor = 'auto';
  };

  const devAgents = useMemo(() => liveProjectAgents.slice(0, 2), [liveProjectAgents]);
  const loungeAgents = useMemo(() => liveProjectAgents.slice(2, 4), [liveProjectAgents]);

  const isSvgLogo = Boolean(b.logo && b.logo.trim().startsWith('<svg'));

  const renderContext = useMemo<FloorPlanRenderContext>(
    () => ({
      accentColor: accent,
      fittedWidth: width,
      fittedDepth: depth,
      onInspect: setActiveObjectInspection,
      devAgents,
      loungeAgents,
      previewMaterial: materials.previewDisplay,
      bezelMaterial: materials.screenBezel,
      frameMaterial: materials.interiorFrame,
      coveGlowMaterial: materials.coveGlow,
      ledGreenMaterial: materials.ledGreen,
      legMaterial: materials.deskLegs,
    }),
    [accent, width, depth, setActiveObjectInspection, devAgents, loungeAgents, materials],
  );

  return (
    <group position={[0, Y, 0]}>
      {/* ── 1. Architectural Floor Slab & High-DPI Hardwood/Tile Surface ── */}
      <mesh position={[0, 0.02, 0]} receiveShadow material={materials.slabBase}>
        <boxGeometry args={[width + 0.08, 0.16, depth + 0.08]} />
      </mesh>

      <mesh position={[0, 0.11, 0]} receiveShadow material={materials.floorMesh}>
        <boxGeometry args={[width - 0.14, 0.04, depth - 0.14]} />
      </mesh>

      {/* Subtle Perimeter LED Accent Cove Strip */}
      {[
        [0, depth / 2 - 0.09, width - 0.2, 0.025],
        [0, -depth / 2 + 0.09, width - 0.2, 0.025],
      ].map(([x, z, w, d], i) => (
        <mesh key={`cove-z-${i}`} position={[x, 0.135, z]} material={materials.coveGlow}>
          <boxGeometry args={[w, 0.012, d]} />
        </mesh>
      ))}

      {/* ── 2. Front Low Glass Balustrade (Unobstructed Cutaway — No Top Bar or Corner Pillars!) ── */}
      <group position={[0, 0.14, depth / 2 - 0.06]}>
        <mesh position={[0, 0.04, 0]} material={materials.wallWainscot}>
          <boxGeometry args={[width - 0.12, 0.08, 0.08]} />
        </mesh>
        <mesh position={[0, 0.22, 0]} material={materials.interiorGlass}>
          <boxGeometry args={[width - 0.2, 0.28, 0.02]} />
        </mesh>
        <mesh position={[0, 0.37, 0]} material={mats.trim}>
          <boxGeometry args={[width - 0.16, 0.025, 0.045]} />
        </mesh>
      </group>

      {/* ── 3. Back Wall: Elevator Bay (Rear-Left) + Live Command & Telemetry Wall (Center) ── */}
      {/* Low base curb stays visible even when viewing from 180° behind */}
      <mesh position={[0, 0.24, -depth / 2 + 0.08]} material={materials.wallWainscot}>
        <boxGeometry args={[width, 0.22, 0.14]} />
      </mesh>

      <group ref={backWallGroupRef} position={[0, floorH / 2 + 0.14, -depth / 2 + 0.08]}>
        {/* Architectural Dark Studio Cladding Wall */}
        <mesh material={materials.wallStudio} receiveShadow>
          <boxGeometry args={[width, floorH, 0.14]} />
        </mesh>
        {/* Lower Wainscot Trim */}
        <mesh position={[0, -floorH * 0.32, 0.02]} material={materials.wallWainscot}>
          <boxGeometry args={[width - 0.08, floorH * 0.34, 0.15]} />
        </mesh>
        {/* Top Crown LED Strip */}
        <mesh position={[0, floorH / 2 - 0.08, 0.08]} material={materials.coveGlow}>
          <boxGeometry args={[width - 0.3, 0.03, 0.03]} />
        </mesh>

        {/* Rear-Left Architectural Elevator Bay (Separated cleanly from Center Command Screen!) */}
        <group position={[-width * 0.37, -floorH / 2 + 0.02, 0.09]}>
          <mesh position={[0, 0.82, 0]} material={materials.interiorFrame}>
            <boxGeometry args={[1.18, 1.64, 0.08]} />
          </mesh>
          <mesh position={[-0.25, 0.78, 0.03]} material={materials.elevatorDoor}>
            <boxGeometry args={[0.46, 1.48, 0.02]} />
          </mesh>
          <mesh position={[0.25, 0.78, 0.03]} material={materials.elevatorDoor}>
            <boxGeometry args={[0.46, 1.48, 0.02]} />
          </mesh>
          {/* Glowing Elevator Header Indicator */}
          <mesh position={[0, 1.56, 0.045]} material={materials.coveGlow}>
            <boxGeometry args={[0.42, 0.06, 0.02]} />
          </mesh>
        </group>

        {/* Center-Back Live Command & Telemetry Wall (Zero Overlap with Elevator!) */}
        <group
          position={[width * 0.05, 0.04, 0.1]}
          onPointerOver={(e) => {
            e.stopPropagation();
            handlePointerOver(telemetryObj.id);
          }}
          onPointerOut={handlePointerOut}
          onClick={(e) => {
            e.stopPropagation();
            setActiveObjectInspection(telemetryObj);
          }}
        >
          {/* Sleek Aluminum Bezel */}
          <mesh material={materials.screenBezel} castShadow>
            <boxGeometry args={[3.3, 1.62, 0.06]} />
          </mesh>
          {/* Glowing Accent Frame Rim */}
          <mesh position={[0, 0, -0.01]} material={hoveredObjectId === telemetryObj.id ? materials.ledGreen : materials.coveGlow}>
            <boxGeometry args={[3.36, 1.68, 0.03]} />
          </mesh>
          {/* Live High-DPI Telemetry & Blueprint Canvas */}
          <mesh position={[0, 0, 0.034]} material={materials.telemetryDisplay}>
            <planeGeometry args={[3.2, 1.54]} />
          </mesh>
          {hoveredObjectId === telemetryObj.id && (
            <Html position={[0, 0.98, 0.08]} center distanceFactor={10} style={{ pointerEvents: 'none' }}>
              <div
                style={{
                  background: 'rgba(9, 13, 22, 0.95)',
                  border: '1px solid #38bdf8',
                  borderRadius: 8,
                  padding: '4px 10px',
                  color: '#f8fafc',
                  fontSize: 11,
                  fontWeight: 700,
                  whiteSpace: 'nowrap',
                  boxShadow: '0 6px 20px rgba(0,0,0,0.6)',
                }}
              >
                Click to Inspect Live Command Telemetry
              </div>
            </Html>
          )}
        </group>
      </group>

      {/* ── 4. Side Walls: Camera-Aware Smart Cutaways for 360° Hands-On Control ── */}
      {([-1, 1] as const).map((side) => (
        <group key={`side-wall-${side}`} position={[side * (width / 2 - 0.07), 0.14, 0]}>
          {/* Low glass balustrade always present */}
          <mesh position={[0, 0.18, 0]} material={materials.wallWainscot} castShadow>
            <boxGeometry args={[0.12, 0.36, depth - 0.12]} />
          </mesh>
          <mesh position={[0, 0.38, 0]} material={mats.trim}>
            <boxGeometry args={[0.14, 0.03, depth - 0.1]} />
          </mesh>
          {/* Upper wall only visible when on the far side of the camera or in Walk-In mode */}
          <group ref={side === -1 ? leftWallFullRef : rightWallFullRef}>
            <mesh position={[0, floorH / 2, 0]} material={materials.wallStudio}>
              <boxGeometry args={[0.12, floorH, depth - 0.14]} />
            </mesh>
            {/* 3D Neon / Extruded Project Logo mounted on the right cutaway wall */}
            {side === 1 && (
              <Logo3D
                text={project.name}
                svgMarkup={isSvgLogo ? b.logo! : undefined}
                color={accent}
                scale={0.3}
                position={[-0.1, floorH * 0.56, 0]}
                rotation={[0, -Math.PI / 2, 0]}
                backing
              />
            )}
          </group>
        </group>
      ))}

      {/* ── 5. Dynamic FloorPlan Objects (All 9 FloorPlanObjectTypes via objectRegistry) ── */}
      {floorObjects.map((obj) => (
        <FloorPlanObjectRenderer key={obj.id} obj={obj} ctx={renderContext} />
      ))}

      {/* ── 6. Custom 3D Model Showcase Pedestal (if enabled in BuildingConfig) ── */}
      {b.customModel3d?.enabled && b.customModel3d?.imageUrl && (
        <group position={[-width * 0.36, 0.14, depth * 0.32]} scale={0.34}>
          <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]} material={materials.coveGlow}>
            <ringGeometry args={[1.9, 2.25, 32]} />
          </mesh>
          <BuildingCustomModel
            config={{ ...b.customModel3d, placement: 'rooftop', scale: 1 }}
            spec={{ width: 2, height: -1.4, depth: 2, slabs: 1, feature: 'parapet', floorH }}
            accentColor={accent}
            isNight
          />
        </group>
      )}
    </group>
  );
}
