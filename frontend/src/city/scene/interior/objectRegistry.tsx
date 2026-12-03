import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { Html } from '@react-three/drei';
import type { AgentBot, FloorPlanObject, FloorPlanObjectType } from '@/city/types';
import { AgentBots } from '../Bots';
import {
  AgentConsoleDesk,
  BlueprintHoloTable,
  ComponentGalleryPedestal,
  CurvedWorkstation,
  DatabaseRack,
  GlassServerPod,
  LoungeDrinksBar,
  PipelineArcadeConsole,
  usePropInteraction,
} from '../models';

export interface FloorPlanRenderContext {
  accentColor: string;
  fittedWidth: number;
  fittedDepth: number;
  onInspect: (obj: FloorPlanObject) => void;
  devAgents?: AgentBot[];
  loungeAgents?: AgentBot[];
  previewMaterial?: THREE.MeshStandardMaterial;
  bezelMaterial?: THREE.MeshStandardMaterial;
  frameMaterial?: THREE.MeshStandardMaterial;
  coveGlowMaterial?: THREE.MeshStandardMaterial;
  ledGreenMaterial?: THREE.MeshStandardMaterial;
  legMaterial?: THREE.MeshStandardMaterial;
}

/**
 * Clamps and normalizes a FloorPlanObject's [x, y, z] position so it stays
 * safely inside the room walls and clear of the rear-left elevator bay and
 * center-back telemetry wall.
 */
export function clampToRoomBounds(
  pos: [number, number, number] | undefined,
  fittedWidth: number,
  fittedDepth: number,
): [number, number, number] {
  const rawX = pos?.[0] ?? 0;
  const rawY = pos?.[1] ?? 0.14;
  const rawZ = pos?.[2] ?? 0;

  const marginX = Math.min(1.25, Math.max(0.85, fittedWidth * 0.16));
  const marginZ = Math.min(1.25, Math.max(0.85, fittedDepth * 0.16));
  const maxX = Math.max(0.8, fittedWidth / 2 - marginX);
  const maxZ = Math.max(0.8, fittedDepth / 2 - marginZ);

  let x = Math.max(-maxX, Math.min(maxX, rawX));
  let z = Math.max(-maxZ, Math.min(maxZ, rawZ));

  // All 9 interior props have their base at local y = 0; normalize elevated
  // coordinates (e.g. legacy y = 1.2 on blueprint_board) onto the floor slab.
  const y = rawY > 0.35 ? 0.14 : Math.max(0.13, Math.min(0.22, rawY));

  // Keep clear of the rear-left elevator bay (x < -width * 0.22, z < -depth * 0.24)
  if (x < -fittedWidth * 0.2 && z < -fittedDepth * 0.24) {
    z = Math.max(z, -fittedDepth * 0.22);
  }

  // Keep a clear viewing corridor in front of the center-back telemetry wall
  if (Math.abs(x - fittedWidth * 0.05) < 1.75 && z < -fittedDepth * 0.28) {
    z = Math.max(z, -fittedDepth * 0.26);
  }

  return [x, y, z];
}

interface PreviewBillboardStandProps {
  obj: FloorPlanObject;
  accentColor: string;
  onInspect: (obj: FloorPlanObject) => void;
  previewMaterial?: THREE.MeshStandardMaterial;
  bezelMaterial?: THREE.MeshStandardMaterial;
  frameMaterial?: THREE.MeshStandardMaterial;
  coveGlowMaterial?: THREE.MeshStandardMaterial;
  ledGreenMaterial?: THREE.MeshStandardMaterial;
  legMaterial?: THREE.MeshStandardMaterial;
}

function PreviewBillboardStand({
  obj,
  accentColor,
  onInspect,
  previewMaterial,
  bezelMaterial,
  frameMaterial,
  coveGlowMaterial,
  ledGreenMaterial,
  legMaterial,
}: PreviewBillboardStandProps) {
  const { hovered, groupProps } = usePropInteraction(obj, onInspect);

  const fallbackMats = useMemo(() => {
    return {
      frame: new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.35, metalness: 0.75 }),
      bezel: new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.3, metalness: 0.8 }),
      cove: new THREE.MeshStandardMaterial({
        color: accentColor,
        emissive: accentColor,
        emissiveIntensity: 1.4,
      }),
      ledGreen: new THREE.MeshStandardMaterial({
        color: '#22c55e',
        emissive: '#22c55e',
        emissiveIntensity: 2.0,
      }),
      leg: new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.35, metalness: 0.8 }),
      screen: new THREE.MeshStandardMaterial({
        color: '#0b1120',
        emissive: accentColor,
        emissiveIntensity: 0.35,
      }),
    };
  }, [accentColor]);

  useEffect(() => {
    return () => {
      Object.values(fallbackMats).forEach((m) => m.dispose());
    };
  }, [fallbackMats]);

  const rimMat = hovered
    ? ledGreenMaterial || fallbackMats.ledGreen
    : coveGlowMaterial || fallbackMats.cove;

  return (
    <group {...groupProps}>
      {/* Heavy Architectural Floor Base Plate */}
      <mesh position={[0, 0.015, -0.06]} material={frameMaterial || fallbackMats.frame} receiveShadow>
        <boxGeometry args={[1.3, 0.03, 0.46]} />
      </mesh>
      {/* Dual Rear Support Columns */}
      {[-0.45, 0.45].map((px) => (
        <mesh
          key={`stand-col-${px}`}
          position={[px, 0.36, -0.08]}
          material={legMaterial || fallbackMats.leg}
          castShadow
        >
          <cylinderGeometry args={[0.032, 0.038, 0.68, 12]} />
        </mesh>
      ))}
      {/* Ultra-Thin Metallic Display Frame */}
      <mesh position={[0, 1.24, 0]} material={bezelMaterial || fallbackMats.bezel} castShadow>
        <boxGeometry args={[2.32, 1.28, 0.05]} />
      </mesh>
      {/* Subtle Glowing Rim */}
      <mesh position={[0, 1.24, -0.01]} material={rimMat}>
        <boxGeometry args={[2.36, 1.32, 0.025]} />
      </mesh>
      {/* Live High-DPI Application & Terminal Viewport Display */}
      <mesh position={[0, 1.24, 0.03]} material={previewMaterial || fallbackMats.screen}>
        <planeGeometry args={[2.22, 1.18]} />
      </mesh>
    </group>
  );
}

/**
 * Renders any of the 9 FloorPlanObjectType entries at its clamped room position,
 * attaching live AgentBots where appropriate and wiring ObjectInspectorModal clicks.
 */
export function renderFloorPlanObject(obj: FloorPlanObject, ctx: FloorPlanRenderContext) {
  return <FloorPlanObjectRenderer key={obj.id} obj={obj} ctx={ctx} />;
}

export function FloorPlanObjectRenderer({
  obj,
  ctx,
}: {
  obj: FloorPlanObject;
  ctx: FloorPlanRenderContext;
}) {
  const [hovered, setHovered] = useState(false);

  const clampedPos = useMemo(
    () => clampToRoomBounds(obj.position, ctx.fittedWidth, ctx.fittedDepth),
    [obj.position, ctx.fittedWidth, ctx.fittedDepth],
  );

  // Child models read obj.position/obj.rotation; zero them out here because
  // the outer <group> applies clampedPos and obj.rotation once for both the
  // model and any attached AgentBots or hover badge.
  const localObj = useMemo<FloorPlanObject>(
    () => ({ ...obj, position: [0, 0, 0], rotation: [0, 0, 0] }),
    [obj],
  );

  const handleInspect = useMemo(() => () => ctx.onInspect(obj), [ctx, obj]);

  const rotation: [number, number, number] = obj.rotation ?? [
    0,
    obj.type === 'preview_billboard' ? -0.38 : 0,
    0,
  ];

  const devBots = ctx.devAgents ?? [];
  const loungeBots = ctx.loungeAgents ?? [];

  const renderPropByType = (type: FloorPlanObjectType) => {
    switch (type) {
      case 'workstation':
        return (
          <>
            <CurvedWorkstation
              obj={localObj}
              accentColor={ctx.accentColor}
              onInspect={handleInspect}
            />
            {devBots.length > 0 && (
              <group position={[0, 0.18, 0.62]}>
                <AgentBots bots={devBots} small />
              </group>
            )}
          </>
        );

      case 'server_pod':
        return (
          <GlassServerPod
            obj={localObj}
            accentColor={ctx.accentColor}
            onInspect={handleInspect}
          />
        );

      case 'database_pod':
        return (
          <DatabaseRack
            obj={localObj}
            accentColor={ctx.accentColor}
            onInspect={handleInspect}
          />
        );

      case 'preview_billboard':
        return (
          <PreviewBillboardStand
            obj={localObj}
            accentColor={ctx.accentColor}
            onInspect={handleInspect}
            previewMaterial={ctx.previewMaterial}
            bezelMaterial={ctx.bezelMaterial}
            frameMaterial={ctx.frameMaterial}
            coveGlowMaterial={ctx.coveGlowMaterial}
            ledGreenMaterial={ctx.ledGreenMaterial}
            legMaterial={ctx.legMaterial}
          />
        );

      case 'component_gallery':
        return (
          <ComponentGalleryPedestal
            obj={localObj}
            accentColor={ctx.accentColor}
            onInspect={handleInspect}
          />
        );

      case 'agent_console':
        return (
          <>
            <AgentConsoleDesk
              obj={localObj}
              accentColor={ctx.accentColor}
              onInspect={handleInspect}
              bots={devBots}
            />
            {devBots.length > 0 && (
              <group position={[0, 0.18, 0.72]}>
                <AgentBots bots={devBots} small />
              </group>
            )}
          </>
        );

      case 'pipeline_station':
        return (
          <PipelineArcadeConsole
            obj={localObj}
            accentColor={ctx.accentColor}
            onInspect={handleInspect}
          />
        );

      case 'blueprint_board':
        return (
          <BlueprintHoloTable
            obj={localObj}
            accentColor={ctx.accentColor}
            onInspect={handleInspect}
          />
        );

      case 'lounge':
        return (
          <>
            <LoungeDrinksBar
              obj={localObj}
              accentColor={ctx.accentColor}
              onInspect={handleInspect}
            />
            {loungeBots.length > 0 && (
              <group position={[-0.2, 0.24, 0.15]}>
                <AgentBots bots={loungeBots} small />
              </group>
            )}
          </>
        );
    }
  };

  return (
    <group
      position={clampedPos}
      rotation={rotation}
      onPointerOver={(e) => {
        e.stopPropagation();
        setHovered(true);
      }}
      onPointerOut={(e) => {
        e.stopPropagation();
        setHovered(false);
      }}
    >
      {renderPropByType(obj.type)}

      {hovered && (
        <Html position={[0, 1.95, 0]} center distanceFactor={10} style={{ pointerEvents: 'none' }}>
          <div
            style={{
              background: 'rgba(9, 13, 22, 0.95)',
              border: `1px solid ${ctx.accentColor}`,
              borderRadius: 8,
              padding: '4px 10px',
              color: '#f8fafc',
              fontSize: 11,
              fontWeight: 700,
              whiteSpace: 'nowrap',
              boxShadow: '0 6px 20px rgba(0,0,0,0.6)',
            }}
          >
            {obj.title}
            {obj.actionLabel ? ` · ${obj.actionLabel}` : ''}
          </div>
        </Html>
      )}
    </group>
  );
}
