import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { usePropInteraction, usePropScreenTexture, type InteriorPropProps } from './types';

export function BlueprintHoloTable({ obj, accentColor, onInspect }: InteriorPropProps) {
  const { hovered, groupProps } = usePropInteraction(obj, onInspect);
  const holoGroupRef = useRef<THREE.Group | null>(null);
  const ringRef = useRef<THREE.Mesh | null>(null);

  const lines = useMemo(() => {
    if (obj.docs?.length) return obj.docs;
    if (obj.codeLines1?.length) return obj.codeLines1;
    return [
      'ARCH // SYSTEM TOPOLOGY',
      '• Layer 01: Edge Gateway & Auth',
      '• Layer 02: Reactive 3D Scene Graph',
      '• Layer 03: Distributed State Store',
    ];
  }, [obj.docs, obj.codeLines1]);

  const tableTex = usePropScreenTexture(
    obj.title || 'BLUEPRINT HOLO-TABLE',
    lines,
    accentColor,
    '3D SCHEMATIC',
  );

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    if (holoGroupRef.current) {
      holoGroupRef.current.rotation.y = t * 0.45;
      holoGroupRef.current.position.y = 1.24 + Math.sin(t * 1.6) * 0.04;
    }
    if (ringRef.current) {
      ringRef.current.rotation.z = -t * 0.6;
    }
  });

  const glow = hovered ? 1.9 : 1.3;

  return (
    <group
      position={obj.position}
      rotation={obj.rotation ?? [0, 0, 0]}
      {...groupProps}
    >
      {/* Pedestal base */}
      <mesh position={[0, 0.06, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[0.62, 0.72, 0.12, 24]} />
        <meshStandardMaterial color="#0f172a" roughness={0.35} metalness={0.8} />
      </mesh>
      <mesh position={[0, 0.44, 0]} castShadow>
        <cylinderGeometry args={[0.26, 0.36, 0.7, 16]} />
        <meshStandardMaterial color="#1e293b" roughness={0.3} metalness={0.82} />
      </mesh>

      {/* Holo-table top chassis */}
      <mesh position={[0, 0.82, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.68, 0.1, 1.18]} />
        <meshStandardMaterial color="#0f172a" roughness={0.32} metalness={0.78} />
      </mesh>

      {/* Glowing perimeter rim */}
      <mesh position={[0, 0.82, 0]}>
        <boxGeometry args={[1.72, 0.03, 1.22]} />
        <meshStandardMaterial
          color={accentColor}
          emissive={accentColor}
          emissiveIntensity={glow}
        />
      </mesh>

      {/* Glowing blueprint grid surface */}
      <mesh position={[0, 0.875, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[1.52, 1.02]} />
        <meshStandardMaterial
          map={tableTex}
          emissive="#ffffff"
          emissiveMap={tableTex}
          emissiveIntensity={hovered ? 1.2 : 0.9}
          roughness={0.2}
        />
      </mesh>

      {/* Floating wireframe/translucent 3D holographic structure */}
      <group ref={holoGroupRef} position={[0, 1.24, 0]}>
        {/* Outer wireframe architectural shell */}
        <mesh>
          <octahedronGeometry args={[0.28, 0]} />
          <meshStandardMaterial
            color={accentColor}
            emissive={accentColor}
            emissiveIntensity={glow * 1.3}
            wireframe
          />
        </mesh>

        {/* Translucent inner core */}
        <mesh>
          <boxGeometry args={[0.2, 0.24, 0.2]} />
          <meshPhysicalMaterial
            color={accentColor}
            emissive={accentColor}
            emissiveIntensity={0.6}
            transparent
            opacity={0.35}
            roughness={0.1}
          />
        </mesh>

        {/* Orbiting holographic ring */}
        <mesh ref={ringRef} rotation={[Math.PI / 2.6, 0, 0]}>
          <torusGeometry args={[0.38, 0.01, 8, 40]} />
          <meshStandardMaterial
            color="#38bdf8"
            emissive="#38bdf8"
            emissiveIntensity={glow * 1.2}
          />
        </mesh>
      </group>
    </group>
  );
}
