import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { usePropInteraction, type InteriorPropProps } from './types';

export function DatabaseRack({ obj, accentColor, onInspect }: InteriorPropProps) {
  const { hovered, groupProps } = usePropInteraction(obj, onInspect);
  const bayLedRefs = useRef<(THREE.Mesh | null)[]>([]);

  const pipeColor = accentColor || '#06b6d4';

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    bayLedRefs.current.forEach((mesh, i) => {
      if (!mesh) return;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      const wave = 0.65 + 0.55 * Math.sin(t * 2.8 - i * 0.55);
      mat.emissiveIntensity = hovered ? wave * 1.5 : wave;
    });
  });

  const boost = hovered ? 1.8 : 1.2;

  return (
    <group
      position={obj.position}
      rotation={obj.rotation ?? [0, 0, 0]}
      {...groupProps}
    >
      {/* Heavy vault base */}
      <mesh position={[0, 0.05, 0]} castShadow receiveShadow>
        <boxGeometry args={[1.08, 0.1, 0.88]} />
        <meshStandardMaterial color="#090d16" roughness={0.45} metalness={0.75} />
      </mesh>

      {/* Main data vault chassis */}
      <mesh position={[0, 1.05, -0.02]} castShadow receiveShadow>
        <boxGeometry args={[0.98, 1.9, 0.78]} />
        <meshStandardMaterial color="#0f172a" roughness={0.35} metalness={0.78} />
      </mesh>

      {/* Top crown cap */}
      <mesh position={[0, 2.02, 0]} castShadow>
        <boxGeometry args={[1.06, 0.08, 0.86]} />
        <meshStandardMaterial color="#1e293b" roughness={0.3} metalness={0.82} />
      </mesh>

      {/* Vertical cyan/accent light pipes flanking the drive bays */}
      {[-0.45, 0.45].map((px, idx) => (
        <mesh key={idx} position={[px, 1.05, 0.38]}>
          <cylinderGeometry args={[0.022, 0.022, 1.82, 12]} />
          <meshStandardMaterial
            color={pipeColor}
            emissive={pipeColor}
            emissiveIntensity={boost * 1.5}
            roughness={0.15}
          />
        </mesh>
      ))}

      {/* Multi-tier hot-swap drive bays (6 tiers x 2 columns) */}
      {[0.3, 0.58, 0.86, 1.14, 1.42, 1.7].map((y, row) => (
        <group key={row} position={[0, y, 0.36]}>
          {/* Tier divider */}
          <mesh position={[0, -0.11, -0.02]}>
            <boxGeometry args={[0.84, 0.025, 0.1]} />
            <meshStandardMaterial color="#1e293b" roughness={0.3} metalness={0.85} />
          </mesh>

          {[-0.2, 0.2].map((bx, col) => {
            const idx = row * 2 + col;
            return (
              <group key={col} position={[bx, 0, 0]}>
                <mesh castShadow>
                  <boxGeometry args={[0.36, 0.16, 0.06]} />
                  <meshStandardMaterial color="#1e293b" roughness={0.4} metalness={0.68} />
                </mesh>
                {/* Drive handle latch */}
                <mesh position={[0.12, 0, 0.036]}>
                  <boxGeometry args={[0.04, 0.09, 0.014]} />
                  <meshStandardMaterial color="#334155" roughness={0.3} metalness={0.85} />
                </mesh>
                {/* Glowing activity bar */}
                <mesh
                  ref={(el) => {
                    bayLedRefs.current[idx] = el;
                  }}
                  position={[-0.08, 0, 0.034]}
                >
                  <boxGeometry args={[0.16, 0.022, 0.012]} />
                  <meshStandardMaterial
                    color={pipeColor}
                    emissive={pipeColor}
                    emissiveIntensity={1.2}
                  />
                </mesh>
              </group>
            );
          })}
        </group>
      ))}
    </group>
  );
}
