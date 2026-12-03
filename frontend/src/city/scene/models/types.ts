import { useCallback, useEffect, useMemo, useState } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import type { AgentBot, FloorPlanObject } from '@/city/types';

export interface InteriorPropProps {
  obj: FloorPlanObject;
  accentColor: string;
  onInspect: (obj: FloorPlanObject) => void;
  bots?: AgentBot[];
}

/**
 * Creates a crisp, high-DPI CanvasTexture for 3D prop displays (monitors,
 * arcade cabinets, holo-tables, HUD panels, and gallery cards).
 */
export function makePropScreenTexture(
  title: string,
  lines: string[],
  accentColor: string,
  subtitle?: string,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 576;
  const ctx = canvas.getContext('2d');

  if (ctx) {
    // Deep terminal/HUD gradient background
    const bg = ctx.createLinearGradient(0, 0, 0, canvas.height);
    bg.addColorStop(0, '#070b14');
    bg.addColorStop(1, '#0d1526');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Subtle blueprint micro-grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= canvas.width; x += 48) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, canvas.height);
      ctx.stroke();
    }
    for (let y = 0; y <= canvas.height; y += 48) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
      ctx.stroke();
    }

    // Header bar
    ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
    ctx.fillRect(0, 0, canvas.width, 72);
    ctx.fillStyle = accentColor;
    ctx.fillRect(0, 70, canvas.width, 3);

    // Status dot
    ctx.beginPath();
    ctx.arc(34, 36, 8, 0, Math.PI * 2);
    ctx.fillStyle = accentColor;
    ctx.fill();

    // Title
    ctx.fillStyle = '#f8fafc';
    ctx.font = 'bold 26px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(title.slice(0, 38), 58, 45);

    // Optional subtitle badge on right
    if (subtitle) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = '600 18px ui-monospace, SFMono-Regular, Menlo, monospace';
      const sub = subtitle.slice(0, 28);
      const w = ctx.measureText(sub).width;
      ctx.fillText(sub, canvas.width - w - 28, 42);
    }

    // Body lines
    const displayLines = (lines.length > 0 ? lines : ['// ready']).slice(0, 12);
    ctx.font = '21px ui-monospace, SFMono-Regular, Menlo, monospace';
    displayLines.forEach((rawLine, idx) => {
      const y = 118 + idx * 36;
      const lineNum = String(idx + 1).padStart(2, '0');
      ctx.fillStyle = 'rgba(100, 116, 139, 0.75)';
      ctx.fillText(lineNum, 26, y);

      const line = rawLine.slice(0, 62);
      if (/error|fail|err/i.test(line)) {
        ctx.fillStyle = '#f87171';
      } else if (/pass|ok|ready|done|200|running|active/i.test(line)) {
        ctx.fillStyle = '#34d399';
      } else if (/^\s*(import|export|const|function|async|return|SELECT|FROM)/i.test(line)) {
        ctx.fillStyle = '#38bdf8';
      } else if (/^\s*\/\//.test(line) || /^\s*#/.test(line)) {
        ctx.fillStyle = '#64748b';
      } else {
        ctx.fillStyle = '#e2e8f0';
      }
      ctx.fillText(line, 72, y);
    });

    // Subtle bottom accent scanline
    ctx.fillStyle = accentColor;
    ctx.globalAlpha = 0.25;
    ctx.fillRect(24, canvas.height - 16, canvas.width - 48, 3);
    ctx.globalAlpha = 1;
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

/**
 * Memoizes a CanvasTexture from screen content and disposes it automatically
 * when dependencies change or the component unmounts.
 */
export function usePropScreenTexture(
  title: string,
  lines: string[],
  accentColor: string,
  subtitle?: string,
): THREE.CanvasTexture {
  const linesKey = lines.join('\n');

  const texture = useMemo(
    () => makePropScreenTexture(title, linesKey ? linesKey.split('\n') : [], accentColor, subtitle),
    [title, linesKey, accentColor, subtitle],
  );

  useEffect(() => {
    return () => {
      texture.dispose();
    };
  }, [texture]);

  return texture;
}

/**
 * Shared pointer-hover & click handler hook for 3D interior props.
 */
export function usePropInteraction(
  obj: FloorPlanObject,
  onInspect: (obj: FloorPlanObject) => void,
) {
  const [hovered, setHovered] = useState(false);

  useEffect(() => {
    return () => {
      document.body.style.cursor = 'auto';
    };
  }, []);

  const handleClick = useCallback(
    (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation();
      onInspect(obj);
    },
    [obj, onInspect],
  );

  const handlePointerOver = useCallback((e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    setHovered(true);
    document.body.style.cursor = 'pointer';
  }, []);

  const handlePointerOut = useCallback((e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    setHovered(false);
    document.body.style.cursor = 'auto';
  }, []);

  return {
    hovered,
    groupProps: {
      onClick: handleClick,
      onPointerOver: handlePointerOver,
      onPointerOut: handlePointerOut,
    },
  };
}
