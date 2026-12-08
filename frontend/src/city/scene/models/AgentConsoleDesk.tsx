import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { usePropInteraction, usePropScreenTexture, type InteriorPropProps } from './types';

export function AgentConsoleDesk({ obj, accentColor, onInspect, bots }: InteriorPropProps) {
  const { hovered, groupProps } = usePropInteraction(obj, onInspect);
  const beaconRef = useRef<THREE.Mesh | null>(null);

  const botLines = useMemo(() => {
    if (bots && bots.length > 0) {
      return bots.slice(0, 5).map(
        (b) => `[${b.status.toUpperCase()}] ${b.name} — ${b.currentTask || b.model}`,
      );
    }
    if (obj.endpoints?.length) return obj.endpoints;
    return [
      '[ACTIVE] Orchestrator-01 — routing tasks',
      '[WORKING] CodeGen-Agent — synthesizing TSX',
      '[IDLE] Verifier-Bot — awaiting checks',
    ];
  }, [bots, obj.endpoints]);

  const sideLinesLeft = useMemo(
    () =>
      obj.codeLines1?.length
        ? obj.codeLines1
        : [
            'TELEMETRY // STREAM',
            `Agents online: ${bots?.length ?? 2}`,
            'Latency: 18ms p95',
            'Queue depth: 0',
          ],
    [obj.codeLines1, bots],
  );

  const sideLinesRight = useMemo(
    () =>
      obj.docs?.length
        ? obj.docs
        : [
            'TOOLS // CAPABILITIES',
            '• fs.read / fs.write',
            '• shell.exec',
            '• scene.inspect',
          ],
    [obj.docs],
  );

  const centerTex = usePropScreenTexture(
    obj.title || 'AGENT COMMAND CONSOLE',
    botLines,
    accentColor,
    'HUD // LIVE',
  );
  const leftTex = usePropScreenTexture('TELEMETRY', sideLinesLeft, accentColor, 'SYS');
  const rightTex = usePropScreenTexture('CAPABILITIES', sideLinesRight, accentColor, 'MCP');

  useFrame(({ clock }) => {
    if (!beaconRef.current) return;
    const t = clock.getElapsedTime();
    const mat = beaconRef.current.material as THREE.MeshStandardMaterial;
    const pulse = 1.1 + 0.9 * Math.sin(t * 3.5);
    mat.emissiveIntensity = hovered ? pulse * 1.4 : pulse;
  });

  const glow = hovered ? 1.85 : 1.2;

  return (
    <group
      position={obj.position}
      rotation={obj.rotation ?? [0, 0, 0]}
      {...groupProps}
    >
      {/* Command console base */}
      <mesh position={[0, 0.4, 0]} castShadow receiveShadow>
        <boxGeometry args={[2.0, 0.8, 0.82]} />
        <meshStandardMaterial color="#0f172a" roughness={0.38} metalness={0.68} />
      </mesh>

      {/* Angled console desktop */}
      <mesh position={[0, 0.82, 0.04]} castShadow receiveShadow>
        <boxGeometry args={[2.16, 0.07, 0.9]} />
        <meshStandardMaterial color="#1e293b" roughness={0.32} metalness={0.75} />
      </mesh>

      {/* Front accent edge strip */}
      <mesh position={[0, 0.82, 0.495]}>
        <boxGeometry args={[2.12, 0.025, 0.02]} />
        <meshStandardMaterial
          color={accentColor}
          emissive={accentColor}
          emissiveIntensity={glow}
        />
      </mesh>

      {/* Center primary HUD screen */}
      <group position={[0, 1.24, -0.18]}>
        <mesh castShadow>
          <boxGeometry args={[1.02, 0.58, 0.04]} />
          <meshStandardMaterial color="#090d16" roughness={0.3} metalness={0.78} />
        </mesh>
        <mesh position={[0, 0, 0.024]}>
          <planeGeometry args={[0.96, 0.52]} />
          <meshStandardMaterial
            map={centerTex}
            emissive="#ffffff"
            emissiveMap={centerTex}
            emissiveIntensity={hovered ? 1.2 : 0.92}
          />
        </mesh>
      </group>

      {/* Left wrap-around HUD wing */}
      <group position={[-0.78, 1.22, -0.02]} rotation={[0, 0.46, 0]}>
        <mesh castShadow>
          <boxGeometry args={[0.62, 0.5, 0.036]} />
          <meshStandardMaterial color="#090d16" roughness={0.3} metalness={0.78} />
        </mesh>
        <mesh position={[0, 0, 0.022]}>
          <planeGeometry args={[0.57, 0.45]} />
          <meshStandardMaterial
            map={leftTex}
            emissive="#ffffff"
            emissiveMap={leftTex}
            emissiveIntensity={hovered ? 1.15 : 0.88}
          />
        </mesh>
      </group>

      {/* Right wrap-around HUD wing */}
      <group position={[0.78, 1.22, -0.02]} rotation={[0, -0.46, 0]}>
        <mesh castShadow>
          <boxGeometry args={[0.62, 0.5, 0.036]} />
          <meshStandardMaterial color="#090d16" roughness={0.3} metalness={0.78} />
        </mesh>
        <mesh position={[0, 0, 0.022]}>
          <planeGeometry args={[0.57, 0.45]} />
          <meshStandardMaterial
            map={rightTex}
            emissive="#ffffff"
            emissiveMap={rightTex}
            emissiveIntensity={hovered ? 1.15 : 0.88}
          />
        </mesh>
      </group>

      {/* Glowing status beacon mast */}
      <group position={[0, 1.66, -0.22]}>
        <mesh>
          <cylinderGeometry args={[0.02, 0.028, 0.34, 12]} />
          <meshStandardMaterial color="#334155" roughness={0.3} metalness={0.85} />
        </mesh>
        <mesh ref={beaconRef} position={[0, 0.2, 0]}>
          <sphereGeometry args={[0.06, 16, 16]} />
          <meshStandardMaterial
            color={accentColor}
            emissive={accentColor}
            emissiveIntensity={1.6}
          />
        </mesh>
      </group>
    </group>
  );
}
