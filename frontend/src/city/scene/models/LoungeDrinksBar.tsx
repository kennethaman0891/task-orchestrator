import { usePropInteraction, type InteriorPropProps } from './types';

export function LoungeDrinksBar({ obj, accentColor, onInspect }: InteriorPropProps) {
  const { hovered, groupProps } = usePropInteraction(obj, onInspect);
  const glow = hovered ? 1.7 : 1.15;

  return (
    <group
      position={obj.position}
      rotation={obj.rotation ?? [0, 0, 0]}
      {...groupProps}
    >
      {/* ── L-Shaped Cozy Sofa ──────────────────────────────────────────── */}
      <group position={[-0.45, 0, -0.25]}>
        {/* Main sofa base */}
        <mesh position={[0, 0.2, 0]} castShadow receiveShadow>
          <boxGeometry args={[2.0, 0.32, 0.85]} />
          <meshStandardMaterial color="#334155" roughness={0.85} metalness={0.05} />
        </mesh>
        {/* Chaise extension */}
        <mesh position={[-0.6, 0.2, 0.78]} castShadow receiveShadow>
          <boxGeometry args={[0.8, 0.32, 0.78]} />
          <meshStandardMaterial color="#334155" roughness={0.85} metalness={0.05} />
        </mesh>
        {/* Backrest */}
        <mesh position={[0, 0.56, -0.34]} castShadow>
          <boxGeometry args={[2.0, 0.46, 0.18]} />
          <meshStandardMaterial color="#1e293b" roughness={0.85} metalness={0.05} />
        </mesh>
        {/* Left & right armrests */}
        <mesh position={[-0.92, 0.44, 0.35]} castShadow>
          <boxGeometry args={[0.16, 0.28, 1.56]} />
          <meshStandardMaterial color="#1e293b" roughness={0.85} />
        </mesh>
        <mesh position={[0.92, 0.44, 0]} castShadow>
          <boxGeometry args={[0.16, 0.28, 0.85]} />
          <meshStandardMaterial color="#1e293b" roughness={0.85} />
        </mesh>

        {/* Throw pillows */}
        <mesh position={[-0.65, 0.46, -0.14]} rotation={[-0.22, 0.2, 0.08]} castShadow>
          <boxGeometry args={[0.32, 0.28, 0.12]} />
          <meshStandardMaterial color={accentColor} roughness={0.8} />
        </mesh>
        <mesh position={[0.55, 0.46, -0.14]} rotation={[-0.2, -0.25, -0.05]} castShadow>
          <boxGeometry args={[0.32, 0.28, 0.12]} />
          <meshStandardMaterial color="#f59e0b" roughness={0.8} />
        </mesh>
        <mesh position={[-0.58, 0.45, 0.88]} rotation={[0.15, 0.3, 0]} castShadow>
          <boxGeometry args={[0.28, 0.24, 0.12]} />
          <meshStandardMaterial color="#e2e8f0" roughness={0.8} />
        </mesh>
      </group>

      {/* ── Marble Coffee Table ─────────────────────────────────────────── */}
      <group position={[0.1, 0, 0.72]}>
        <mesh position={[0, 0.36, 0]} castShadow receiveShadow>
          <boxGeometry args={[1.05, 0.05, 0.62]} />
          <meshStandardMaterial color="#e2e8f0" roughness={0.22} metalness={0.12} />
        </mesh>
        {/* Table legs */}
        {[
          [-0.44, -0.24],
          [0.44, -0.24],
          [-0.44, 0.24],
          [0.44, 0.24],
        ].map(([lx, lz], idx) => (
          <mesh key={idx} position={[lx, 0.17, lz]} castShadow>
            <cylinderGeometry args={[0.022, 0.022, 0.34, 10]} />
            <meshStandardMaterial color="#1e293b" roughness={0.3} metalness={0.85} />
          </mesh>
        ))}
        {/* Coffee mug */}
        <mesh position={[0.18, 0.425, 0.05]} castShadow>
          <cylinderGeometry args={[0.042, 0.038, 0.08, 14]} />
          <meshStandardMaterial color={accentColor} roughness={0.3} />
        </mesh>
      </group>

      {/* ── Potted Plant ────────────────────────────────────────────────── */}
      <group position={[-1.65, 0, -0.35]}>
        <mesh position={[0, 0.2, 0]} castShadow receiveShadow>
          <cylinderGeometry args={[0.2, 0.15, 0.4, 16]} />
          <meshStandardMaterial color="#475569" roughness={0.7} />
        </mesh>
        <mesh position={[0, 0.39, 0]}>
          <cylinderGeometry args={[0.18, 0.18, 0.03, 14]} />
          <meshStandardMaterial color="#3b281c" roughness={0.95} />
        </mesh>
        {[
          { x: 0, y: 0.62, z: 0, rx: 0, rz: 0, s: 0.22 },
          { x: -0.1, y: 0.56, z: 0.08, rx: 0.35, rz: 0.28, s: 0.16 },
          { x: 0.12, y: 0.58, z: -0.06, rx: -0.28, rz: -0.32, s: 0.17 },
          { x: 0.04, y: 0.72, z: 0.05, rx: 0.18, rz: -0.15, s: 0.15 },
        ].map((leaf, idx) => (
          <mesh
            key={idx}
            position={[leaf.x, leaf.y, leaf.z]}
            rotation={[leaf.rx, idx * 1.1, leaf.rz]}
            castShadow
          >
            <dodecahedronGeometry args={[leaf.s, 0]} />
            <meshStandardMaterial color="#15803d" roughness={0.75} />
          </mesh>
        ))}
      </group>

      {/* ── Illuminated Glass-Door Mini Drinks Fridge ───────────────────── */}
      <group position={[1.18, 0, -0.22]}>
        {/* Outer matte dark fridge cabinet */}
        <mesh position={[0, 0.65, -0.08]} castShadow receiveShadow>
          <boxGeometry args={[0.76, 1.3, 0.54]} />
          <meshStandardMaterial color="#0f172a" roughness={0.32} metalness={0.75} />
        </mesh>

        {/* Glowing cool-white/cyan interior backplate */}
        <mesh position={[0, 0.65, 0.14]}>
          <planeGeometry args={[0.64, 1.12]} />
          <meshStandardMaterial
            color="#e0f2fe"
            emissive="#38bdf8"
            emissiveIntensity={glow * 0.75}
          />
        </mesh>

        {/* Interior shelves */}
        {[0.36, 0.64, 0.92].map((sy, idx) => (
          <mesh key={idx} position={[0, sy, 0.16]}>
            <boxGeometry args={[0.64, 0.02, 0.28]} />
            <meshStandardMaterial color="#94a3b8" roughness={0.25} metalness={0.8} />
          </mesh>
        ))}

        {/* Glowing cans & bottles inside */}
        {[
          { x: -0.18, y: 0.44, color: accentColor },
          { x: 0, y: 0.44, color: '#38bdf8' },
          { x: 0.18, y: 0.44, color: '#34d399' },
          { x: -0.16, y: 0.72, color: '#f59e0b' },
          { x: 0.04, y: 0.72, color: '#f43f5e' },
          { x: 0.2, y: 0.72, color: accentColor },
          { x: -0.14, y: 1.0, color: '#a855f7' },
          { x: 0.12, y: 1.0, color: '#38bdf8' },
        ].map((drink, idx) => (
          <mesh key={idx} position={[drink.x, drink.y, 0.18]}>
            <cylinderGeometry args={[0.042, 0.042, 0.13, 12]} />
            <meshStandardMaterial
              color={drink.color}
              emissive={drink.color}
              emissiveIntensity={glow * 0.65}
              roughness={0.2}
              metalness={0.4}
            />
          </mesh>
        ))}

        {/* Tempered glass door */}
        <mesh position={[0, 0.65, 0.28]}>
          <boxGeometry args={[0.7, 1.18, 0.025]} />
          <meshPhysicalMaterial
            color="#bae6fd"
            transparent
            opacity={0.22}
            roughness={0.05}
            metalness={0.12}
          />
        </mesh>

        {/* Fridge door handle */}
        <mesh position={[0.28, 0.7, 0.31]}>
          <boxGeometry args={[0.024, 0.34, 0.03]} />
          <meshStandardMaterial color="#cbd5e1" roughness={0.2} metalness={0.9} />
        </mesh>
      </group>
    </group>
  );
}
