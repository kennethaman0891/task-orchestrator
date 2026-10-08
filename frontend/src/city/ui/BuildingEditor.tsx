// Developer City — BuildingEditor: customize any building without touching
// code. Every control edits the structured BuildingConfig; Save persists it
// to the project record (server-side), so it survives restarts.

import { useState, useMemo } from 'react';
import type { CSSProperties } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { patchProject } from '@/city/api';
import { GRID_SIZE } from '@/city/scene/CityGrid';
import { useCityStore } from '@/city/store';
import { CITY_THEMES } from '@/city/themes';
import { extractBrandColors } from '@/city/utils/brandColors';
import { projectDisplayName, PROJECT_TYPES, PROJECT_TYPE_LABELS, type Project } from '@/city/types';

export function BuildingEditor({
  project,
  onToast,
  onClose,
}: {
  project: Project;
  onToast?: (msg: string, error?: boolean) => void;
  onClose: () => void;
}) {
  const { theme: t } = useTheme();
  const [b, setB] = useState(() => ({ ...project.building }));
  const [name, setName] = useState(() => projectDisplayName(project));
  const [buildingStyle, _setBuildingStyle] = useState(() => project.building.buildingStyle || project.type);
  const [palette, setPalette] = useState<(string | null)[]>(() => {
    const cur = project.building.palette;
    if (cur && cur.length === 8) return [...cur];
    const filled = Array.isArray(cur) ? [...cur] : [];
    while (filled.length < 8) filled.push(null);
    return filled.slice(0, 8);
  });
  const [floors, setFloors] = useState<string[]>(
    project.floors.map((f) => (typeof f === 'string' ? f : f.name)),
  );
  const [busy, setBusy] = useState(false);

  const set = <K extends keyof typeof b>(k: K, v: (typeof b)[K]) =>
    setB((prev) => ({ ...prev, [k]: v }));

  const save = async () => {
    setBusy(true);
    try {
      await patchProject(project.id, {
        name: name.trim() || projectDisplayName(project),
        building: { ...b, palette, buildingStyle },
        floors,
      });
      onToast?.(`Building config saved for “${project.name}”`);
      onClose();
    } catch (err) {
      onToast?.(`Save failed: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      setBusy(false);
    }
  };

  const useLogo = async () => {
    const img = b.logo || project.logo;
    if (!img) {
      onToast?.('No logo attached to this project yet', true);
      return;
    }
    try {
      const palette = await extractBrandColors(img);
      setB((prev) => ({
        ...prev,
        brandColors: palette,
        primaryColor: palette.primary,
        secondaryColor: palette.secondary,
        accentColor: palette.accent,
      }));
      onToast?.('Brand colors extracted from logo');
    } catch (err) {
      onToast?.(`Extraction failed: ${err instanceof Error ? err.message : String(err)}`, true);
    }
  };

  const addFloor = () => setFloors((f) => [...f, `Floor ${f.length + 1}`]);
  const removeFloor = (i: number) => setFloors((f) => f.filter((_, j) => j !== i));

  const panel: CSSProperties = {
    position: 'absolute',
    top: 64,
    right: 12,
    width: 290,
    maxHeight: 'calc(100% - 140px)',
    overflowY: 'auto',
    background: 'rgba(10,12,20,0.94)',
    border: `1px solid ${t.colors.border.primary}`,
    borderRadius: 12,
    backdropFilter: 'blur(10px)',
    color: t.colors.text.primary,
    zIndex: 30,
    padding: 14,
    fontSize: 12,
  };

  const row: CSSProperties = {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
  };
  const label: CSSProperties = { color: t.colors.text.muted, fontSize: 11, letterSpacing: 0.5 };

  return (
    <div style={panel}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div style={{ fontSize: 14, fontWeight: 600 }}>Building editor</div>
        <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: t.colors.text.muted, cursor: 'pointer', fontSize: 16 }}>×</button>
      </div>
      <div style={{ ...label, marginTop: 4 }}>“{project.name}”</div>

      <div style={{ ...label, marginTop: 12 }}>THEME (8 presets)</div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 6 }}>
        {CITY_THEMES.map((th) => (
          <button
            key={th.id}
            onClick={() => set('theme', th.id)}
            title={th.label}
            style={{
              width: 28, height: 28, borderRadius: 6, cursor: 'pointer',
              background: `linear-gradient(135deg, ${th.facade} 55%, ${th.accent} 55%)`,
              border: b.theme === th.id ? `2px solid ${th.accent}` : '1px solid ' + t.colors.border.primary,
            }}
          />
        ))}
      </div>

      <div style={{ ...label, marginTop: 12 }}>BUILDING TYPE</div>
      <select
        value={buildingStyle}
        onChange={(e) => setB((prev) => ({ ...prev, buildingStyle: e.target.value }))}
        style={{
          width: '100%', marginTop: 4, background: t.colors.bg.tertiary,
          border: `1px solid ${t.colors.border.primary}`, borderRadius: 6,
          color: t.colors.text.primary, fontSize: 12, padding: '6px 8px',
        }}
      >
        {PROJECT_TYPES.map((type) => (
          <option key={type} value={type}>{PROJECT_TYPE_LABELS[type]}</option>
        ))}
      </select>

      <div style={{ ...label, marginTop: 12 }}>POSITION ON CITY GRID</div>
      <p style={{ ...label, opacity: 0.6, marginTop: 2, fontSize: 10, textTransform: 'none', letterSpacing: 0 }}>
        Click a free cell to move this building (saves immediately)
      </p>
      <PositionPicker project={project} onToast={onToast} />

      <div style={{ ...label, marginTop: 12 }}>COLORS</div>
      {(['primaryColor', 'secondaryColor', 'accentColor'] as const).map((k) => (
        <div key={k} style={row}>
          <span style={label}>{k.replace('Color', '')}</span>
          <input
            type="color"
            value={(b[k] as string) || '#4f8ff7'}
            onChange={(e) => set(k, e.target.value)}
            style={{ width: 34, height: 22, border: 'none', background: 'transparent', cursor: 'pointer' }}
          />
        </div>
      ))}
      <div style={row}>
        <span style={label}>from logo</span>
        <button onClick={useLogo} style={tinyBtn(t)}>Extract brand colors</button>
      </div>

      <div style={{ ...label, marginTop: 12 }}>BUILDING NAME</div>
      <div style={{ ...row, marginTop: 4 }}>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Building name"
          style={{
            flex: 1, minWidth: 0, background: t.colors.bg.tertiary,
            border: `1px solid ${t.colors.border.primary}`, borderRadius: 6,
            color: t.colors.text.primary, fontSize: 12, padding: '4px 6px',
          }}
        />
      </div>

      <div style={{ ...label, marginTop: 12 }}>
        8-COLOR PALETTES{' '}
        <span style={{ opacity: 0.6 }}>— fill any of the 8 slots; empty inherits the theme</span>
      </div>
      {PALETTE_SLOTS.map((slot, i) => (
        <div key={slot} style={row}>
          <span style={{ ...label, minWidth: 66 }}>{slot}</span>
          <input
            type="color"
            value={palette[i] || '#4f8ff7'}
            onChange={(e) =>
              setPalette((prev) => prev.map((v, j) => (j === i ? e.target.value : v)))
            }
            style={{
              width: 30, height: 20, border: 'none', background: 'transparent', cursor: 'pointer',
              opacity: palette[i] ? 1 : 0.35,
            }}
            title={palette[i] ? slot : `${slot} (unset — inherits theme)`}
          />
          {palette[i] ? (
            <button
              onClick={() => setPalette((prev) => prev.map((v, j) => (j === i ? null : v)))}
              title={`Clear ${slot}`}
              style={{ ...tinyBtn(t), flex: 'none', padding: '2px 6px' }}
            >
              clear
            </button>
          ) : (
            <span style={{ color: t.colors.text.muted, fontSize: 10, flex: 'none' }}>unset</span>
          )}
        </div>
      ))}

      <div style={{ ...label, marginTop: 12 }}>SHAPE</div>
      <div style={row}>
        <span style={label}>scale {b.scale?.toFixed(2)}</span>
        <input
          type="range" min={0.5} max={2} step={0.1}
          value={b.scale || 1}
          onChange={(e) => set('scale', parseFloat(e.target.value))}
          style={{ flex: 1 }}
        />
      </div>
      <div style={row}>
        <span style={label}>rotation {Math.round(b.rotation || 0)}°</span>
        <input
          type="range" min={0} max={355} step={5}
          value={b.rotation || 0}
          onChange={(e) => set('rotation', parseFloat(e.target.value))}
          style={{ flex: 1 }}
        />
      </div>

      <div style={{ ...label, marginTop: 12 }}>FLOORS / ROOMS</div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginTop: 6 }}>
        {floors.map((f, i) => (
          <div key={i} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            <input
              value={f}
              onChange={(e) => setFloors((prev) => prev.map((x, j) => (j === i ? e.target.value : x)))}
              style={{ flex: 1, background: t.colors.bg.tertiary, border: `1px solid ${t.colors.border.primary}`, borderRadius: 6, color: t.colors.text.primary, padding: '3px 6px', fontSize: 11 }}
            />
            <button onClick={() => removeFloor(i)} style={tinyBtn(t)}>✕</button>
          </div>
        ))}
        <button onClick={addFloor} style={tinyBtn(t)}>+ add floor</button>
      </div>

      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        <button
          onClick={save}
          disabled={busy}
          style={{
            flex: 1, background: t.colors.accent.primary, color: '#fff', border: 'none',
            borderRadius: 8, padding: '8px 0', fontSize: 12, fontWeight: 600, cursor: 'pointer',
            opacity: busy ? 0.6 : 1,
          }}
        >
          {busy ? 'Saving…' : 'Save building config'}
        </button>
      </div>
    </div>
  );
}

const PALETTE_SLOTS = [
  'facade', 'plinth', 'glass', 'accent',
  'lit glow', 'plaza ring', 'sign bg', 'trim',
] as const;

function tinyBtn(t: any): CSSProperties {
  return {
    background: 'transparent',
    border: `1px solid ${t.colors.border.primary}`,
    color: t.colors.text.secondary,
    borderRadius: 6,
    padding: '3px 8px',
    fontSize: 11,
    cursor: 'pointer',
  };
}


function PositionPicker({
  project,
  onToast,
}: {
  project: Project;
  onToast?: (msg: string, error?: boolean) => void;
}) {
  const { theme: t } = useTheme();
  const projects = useCityStore((s) => s.projects);
  const [moving, setMoving] = useState(false);
  // Read the live plot from the store so the highlight follows a move
  // immediately (the `project` prop is a snapshot from when the editor opened).
  const cur = projects[project.id]?.plot ?? project.plot;

  const occupied = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of Object.values(projects)) {
      if (p.plot) m.set(`${p.plot.x},${p.plot.y}`, p.id);
    }
    return m;
  }, [projects]);

  const move = async (x: number, y: number) => {
    if (moving) return;
    if (cur?.x === x && cur?.y === y) return;
    setMoving(true);
    try {
      const updated = await patchProject(project.id, { plot: { x, y } });
      useCityStore.getState().upsertProject(updated);
      onToast?.(`Moved “${project.name}” to grid ${x},${y}`);
    } catch (err) {
      onToast?.(`Move failed: ${err instanceof Error ? err.message : String(err)}`, true);
    } finally {
      setMoving(false);
    }
  };

  const cells = [];
  for (let y = 0; y < GRID_SIZE; y++) {
    for (let x = 0; x < GRID_SIZE; x++) {
      const key = `${x},${y}`;
      const isHere = cur?.x === x && cur?.y === y;
      const occBy = occupied.get(key);
      const blocked = !!occBy && !isHere;
      cells.push(
        <button
          key={key}
          disabled={blocked || moving}
          onClick={() => move(x, y)}
          title={
            isHere
              ? `“${project.name}” is here (${x}, ${y})`
              : blocked
                ? `Occupied (${x}, ${y})`
                : `Move here (${x}, ${y})`
          }
          style={{
            aspectRatio: '1',
            borderRadius: 3,
            border: isHere
              ? `2px solid ${t.colors.accent?.primary || '#8ab4ff'}`
              : blocked
                ? `1px solid ${t.colors.border?.subtle || '#23262e'}`
                : '1px solid ' + (t.colors.border?.primary || '#2a2f3a'),
            background: isHere
              ? t.colors.accent.light
              : blocked
                ? 'transparent'
                : 'rgba(255,255,255,0.03)',
            cursor: blocked ? 'not-allowed' : 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: 8,
            color: isHere ? t.colors.text.primary : 'rgba(255,255,255,0.45)',
            opacity: blocked && !isHere ? 0.4 : 1,
            transition: 'all 0.1s ease',
          }}
        >
          {blocked ? '·' : isHere ? '◆' : ''}
        </button>,
      );
    }
  }

  return (
    <div
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(${GRID_SIZE}, 1fr)`,
        gap: 3,
        marginTop: 6,
      }}
    >
      {cells}
    </div>
  );
}
