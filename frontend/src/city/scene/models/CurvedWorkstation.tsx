import { useMemo } from 'react';
import { usePropInteraction, usePropScreenTexture, type InteriorPropProps } from './types';

export function CurvedWorkstation({ obj, accentColor, onInspect }: InteriorPropProps) {
  const { hovered, groupProps } = usePropInteraction(obj, onInspect);

  const lines1 = useMemo(
    () =>
      obj.codeLines1?.length
        ? obj.codeLines1
        : [
            `// ${obj.file || 'src/index.ts'}`,
            'export async function renderScene() {',
            '  const state = await loadWorkspace();',
            '  return hydrateCanvas(state);',
            '}',
          ],
    [obj.codeLines1, obj.file],
  );

  const lines2 = useMemo(
    () =>
      obj.codeLines2?.length
        ? obj.codeLines2
        : [
            `// ${obj.file2 || 'src/tests/unit.spec.ts'}`,
            'describe("workstation", () => {',
            '  it("renders 60fps", () => expect(ok).toBe(true));',
            '});',
          ],
    [obj.codeLines2, obj.file2],
  );

  const screen1Tex = usePropScreenTexture(
    obj.file || obj.title,
    lines1,
    accentColor,
    obj.status || 'ACTIVE',
  );
  const screen2Tex = usePropScreenTexture(
    obj.file2 || 'Console / Output',
    lines2,
    accentColor,
    'LIVE',
  );

  const emissiveBoost = hovered ? 1.8 : 1.1;

  return (
    <group
      position={obj.position}
      rotation={obj.rotation ?? [0, 0, 0]}
      {...groupProps}
    >
      {/* Walnut studio desktop */}
      <mesh position={[0, 0.76, 0]} castShadow receiveShadow>
        <boxGeometry args={[2.1, 0.06, 0.95]} />
        <meshStandardMaterial color="#4a3020" roughness={0.45} metalness={0.08} />
      </mesh>

      {/* Beveled dark front trim */}
      <mesh position={[0, 0.75, 0.48]}>
        <boxGeometry args={[2.1, 0.04, 0.02]} />
        <meshStandardMaterial color="#181c24" roughness={0.35} metalness={0.6} />
      </mesh>

      {/* RGB underglow strip along back & side edges */}
      <mesh position={[0, 0.725, -0.45]}>
        <boxGeometry args={[2.02, 0.022, 0.025]} />
        <meshStandardMaterial
          color={accentColor}
          emissive={accentColor}
          emissiveIntensity={emissiveBoost * 1.4}
        />
      </mesh>
      <mesh position={[-1.02, 0.725, 0]}>
        <boxGeometry args={[0.025, 0.022, 0.88]} />
        <meshStandardMaterial
          color={accentColor}
          emissive={accentColor}
          emissiveIntensity={emissiveBoost}
        />
      </mesh>
      <mesh position={[1.02, 0.725, 0]}>
        <boxGeometry args={[0.025, 0.022, 0.88]} />
        <meshStandardMaterial
          color={accentColor}
          emissive={accentColor}
          emissiveIntensity={emissiveBoost}
        />
      </mesh>

      {/* Matte steel A-frame legs & crossbar */}
      {[-0.94, 0.94].map((x, i) => (
        <group key={i} position={[x, 0, 0]}>
          <mesh position={[0, 0.37, 0.32]} castShadow>
            <boxGeometry args={[0.06, 0.74, 0.06]} />
            <meshStandardMaterial color="#161b22" roughness={0.3} metalness={0.8} />
          </mesh>
          <mesh position={[0, 0.37, -0.32]} castShadow>
            <boxGeometry args={[0.06, 0.74, 0.06]} />
            <meshStandardMaterial color="#161b22" roughness={0.3} metalness={0.8} />
          </mesh>
          <mesh position={[0, 0.03, 0]}>
            <boxGeometry args={[0.07, 0.04, 0.76]} />
            <meshStandardMaterial color="#161b22" roughness={0.3} metalness={0.8} />
          </mesh>
        </group>
      ))}
      <mesh position={[0, 0.25, -0.32]}>
        <boxGeometry args={[1.88, 0.05, 0.04]} />
        <meshStandardMaterial color="#1e293b" roughness={0.35} metalness={0.75} />
      </mesh>

      {/* Desk mat */}
      <mesh position={[0, 0.793, 0.14]} receiveShadow>
        <boxGeometry args={[1.05, 0.008, 0.44]} />
        <meshStandardMaterial color="#111827" roughness={0.85} metalness={0.05} />
      </mesh>

      {/* Mechanical keyboard with backlit base */}
      <group position={[-0.08, 0.808, 0.16]}>
        <mesh castShadow>
          <boxGeometry args={[0.44, 0.022, 0.15]} />
          <meshStandardMaterial color="#1f2937" roughness={0.4} metalness={0.5} />
        </mesh>
        <mesh position={[0, 0.012, 0]}>
          <boxGeometry args={[0.41, 0.008, 0.12]} />
          <meshStandardMaterial
            color="#334155"
            emissive={accentColor}
            emissiveIntensity={0.45}
            roughness={0.5}
          />
        </mesh>
      </group>

      {/* Ergonomic wireless mouse */}
      <mesh position={[0.28, 0.81, 0.16]} castShadow>
        <boxGeometry args={[0.07, 0.028, 0.11]} />
        <meshStandardMaterial color="#1e293b" roughness={0.35} metalness={0.3} />
      </mesh>

      {/* Dual monitor stand */}
      <mesh position={[0, 0.8, -0.28]} castShadow>
        <boxGeometry args={[0.28, 0.02, 0.18]} />
        <meshStandardMaterial color="#0f172a" roughness={0.3} metalness={0.8} />
      </mesh>
      <mesh position={[0, 0.98, -0.3]} castShadow>
        <cylinderGeometry args={[0.028, 0.032, 0.36, 12]} />
        <meshStandardMaterial color="#1e293b" roughness={0.3} metalness={0.85} />
      </mesh>

      {/* Left angled monitor */}
      <group position={[-0.44, 1.08, -0.2]} rotation={[0, 0.22, 0]}>
        <mesh castShadow>
          <boxGeometry args={[0.84, 0.48, 0.032]} />
          <meshStandardMaterial color="#0f172a" roughness={0.3} metalness={0.7} />
        </mesh>
        <mesh position={[0, 0, 0.018]}>
          <planeGeometry args={[0.79, 0.44]} />
          <meshStandardMaterial
            map={screen1Tex}
            emissive="#ffffff"
            emissiveMap={screen1Tex}
            emissiveIntensity={hovered ? 1.15 : 0.9}
            roughness={0.2}
          />
        </mesh>
      </group>

      {/* Right angled monitor */}
      <group position={[0.44, 1.08, -0.2]} rotation={[0, -0.22, 0]}>
        <mesh castShadow>
          <boxGeometry args={[0.84, 0.48, 0.032]} />
          <meshStandardMaterial color="#0f172a" roughness={0.3} metalness={0.7} />
        </mesh>
        <mesh position={[0, 0, 0.018]}>
          <planeGeometry args={[0.79, 0.44]} />
          <meshStandardMaterial
            map={screen2Tex}
            emissive="#ffffff"
            emissiveMap={screen2Tex}
            emissiveIntensity={hovered ? 1.15 : 0.9}
            roughness={0.2}
          />
        </mesh>
      </group>

      {/* Ergonomic task chair */}
      <group position={[0, 0, 0.72]}>
        {/* 5-star base */}
        {[0, 1, 2, 3, 4].map((idx) => {
          const angle = (idx * Math.PI * 2) / 5;
          return (
            <mesh
              key={idx}
              position={[Math.sin(angle) * 0.16, 0.04, Math.cos(angle) * 0.16]}
              rotation={[0, angle, 0]}
            >
              <boxGeometry args={[0.04, 0.03, 0.32]} />
              <meshStandardMaterial color="#111827" roughness={0.4} metalness={0.7} />
            </mesh>
          );
        })}
        {/* Hydraulic stem */}
        <mesh position={[0, 0.24, 0]}>
          <cylinderGeometry args={[0.032, 0.038, 0.38, 12]} />
          <meshStandardMaterial color="#1f2937" roughness={0.25} metalness={0.85} />
        </mesh>
        {/* Seat cushion */}
        <mesh position={[0, 0.45, 0]} castShadow>
          <boxGeometry args={[0.5, 0.08, 0.48]} />
          <meshStandardMaterial color="#1e293b" roughness={0.75} metalness={0.05} />
        </mesh>
        {/* Contoured backrest */}
        <mesh position={[0, 0.78, 0.22]} rotation={[0.12, 0, 0]} castShadow>
          <boxGeometry args={[0.46, 0.56, 0.06]} />
          <meshStandardMaterial color="#1e293b" roughness={0.75} metalness={0.05} />
        </mesh>
        {/* Accent lumbar stripe */}
        <mesh position={[0, 0.72, 0.255]} rotation={[0.12, 0, 0]}>
          <boxGeometry args={[0.32, 0.03, 0.015]} />
          <meshStandardMaterial
            color={accentColor}
            emissive={accentColor}
            emissiveIntensity={emissiveBoost * 0.7}
          />
        </mesh>
        {/* Armrests */}
        {[-0.27, 0.27].map((ax, i) => (
          <group key={i} position={[ax, 0.57, 0]}>
            <mesh position={[0, -0.06, 0]}>
              <boxGeometry args={[0.035, 0.14, 0.04]} />
              <meshStandardMaterial color="#0f172a" roughness={0.3} metalness={0.7} />
            </mesh>
            <mesh position={[0, 0.02, -0.02]}>
              <boxGeometry args={[0.06, 0.03, 0.26]} />
              <meshStandardMaterial color="#111827" roughness={0.6} />
            </mesh>
          </group>
        ))}
      </group>
    </group>
  );
}
