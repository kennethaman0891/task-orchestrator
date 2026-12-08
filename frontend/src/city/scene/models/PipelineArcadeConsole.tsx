import { useMemo } from 'react';
import { usePropInteraction, usePropScreenTexture, type InteriorPropProps } from './types';

export function PipelineArcadeConsole({ obj, accentColor, onInspect }: InteriorPropProps) {
  const { hovered, groupProps } = usePropInteraction(obj, onInspect);

  const lines = useMemo(() => {
    if (obj.commits?.length) return obj.commits;
    if (obj.codeLines1?.length) return obj.codeLines1;
    return [
      '✓ build:frontend   2.1s  [PASS]',
      '✓ test:unit        4.8s  [PASS]',
      '✓ lint:strict      1.2s  [PASS]',
      '● deploy:staging   running...',
    ];
  }, [obj.commits, obj.codeLines1]);

  const screenTex = usePropScreenTexture(
    obj.title || 'CI/CD PIPELINE',
    lines,
    accentColor,
    obj.status || 'READY',
  );

  const marqueeTex = usePropScreenTexture(
    'BUILD ARCADE // CI-CD',
    [obj.actionLabel || 'PRESS START TO INSPECT PIPELINE'],
    accentColor,
    'INSERT COMMIT',
  );

  const glow = hovered ? 1.9 : 1.25;

  return (
    <group
      position={obj.position}
      rotation={obj.rotation ?? [0, 0, 0]}
      {...groupProps}
    >
      {/* Lower cabinet body */}
      <mesh position={[0, 0.48, 0]} castShadow receiveShadow>
        <boxGeometry args={[0.92, 0.96, 0.72]} />
        <meshStandardMaterial color="#0f172a" roughness={0.42} metalness={0.55} />
      </mesh>

      {/* Upper CRT/LCD housing */}
      <mesh position={[0, 1.38, -0.1]} castShadow>
        <boxGeometry args={[0.92, 0.86, 0.52]} />
        <meshStandardMaterial color="#111827" roughness={0.38} metalness={0.6} />
      </mesh>

      {/* Side neon T-molding trim strips */}
      {[-0.465, 0.465].map((sx, idx) => (
        <mesh key={idx} position={[sx, 1.05, 0.05]}>
          <boxGeometry args={[0.02, 1.85, 0.03]} />
          <meshStandardMaterial
            color={accentColor}
            emissive={accentColor}
            emissiveIntensity={glow}
          />
        </mesh>
      ))}

      {/* Angled glowing screen */}
      <group position={[0, 1.32, 0.14]} rotation={[-0.24, 0, 0]}>
        <mesh>
          <boxGeometry args={[0.8, 0.52, 0.04]} />
          <meshStandardMaterial color="#090d16" roughness={0.3} metalness={0.7} />
        </mesh>
        <mesh position={[0, 0, 0.024]}>
          <planeGeometry args={[0.74, 0.46]} />
          <meshStandardMaterial
            map={screenTex}
            emissive="#ffffff"
            emissiveMap={screenTex}
            emissiveIntensity={hovered ? 1.25 : 0.95}
            roughness={0.18}
          />
        </mesh>
      </group>

      {/* Illuminated marquee header */}
      <group position={[0, 1.9, 0.12]}>
        <mesh castShadow>
          <boxGeometry args={[0.94, 0.24, 0.34]} />
          <meshStandardMaterial color="#0f172a" roughness={0.35} metalness={0.65} />
        </mesh>
        <mesh position={[0, 0, 0.174]}>
          <planeGeometry args={[0.86, 0.18]} />
          <meshStandardMaterial
            map={marqueeTex}
            emissive="#ffffff"
            emissiveMap={marqueeTex}
            emissiveIntensity={glow * 0.9}
          />
        </mesh>
      </group>

      {/* Angled control deck */}
      <group position={[0, 0.97, 0.34]} rotation={[0.14, 0, 0]}>
        <mesh castShadow receiveShadow>
          <boxGeometry args={[0.9, 0.08, 0.36]} />
          <meshStandardMaterial color="#1e293b" roughness={0.35} metalness={0.6} />
        </mesh>

        {/* Arcade joystick */}
        <group position={[-0.22, 0.06, 0]}>
          <mesh>
            <cylinderGeometry args={[0.045, 0.055, 0.02, 16]} />
            <meshStandardMaterial color="#090d16" roughness={0.4} metalness={0.8} />
          </mesh>
          <mesh position={[0, 0.055, 0]}>
            <cylinderGeometry args={[0.012, 0.012, 0.09, 12]} />
            <meshStandardMaterial color="#cbd5e1" roughness={0.2} metalness={0.9} />
          </mesh>
          <mesh position={[0, 0.105, 0]}>
            <sphereGeometry args={[0.032, 16, 16]} />
            <meshStandardMaterial
              color={accentColor}
              emissive={accentColor}
              emissiveIntensity={glow * 0.8}
              roughness={0.25}
            />
          </mesh>
        </group>

        {/* Illuminated arcade buttons */}
        {[
          { x: 0.06, z: -0.03, color: '#34d399' },
          { x: 0.16, z: -0.05, color: accentColor },
          { x: 0.26, z: -0.02, color: '#38bdf8' },
          { x: 0.11, z: 0.06, color: '#f59e0b' },
          { x: 0.22, z: 0.06, color: '#f43f5e' },
        ].map((btn, i) => (
          <mesh key={i} position={[btn.x, 0.05, btn.z]}>
            <cylinderGeometry args={[0.028, 0.032, 0.024, 16]} />
            <meshStandardMaterial
              color={btn.color}
              emissive={btn.color}
              emissiveIntensity={glow}
              roughness={0.25}
            />
          </mesh>
        ))}
      </group>

      {/* Coin door accent */}
      <mesh position={[0, 0.42, 0.365]}>
        <boxGeometry args={[0.32, 0.36, 0.02]} />
        <meshStandardMaterial color="#1e293b" roughness={0.4} metalness={0.75} />
      </mesh>
    </group>
  );
}
