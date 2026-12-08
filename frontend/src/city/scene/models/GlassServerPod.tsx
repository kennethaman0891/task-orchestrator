import { useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { usePropInteraction, type InteriorPropProps } from './types';

export function GlassServerPod({ obj, accentColor, onInspect }: InteriorPropProps) {
  const { hovered, groupProps } = usePropInteraction(obj, onInspect);
  const ledRefs = useRef<(THREE.Mesh | null)[]>([]);
  const ringRefs = useRef<(THREE.Mesh | null)[]>([]);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    ledRefs.current.forEach((mesh, i) => {
      if (!mesh) return;
      const mat = mesh.material as THREE.MeshStandardMaterial;
      const pulse = Math.sin(t * (3.2 + i * 0.9) + i * 1.3) > 0.15 ? 2.2 : 0.25;
      mat.emissiveIntensity = hovered ? pulse * 1.4 : pulse;
    });
    ringRefs.current.forEach((mesh, i) => {
      if (!mesh) return;
      mesh.rotation.z = t * (1.2 + i * 0.4);
    });
  });

  const baseEmissive = hovered ? 2.0 : 1.25;

  return (
    <group
      position={obj.position}
      rotation={obj.rotation ?? [0, 0, 0]}
      {...groupProps}
    >
      {/* Heavy rubberized plinth */}
      <mesh position={[0, 0.04, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.88, 0.08, 0.94]} />
        <meshStandardMaterial color="#090d16" roughness={0.5} metalness={0.6} />
      </mesh>

      {/* Main anodized dark tower back & top/bottom frame */}
      <mesh position={[0, 1.0, -0.22]} castShadow receiveShadow>
        <boxGeometry args={[0.82, 1.84, 0.46]} />
        <meshStandardMaterial color="#0f172a" roughness={0.35} metalness={0.75} />
      </mesh>
      <mesh position={[0, 1.9, 0.02]} castShadow>
        <boxGeometry args={[0.82, 0.06, 0.88]} />
        <meshStandardMaterial color="#111827" roughness={0.3} metalness={0.8} />
      </mesh>

      {/* Corner structural pillars */}
      {[
        [-0.38, 0.42],
        [0.38, 0.42],
      ].map(([px, pz], idx) => (
        <mesh key={idx} position={[px, 0.98, pz]} castShadow>
          <boxGeometry args={[0.05, 1.84, 0.05]} />
          <meshStandardMaterial color="#1e293b" roughness={0.28} metalness={0.85} />
        </mesh>
      ))}

      {/* Internal blade rack & GPU compute modules */}
      {[0.38, 0.68, 0.98, 1.28, 1.58].map((y, idx) => (
        <group key={idx} position={[0, y, 0.02]}>
          <mesh>
            <boxGeometry args={[0.66, 0.16, 0.56]} />
            <meshStandardMaterial color="#1e293b" roughness={0.4} metalness={0.7} />
          </mesh>
          {/* Blinking front status LED */}
          <mesh
            ref={(el) => {
              ledRefs.current[idx] = el;
            }}
            position={[0.26, 0, 0.285]}
          >
            <boxGeometry args={[0.05, 0.025, 0.015]} />
            <meshStandardMaterial
              color={idx % 2 === 0 ? accentColor : '#34d399'}
              emissive={idx % 2 === 0 ? accentColor : '#34d399'}
              emissiveIntensity={1.6}
            />
          </mesh>
        </group>
      ))}

      {/* Glowing internal RGB cooling rings */}
      {[0.54, 1.0, 1.46].map((y, idx) => (
        <group key={idx} position={[0, y, 0.34]}>
          <mesh
            ref={(el) => {
              ringRefs.current[idx] = el;
            }}
          >
            <torusGeometry args={[0.16, 0.018, 12, 32]} />
            <meshStandardMaterial
              color={accentColor}
              emissive={accentColor}
              emissiveIntensity={baseEmissive * 1.4}
            />
          </mesh>
          <mesh>
            <cylinderGeometry args={[0.045, 0.045, 0.03, 16]} />
            <meshStandardMaterial color="#0f172a" roughness={0.2} metalness={0.9} />
          </mesh>
        </group>
      ))}

      {/* Tempered glass front panel */}
      <mesh position={[0, 0.98, 0.44]}>
        <boxGeometry args={[0.74, 1.78, 0.02]} />
        <meshPhysicalMaterial
          color="#bae6fd"
          transparent
          opacity={0.22}
          roughness={0.06}
          metalness={0.12}
          reflectivity={0.9}
        />
      </mesh>

      {/* Tempered glass left & right side panels */}
      {[-0.4, 0.4].map((sx, idx) => (
        <mesh key={idx} position={[sx, 0.98, 0.18]}>
          <boxGeometry args={[0.02, 1.76, 0.48]} />
          <meshPhysicalMaterial
            color="#bae6fd"
            transparent
            opacity={0.18}
            roughness={0.08}
            metalness={0.1}
          />
        </mesh>
      ))}
    </group>
  );
}
