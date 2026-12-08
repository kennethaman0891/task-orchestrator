// Developer City — Logo3D: 3D Logo & Neon Sign system for React Three Fiber.
// Provides NeonTextSign (built-in geometric vector stroke glyphs, no external fonts),
// SvgLogo3D (SVGLoader -> ExtrudeGeometry with auto-centering & unit normalization),
// and the unified Logo3D component.

import { useEffect, useState } from 'react';
import * as THREE from 'three';
import { SVGLoader } from 'three/examples/jsm/loaders/SVGLoader.js';

// ── Types ────────────────────────────────────────────────────────────────────

export type Logo3DVariant = 'neon' | 'extruded';

export interface NeonTextSignProps {
  text: string;
  color?: string;
  scale?: number;
  position?: [number, number, number];
  rotation?: [number, number, number];
  backing?: boolean;
}

export interface SvgLogo3DProps {
  svgMarkup: string;
  color?: string;
  scale?: number;
  position?: [number, number, number];
  rotation?: [number, number, number];
  backing?: boolean;
  fallbackText?: string;
}

export interface Logo3DProps {
  text?: string;
  svgMarkup?: string;
  color?: string;
  scale?: number;
  position?: [number, number, number];
  rotation?: [number, number, number];
  variant?: Logo3DVariant;
  backing?: boolean;
}

// ── Geometric Vector Stroke Glyph Table ──────────────────────────────────────
// Coordinate space per glyph:
//   x in [0, width]
//   y in [-0.45, +0.45] (bottom = -0.45, midline = 0, top = +0.45)

type Point2D = readonly [number, number];
type GlyphStroke = readonly Point2D[];

interface GlyphDef {
  width: number;
  strokes: readonly GlyphStroke[];
}

const GLYPH_HEIGHT = 0.9;
const CHAR_GAP = 0.16;

const GLYPHS: Record<string, GlyphDef> = {
  ' ': { width: 0.36, strokes: [] },
  A: {
    width: 0.54,
    strokes: [
      [[0.0, -0.45], [0.27, 0.45], [0.54, -0.45]],
      [[0.1, -0.1], [0.44, -0.1]],
    ],
  },
  B: {
    width: 0.52,
    strokes: [
      [[0.0, -0.45], [0.0, 0.45]],
      [
        [0.0, 0.45],
        [0.32, 0.45],
        [0.46, 0.35],
        [0.48, 0.22],
        [0.44, 0.08],
        [0.3, 0.01],
        [0.0, 0.01],
      ],
      [
        [0.0, 0.01],
        [0.34, 0.01],
        [0.48, -0.09],
        [0.52, -0.23],
        [0.48, -0.37],
        [0.34, -0.45],
        [0.0, -0.45],
      ],
    ],
  },
  C: {
    width: 0.52,
    strokes: [
      [
        [0.5, 0.28],
        [0.4, 0.41],
        [0.26, 0.45],
        [0.11, 0.38],
        [0.02, 0.2],
        [0.0, 0.0],
        [0.02, -0.2],
        [0.11, -0.38],
        [0.26, -0.45],
        [0.4, -0.41],
        [0.5, -0.28],
      ],
    ],
  },
  D: {
    width: 0.52,
    strokes: [
      [[0.0, -0.45], [0.0, 0.45]],
      [
        [0.0, 0.45],
        [0.28, 0.45],
        [0.44, 0.33],
        [0.52, 0.14],
        [0.52, -0.14],
        [0.44, -0.33],
        [0.28, -0.45],
        [0.0, -0.45],
      ],
    ],
  },
  E: {
    width: 0.48,
    strokes: [
      [[0.0, -0.45], [0.0, 0.45]],
      [[0.0, 0.45], [0.46, 0.45]],
      [[0.0, 0.0], [0.38, 0.0]],
      [[0.0, -0.45], [0.48, -0.45]],
    ],
  },
  F: {
    width: 0.46,
    strokes: [
      [[0.0, -0.45], [0.0, 0.45]],
      [[0.0, 0.45], [0.46, 0.45]],
      [[0.0, 0.02], [0.36, 0.02]],
    ],
  },
  G: {
    width: 0.54,
    strokes: [
      [
        [0.5, 0.28],
        [0.4, 0.41],
        [0.26, 0.45],
        [0.11, 0.38],
        [0.02, 0.2],
        [0.0, 0.0],
        [0.02, -0.2],
        [0.11, -0.38],
        [0.26, -0.45],
        [0.42, -0.4],
        [0.52, -0.26],
        [0.52, -0.02],
        [0.28, -0.02],
      ],
    ],
  },
  H: {
    width: 0.52,
    strokes: [
      [[0.0, -0.45], [0.0, 0.45]],
      [[0.52, -0.45], [0.52, 0.45]],
      [[0.0, 0.0], [0.52, 0.0]],
    ],
  },
  I: {
    width: 0.28,
    strokes: [
      [[0.14, -0.45], [0.14, 0.45]],
      [[0.0, 0.45], [0.28, 0.45]],
      [[0.0, -0.45], [0.28, -0.45]],
    ],
  },
  J: {
    width: 0.44,
    strokes: [
      [
        [0.42, 0.45],
        [0.42, -0.2],
        [0.37, -0.36],
        [0.24, -0.45],
        [0.1, -0.41],
        [0.0, -0.26],
      ],
    ],
  },
  K: {
    width: 0.52,
    strokes: [
      [[0.0, -0.45], [0.0, 0.45]],
      [[0.5, 0.45], [0.02, -0.02]],
      [[0.18, 0.14], [0.52, -0.45]],
    ],
  },
  L: {
    width: 0.46,
    strokes: [
      [[0.0, 0.45], [0.0, -0.45]],
      [[0.0, -0.45], [0.46, -0.45]],
    ],
  },
  M: {
    width: 0.62,
    strokes: [
      [[0.0, -0.45], [0.0, 0.45]],
      [[0.0, 0.45], [0.31, -0.08], [0.62, 0.45]],
      [[0.62, 0.45], [0.62, -0.45]],
    ],
  },
  N: {
    width: 0.54,
    strokes: [
      [[0.0, -0.45], [0.0, 0.45]],
      [[0.0, 0.45], [0.54, -0.45]],
      [[0.54, -0.45], [0.54, 0.45]],
    ],
  },
  O: {
    width: 0.56,
    strokes: [
      [
        [0.28, 0.45],
        [0.44, 0.39],
        [0.54, 0.22],
        [0.56, 0.0],
        [0.54, -0.22],
        [0.44, -0.39],
        [0.28, -0.45],
        [0.12, -0.39],
        [0.02, -0.22],
        [0.0, 0.0],
        [0.02, 0.22],
        [0.12, 0.39],
        [0.28, 0.45],
      ],
    ],
  },
  P: {
    width: 0.5,
    strokes: [
      [[0.0, -0.45], [0.0, 0.45]],
      [
        [0.0, 0.45],
        [0.32, 0.45],
        [0.46, 0.36],
        [0.5, 0.21],
        [0.46, 0.06],
        [0.32, -0.02],
        [0.0, -0.02],
      ],
    ],
  },
  Q: {
    width: 0.56,
    strokes: [
      [
        [0.28, 0.45],
        [0.44, 0.39],
        [0.54, 0.22],
        [0.56, 0.0],
        [0.54, -0.22],
        [0.44, -0.39],
        [0.28, -0.45],
        [0.12, -0.39],
        [0.02, -0.22],
        [0.0, 0.0],
        [0.02, 0.22],
        [0.12, 0.39],
        [0.28, 0.45],
      ],
      [[0.34, -0.18], [0.56, -0.46]],
    ],
  },
  R: {
    width: 0.52,
    strokes: [
      [[0.0, -0.45], [0.0, 0.45]],
      [
        [0.0, 0.45],
        [0.32, 0.45],
        [0.46, 0.36],
        [0.5, 0.22],
        [0.46, 0.07],
        [0.32, -0.01],
        [0.0, -0.01],
      ],
      [[0.26, -0.01], [0.52, -0.45]],
    ],
  },
  S: {
    width: 0.5,
    strokes: [
      [
        [0.48, 0.3],
        [0.38, 0.42],
        [0.22, 0.45],
        [0.08, 0.38],
        [0.02, 0.24],
        [0.08, 0.1],
        [0.25, 0.02],
        [0.42, -0.06],
        [0.49, -0.2],
        [0.44, -0.37],
        [0.28, -0.45],
        [0.11, -0.41],
        [0.0, -0.28],
      ],
    ],
  },
  T: {
    width: 0.52,
    strokes: [
      [[0.0, 0.45], [0.52, 0.45]],
      [[0.26, 0.45], [0.26, -0.45]],
    ],
  },
  U: {
    width: 0.54,
    strokes: [
      [
        [0.0, 0.45],
        [0.0, -0.16],
        [0.05, -0.34],
        [0.16, -0.43],
        [0.27, -0.45],
        [0.38, -0.43],
        [0.49, -0.34],
        [0.54, -0.16],
        [0.54, 0.45],
      ],
    ],
  },
  V: {
    width: 0.54,
    strokes: [
      [[0.0, 0.45], [0.27, -0.45], [0.54, 0.45]],
    ],
  },
  W: {
    width: 0.66,
    strokes: [
      [[0.0, 0.45], [0.16, -0.45], [0.33, 0.14], [0.5, -0.45], [0.66, 0.45]],
    ],
  },
  X: {
    width: 0.52,
    strokes: [
      [[0.0, 0.45], [0.52, -0.45]],
      [[0.52, 0.45], [0.0, -0.45]],
    ],
  },
  Y: {
    width: 0.52,
    strokes: [
      [[0.0, 0.45], [0.26, 0.0]],
      [[0.52, 0.45], [0.26, 0.0]],
      [[0.26, 0.0], [0.26, -0.45]],
    ],
  },
  Z: {
    width: 0.52,
    strokes: [
      [[0.0, 0.45], [0.52, 0.45]],
      [[0.52, 0.45], [0.0, -0.45]],
      [[0.0, -0.45], [0.52, -0.45]],
    ],
  },
  '0': {
    width: 0.52,
    strokes: [
      [
        [0.26, 0.45],
        [0.41, 0.39],
        [0.5, 0.22],
        [0.52, 0.0],
        [0.5, -0.22],
        [0.41, -0.39],
        [0.26, -0.45],
        [0.11, -0.39],
        [0.02, -0.22],
        [0.0, 0.0],
        [0.02, 0.22],
        [0.11, 0.39],
        [0.26, 0.45],
      ],
      [[0.12, -0.28], [0.4, 0.28]],
    ],
  },
  '1': {
    width: 0.34,
    strokes: [
      [[0.06, 0.28], [0.2, 0.45], [0.2, -0.45]],
      [[0.02, -0.45], [0.34, -0.45]],
    ],
  },
  '2': {
    width: 0.5,
    strokes: [
      [
        [0.02, 0.26],
        [0.1, 0.4],
        [0.25, 0.45],
        [0.41, 0.4],
        [0.48, 0.25],
        [0.44, 0.08],
        [0.26, -0.12],
        [0.0, -0.45],
      ],
      [[0.0, -0.45], [0.5, -0.45]],
    ],
  },
  '3': {
    width: 0.5,
    strokes: [
      [
        [0.02, 0.31],
        [0.14, 0.43],
        [0.3, 0.45],
        [0.44, 0.36],
        [0.48, 0.21],
        [0.42, 0.07],
        [0.24, 0.01],
      ],
      [
        [0.2, 0.01],
        [0.42, -0.05],
        [0.5, -0.2],
        [0.45, -0.37],
        [0.28, -0.45],
        [0.12, -0.42],
        [0.0, -0.29],
      ],
    ],
  },
  '4': {
    width: 0.52,
    strokes: [
      [[0.38, -0.45], [0.38, 0.45]],
      [[0.38, 0.45], [0.0, -0.14]],
      [[0.0, -0.14], [0.52, -0.14]],
    ],
  },
  '5': {
    width: 0.5,
    strokes: [
      [[0.46, 0.45], [0.04, 0.45]],
      [[0.04, 0.45], [0.02, 0.04]],
      [
        [0.02, 0.04],
        [0.22, 0.1],
        [0.4, 0.04],
        [0.5, -0.12],
        [0.48, -0.31],
        [0.36, -0.43],
        [0.18, -0.45],
        [0.02, -0.36],
      ],
    ],
  },
  '6': {
    width: 0.5,
    strokes: [
      [
        [0.44, 0.33],
        [0.32, 0.44],
        [0.16, 0.43],
        [0.04, 0.28],
        [0.0, 0.0],
        [0.02, -0.26],
        [0.12, -0.41],
        [0.27, -0.45],
        [0.42, -0.39],
        [0.5, -0.24],
        [0.47, -0.07],
        [0.34, 0.04],
        [0.16, 0.04],
        [0.02, -0.08],
      ],
    ],
  },
  '7': {
    width: 0.5,
    strokes: [
      [[0.0, 0.45], [0.5, 0.45]],
      [[0.5, 0.45], [0.16, -0.45]],
    ],
  },
  '8': {
    width: 0.5,
    strokes: [
      [
        [0.25, 0.02],
        [0.4, 0.08],
        [0.47, 0.22],
        [0.42, 0.38],
        [0.25, 0.45],
        [0.08, 0.38],
        [0.03, 0.22],
        [0.1, 0.08],
        [0.25, 0.02],
      ],
      [
        [0.25, 0.02],
        [0.42, -0.06],
        [0.5, -0.21],
        [0.44, -0.38],
        [0.25, -0.45],
        [0.06, -0.38],
        [0.0, -0.21],
        [0.08, -0.06],
        [0.25, 0.02],
      ],
    ],
  },
  '9': {
    width: 0.5,
    strokes: [
      [
        [0.06, -0.33],
        [0.18, -0.44],
        [0.34, -0.43],
        [0.46, -0.28],
        [0.5, 0.0],
        [0.48, 0.26],
        [0.38, 0.41],
        [0.23, 0.45],
        [0.08, 0.39],
        [0.0, 0.24],
        [0.03, 0.07],
        [0.16, -0.04],
        [0.34, -0.04],
        [0.48, 0.08],
      ],
    ],
  },
  '-': {
    width: 0.36,
    strokes: [[[0.0, 0.0], [0.36, 0.0]]],
  },
  _: {
    width: 0.46,
    strokes: [[[0.0, -0.45], [0.46, -0.45]]],
  },
  '.': {
    width: 0.14,
    strokes: [
      [
        [0.04, -0.42],
        [0.1, -0.42],
        [0.1, -0.36],
        [0.04, -0.36],
        [0.04, -0.42],
      ],
    ],
  },
  '/': {
    width: 0.42,
    strokes: [[[0.0, -0.45], [0.42, 0.45]]],
  },
  '+': {
    width: 0.44,
    strokes: [
      [[0.0, 0.0], [0.44, 0.0]],
      [[0.22, -0.22], [0.22, 0.22]],
    ],
  },
  '&': {
    width: 0.58,
    strokes: [
      [
        [0.54, -0.44],
        [0.14, 0.06],
        [0.08, 0.24],
        [0.14, 0.39],
        [0.27, 0.45],
        [0.39, 0.39],
        [0.42, 0.24],
        [0.3, 0.09],
        [0.08, -0.08],
        [0.0, -0.26],
        [0.07, -0.4],
        [0.24, -0.45],
        [0.4, -0.37],
        [0.56, -0.14],
      ],
    ],
  },
  ':': {
    width: 0.14,
    strokes: [
      [
        [0.04, 0.18],
        [0.1, 0.18],
        [0.1, 0.12],
        [0.04, 0.12],
        [0.04, 0.18],
      ],
      [
        [0.04, -0.18],
        [0.1, -0.18],
        [0.1, -0.12],
        [0.04, -0.12],
        [0.04, -0.18],
      ],
    ],
  },
};

// ── Shared Backing Plate Helper ──────────────────────────────────────────────

interface BackingResources {
  plateGeometry: THREE.ExtrudeGeometry;
  frameGeometry: THREE.ExtrudeGeometry;
  plateMaterial: THREE.MeshStandardMaterial;
  frameMaterial: THREE.MeshStandardMaterial;
}

function createRoundedRectShape(width: number, height: number, radius: number): THREE.Shape {
  const hw = width / 2;
  const hh = height / 2;
  const r = Math.min(radius, hw * 0.45, hh * 0.45);
  const shape = new THREE.Shape();
  shape.moveTo(-hw + r, -hh);
  shape.lineTo(hw - r, -hh);
  shape.quadraticCurveTo(hw, -hh, hw, -hh + r);
  shape.lineTo(hw, hh - r);
  shape.quadraticCurveTo(hw, hh, hw - r, hh);
  shape.lineTo(-hw + r, hh);
  shape.quadraticCurveTo(-hw, hh, -hw, hh - r);
  shape.lineTo(-hw, -hh + r);
  shape.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return shape;
}

function buildBackingResources(width: number, height: number, accentColor: string): BackingResources {
  const plateShape = createRoundedRectShape(width, height, 0.12);
  const plateGeometry = new THREE.ExtrudeGeometry(plateShape, {
    depth: 0.06,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.02,
    bevelSegments: 2,
    curveSegments: 8,
  });
  plateGeometry.translate(0, 0, -0.11);

  const frameOuter = createRoundedRectShape(width + 0.06, height + 0.06, 0.14);
  const frameHole = createRoundedRectShape(width - 0.02, height - 0.02, 0.11);
  frameOuter.holes.push(frameHole);

  const frameGeometry = new THREE.ExtrudeGeometry(frameOuter, {
    depth: 0.08,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.012,
    bevelSegments: 2,
    curveSegments: 8,
  });
  frameGeometry.translate(0, 0, -0.12);

  const plateMaterial = new THREE.MeshStandardMaterial({
    color: '#090d16',
    roughness: 0.32,
    metalness: 0.55,
  });

  const frameMaterial = new THREE.MeshStandardMaterial({
    color: '#1e293b',
    emissive: accentColor,
    emissiveIntensity: 0.15,
    roughness: 0.28,
    metalness: 0.8,
  });

  return { plateGeometry, frameGeometry, plateMaterial, frameMaterial };
}

function disposeBackingResources(res: BackingResources | null) {
  if (!res) return;
  res.plateGeometry.dispose();
  res.frameGeometry.dispose();
  res.plateMaterial.dispose();
  res.frameMaterial.dispose();
}

// ── NeonTextSign ─────────────────────────────────────────────────────────────

interface NeonResources {
  tubeGeometries: THREE.TubeGeometry[];
  capPositions: [number, number, number][];
  capGeometry: THREE.SphereGeometry;
  neonMaterial: THREE.MeshStandardMaterial;
  backing: BackingResources | null;
  boundsWidth: number;
  boundsHeight: number;
}

export function NeonTextSign({
  text,
  color = '#38bdf8',
  scale = 1,
  position,
  rotation,
  backing = true,
}: NeonTextSignProps) {
  const [resources, setResources] = useState<NeonResources | null>(null);

  useEffect(() => {
    const normalized = (text || 'LOGO').toUpperCase();
    const chars = Array.from(normalized);

    let totalWidth = 0;
    const glyphPlacements: { glyph: GlyphDef; offsetX: number }[] = [];
    for (let i = 0; i < chars.length; i++) {
      const glyph = GLYPHS[chars[i]] ?? GLYPHS[' '];
      glyphPlacements.push({ glyph, offsetX: totalWidth });
      totalWidth += glyph.width + (i < chars.length - 1 ? CHAR_GAP : 0);
    }

    const centerX = totalWidth / 2;
    const tubeRadius = 0.032;
    const tubeGeometries: THREE.TubeGeometry[] = [];
    const capPositions: [number, number, number][] = [];

    for (const { glyph, offsetX } of glyphPlacements) {
      for (const stroke of glyph.strokes) {
        if (stroke.length < 2) continue;

        const pts = stroke.map(
          ([x, y]) => new THREE.Vector3(offsetX + x - centerX, y, 0)
        );
        // CatmullRomCurve3 with 2 points produces a straight line; with 3+ points
        // low tension keeps corners crisp while preserving smooth neon tube bends.
        const curve = new THREE.CatmullRomCurve3(pts, false, 'catmullrom', 0.18);
        const tubularSegments = Math.max(8, (pts.length - 1) * 10);
        const tubeGeo = new THREE.TubeGeometry(curve, tubularSegments, tubeRadius, 8, false);
        tubeGeometries.push(tubeGeo);

        const first = pts[0];
        const last = pts[pts.length - 1];
        capPositions.push([first.x, first.y, first.z]);
        if (first.distanceToSquared(last) > 1e-4) {
          capPositions.push([last.x, last.y, last.z]);
        }
      }
    }

    const capGeometry = new THREE.SphereGeometry(tubeRadius * 1.15, 10, 10);
    const neonMaterial = new THREE.MeshStandardMaterial({
      color,
      emissive: color,
      emissiveIntensity: 2.4,
      roughness: 0.18,
      metalness: 0.1,
      toneMapped: false,
    });

    const boundsWidth = Math.max(totalWidth, 0.6) + 0.56;
    const boundsHeight = GLYPH_HEIGHT + 0.46;
    const backingRes = backing ? buildBackingResources(boundsWidth, boundsHeight, color) : null;

    const next: NeonResources = {
      tubeGeometries,
      capPositions,
      capGeometry,
      neonMaterial,
      backing: backingRes,
      boundsWidth,
      boundsHeight,
    };

    setResources(next);

    return () => {
      for (const g of next.tubeGeometries) g.dispose();
      next.capGeometry.dispose();
      next.neonMaterial.dispose();
      disposeBackingResources(next.backing);
    };
  }, [text, color, backing]);

  if (!resources) return null;

  return (
    <group position={position} rotation={rotation} scale={scale}>
      {resources.backing && (
        <group>
          <mesh
            geometry={resources.backing.plateGeometry}
            material={resources.backing.plateMaterial}
            receiveShadow
          />
          <mesh
            geometry={resources.backing.frameGeometry}
            material={resources.backing.frameMaterial}
          />
        </group>
      )}

      {resources.tubeGeometries.map((geo, idx) => (
        <mesh key={`tube-${idx}`} geometry={geo} material={resources.neonMaterial} />
      ))}

      {resources.capPositions.map((pos, idx) => (
        <mesh
          key={`cap-${idx}`}
          position={pos}
          geometry={resources.capGeometry}
          material={resources.neonMaterial}
        />
      ))}

      <pointLight
        color={color}
        intensity={0.75}
        distance={Math.max(4, resources.boundsWidth * 1.5) * scale}
        decay={2}
        position={[0, 0, 0.35]}
      />
    </group>
  );
}

// ── SvgLogo3D ────────────────────────────────────────────────────────────────

interface SvgResources {
  geometries: THREE.ExtrudeGeometry[];
  material: THREE.MeshStandardMaterial;
  normScale: number;
  backing: BackingResources | null;
}

export function SvgLogo3D({
  svgMarkup,
  color = '#38bdf8',
  scale = 1,
  position,
  rotation,
  backing = true,
  fallbackText = 'LOGO',
}: SvgLogo3DProps) {
  const [resources, setResources] = useState<SvgResources | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);

    if (!svgMarkup || !svgMarkup.trim()) {
      setResources(null);
      setFailed(true);
      return;
    }

    let built: SvgResources | null = null;

    try {
      const loader = new SVGLoader();
      const svgData = loader.parse(svgMarkup);

      const shapes: THREE.Shape[] = [];
      for (const path of svgData.paths) {
        const style = path.userData?.style as { fill?: string } | undefined;
        if (style?.fill === 'none') continue;
        const pathShapes = path.toShapes();
        for (const s of pathShapes) {
          shapes.push(s);
        }
      }

      if (shapes.length === 0) {
        setResources(null);
        setFailed(true);
        return;
      }

      // Measure 2D bounds first so extrusion depth & bevels are proportional to SVG units.
      const box2 = new THREE.Box2();
      for (const shape of shapes) {
        for (const pt of shape.getPoints(12)) {
          box2.expandByPoint(pt);
        }
      }

      const size2 = new THREE.Vector2();
      box2.getSize(size2);
      const maxDim = Math.max(size2.x, size2.y, 1e-4);
      const normScale = 1 / maxDim;
      const depth = maxDim * 0.14;
      const bevelSize = maxDim * 0.015;
      const bevelThickness = maxDim * 0.02;

      const geometries: THREE.ExtrudeGeometry[] = [];
      const fullBox = new THREE.Box3();

      for (const shape of shapes) {
        const geo = new THREE.ExtrudeGeometry(shape, {
          depth,
          bevelEnabled: true,
          bevelThickness,
          bevelSize,
          bevelSegments: 2,
          curveSegments: 12,
        });
        geo.computeBoundingBox();
        if (geo.boundingBox) {
          fullBox.union(geo.boundingBox);
        }
        geometries.push(geo);
      }

      const center = new THREE.Vector3();
      fullBox.getCenter(center);
      for (const geo of geometries) {
        geo.translate(-center.x, -center.y, -center.z);
      }

      const boxSize = new THREE.Vector3();
      fullBox.getSize(boxSize);
      const normWidth = boxSize.x * normScale;
      const normHeight = boxSize.y * normScale;

      const material = new THREE.MeshStandardMaterial({
        color,
        emissive: color,
        emissiveIntensity: 0.45,
        roughness: 0.25,
        metalness: 0.65,
      });

      const backingRes = backing
        ? buildBackingResources(Math.max(normWidth, 0.5) + 0.36, Math.max(normHeight, 0.5) + 0.36, color)
        : null;

      built = {
        geometries,
        material,
        normScale,
        backing: backingRes,
      };
      setResources(built);
    } catch {
      setResources(null);
      setFailed(true);
    }

    return () => {
      if (!built) return;
      for (const g of built.geometries) g.dispose();
      built.material.dispose();
      disposeBackingResources(built.backing);
    };
  }, [svgMarkup, color, backing]);

  if (failed) {
    return (
      <NeonTextSign
        text={fallbackText}
        color={color}
        scale={scale}
        position={position}
        rotation={rotation}
        backing={backing}
      />
    );
  }

  if (!resources) return null;

  return (
    <group position={position} rotation={rotation} scale={scale}>
      {resources.backing && (
        <group>
          <mesh
            geometry={resources.backing.plateGeometry}
            material={resources.backing.plateMaterial}
            receiveShadow
          />
          <mesh
            geometry={resources.backing.frameGeometry}
            material={resources.backing.frameMaterial}
          />
        </group>
      )}

      {/* Flip Y for WebGL coordinate space and normalize to unit scale */}
      <group scale={[resources.normScale, -resources.normScale, resources.normScale]}>
        {resources.geometries.map((geo, idx) => (
          <mesh
            key={`svg-shape-${idx}`}
            geometry={geo}
            material={resources.material}
            castShadow
            receiveShadow
          />
        ))}
      </group>

      <pointLight
        color={color}
        intensity={0.55}
        distance={3.5 * scale}
        decay={2}
        position={[0, 0, 0.35]}
      />
    </group>
  );
}

// ── Unified Logo3D Component ─────────────────────────────────────────────────

export function Logo3D({
  text,
  svgMarkup,
  color = '#38bdf8',
  scale = 1,
  position,
  rotation,
  variant = 'neon',
  backing = true,
}: Logo3DProps) {
  const hasSvg = Boolean(svgMarkup && svgMarkup.trim().length > 0);

  if (hasSvg || (variant === 'extruded' && svgMarkup !== undefined)) {
    return (
      <SvgLogo3D
        svgMarkup={svgMarkup ?? ''}
        color={color}
        scale={scale}
        position={position}
        rotation={rotation}
        backing={backing}
        fallbackText={text ?? 'LOGO'}
      />
    );
  }

  return (
    <NeonTextSign
      text={text ?? 'LOGO'}
      color={color}
      scale={scale}
      position={position}
      rotation={rotation}
      backing={backing}
    />
  );
}
