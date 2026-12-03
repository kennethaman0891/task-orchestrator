import { useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { usePropInteraction, usePropScreenTexture, type InteriorPropProps } from './types';

export function ComponentGalleryPedestal({ obj, accentColor, onInspect }: InteriorPropProps) {
  const { hovered, groupProps } = usePropInteraction(obj, onInspect);
  const cardRef = useRef<THREE.Group | null>(null);

  const lines = useMemo(() => {
    if (obj.preview?.length) return obj.preview;
    if (obj.docs?.length) return obj.docs;
    return [
      '<GlassCard variant="elevated">',
      '  <MetricBadge status="live" />',
      '  <ActionButton glow />',
      '</GlassCard>',
    ];
  }, [obj.preview, obj.docs]);

  const cardTex = usePropScreenTexture(
    obj.title || 'COMPONENT GALLERY',
    lines,
    accentColor,
    'UI KIT',
  );

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    if (cardRef.current) {
      cardRef.current.position.y = 1.34 + Math.sin(t * 1.8) * 0.035;
      cardRef.current.rotation.y = Math.sin(t * 0.6) * 0.14;
    }
  });

  const glow = hovered ? 1.85 : 1.2;

  return (
    <group
      position={obj.position}
      rotation={obj.rotation ?? [0, 0, 0]}
      {...groupProps}
    >
      {/* Stepped showcase plinth */}
      <mesh position={[0, 0.06, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.08, 0.12, 0.88]} />
        <meshStandardMaterial color="#0f172a" roughness={0.35} metalness={0.7} />
      </mesh>
      <mesh position={[0, 0.48, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.92, 0.72, 0.72]} />
        <meshStandardMaterial color="#1e293b" roughness={0.35} metalness={0.6} />
      </mesh>

      {/* Illuminated plinth top ring */}
      <mesh position={[0, 0.855, 0]}>
        <boxGeometry args={[0.94, 0.03, 0.74]} />
        <meshStandardMaterial
          color={accentColor}
          emissive={accentColor}
          emissiveIntensity={glow}
        />
      </mesh>

      {/* Glass vitrine corner posts */}
      {[
        [-0.42, -0.32],
        [0.42, -0.32],
        [-0.42, 0.32],
        [0.42, 0.32],
      ].map(([px, pz], idx) => (
        <mesh key={idx} position={[px, 1.34, pz]}>
          <boxGeometry args={[0.025, 0.94, 0.025]} />
          <meshStandardMaterial color="#334155" roughness={0.25} metalness={0.85} />
        </mesh>
      ))}

      {/* Top frame cap */}
      <mesh position={[0, 1.82, 0]}>
        <boxGeometry args={[0.9, 0.04, 0.7]} />
        <meshStandardMaterial color="#0f172a" roughness={0.3} metalness={0.8} />
      </mesh>

      {/* Glass enclosure */}
      <mesh position={[0, 1.34, 0]}>
        <boxGeometry args={[0.84, 0.92, 0.64]} />
        <meshPhysicalMaterial
          color="#e0f2fe"
          transparent
          opacity={0.16}
          roughness={0.05}
          metalness={0.1}
        />
      </mesh>

      {/* Floating UI/component card preview inside vitrine */}
      <group ref={cardRef} position={[0, 1.34, 0]}>
        <mesh castShadow>
          <boxGeometry args={[0.68, 0.42, 0.024]} />
          <meshStandardMaterial color="#090d16" roughness={0.25} metalness={0.75} />
        </mesh>
        <mesh position={[0, 0, 0.015]}>
          <planeGeometry args={[0.64, 0.38]} />
          <meshStandardMaterial
            map={cardTex}
            emissive="#ffffff"
            emissiveMap={cardTex}
            emissiveIntensity={hovered ? 1.25 : 0.95}
          />
        </mesh>
        <mesh position={[0, 0, -0.015]} rotation={[0, Math.PI, 0]}>
          <planeGeometry args={[0.64, 0.38]} />
          <meshStandardMaterial
            map={cardTex}
            emissive="#ffffff"
            emissiveMap={cardTex}
            emissiveIntensity={0.7}
          />
        </mesh>
      </group>
    </group>
  );
}
