// Developer City — TopBar overlay: search, filters, camera presets,
// breadcrumbs. Pure DOM over the 3D canvas.

import { useMemo } from 'react';
import type { CSSProperties } from 'react';
import { PanelLeft, Sun, Moon } from 'lucide-react';
import { useCityStore } from '@/city/store';
import { PROJECT_TYPES, PROJECT_TYPE_LABELS, type Project } from '@/city/types';
import { cityOverviewTarget, computeOrbitTarget } from '@/city/scene/CameraRig';
import { useTheme } from '@/contexts/ThemeContext';

export function TopBar({
  onToast, onNewProject, onToggleSidebar,
}: {
  onToast?: (msg: string, error?: boolean) => void;
  onNewProject?: () => void;
  /** Re-open the app sidebar from inside the city view */
  onToggleSidebar?: () => void;
}) {
  void onToast; // reserved: filter errors surface here
  const { theme: t } = useTheme();

  const filters = useCityStore((s) => s.filters);
  const setFilters = useCityStore((s) => s.setFilters);
  const nav = useCityStore((s) => s.nav);
  const projects = useCityStore((s) => s.projects);
  const selected = useCityStore((s) => s.selectedProjectId);
  const setCameraTarget = useCityStore((s) => s.setCameraTarget);
  const exitOneLevel = useCityStore((s) => s.exitOneLevel);
  const exitToCity = useCityStore((s) => s.exitToCity);
  const cityMood = useCityStore((s) => s.cityMood);
  const setCityMood = useCityStore((s) => s.setCityMood);

  const selectedProject: Project | null = selected ? projects[selected] ?? null : null;

  const toggleType = (pt: Project['type']) => {
    setFilters({
      types: filters.types.includes(pt)
        ? filters.types.filter((x) => x !== pt)
        : [...filters.types, pt],
    });
  };

  const crumbs = useMemo(() => {
    const c: string[] = ['CITY'];
    if (nav.mode !== 'city' && selectedProject) c.push(selectedProject.name);
    if (nav.mode === 'exterior') c.push('BUILDING');
    if (nav.mode === 'interior') {
      c[c.length - 1] = selectedProject?.name ?? '';
      c.push(selectedProject?.floors?.[nav.floorIndex]?.toString() ?? `Floor ${nav.floorIndex + 1}`);
      if (nav.room) c.push(nav.room);
    }
    return c;
  }, [nav, selectedProject]);

  
  return (
    <div style={{ position: 'absolute', top: 10, left: 10, right: 10, display: 'flex', gap: 8, alignItems: 'center', zIndex: 20, pointerEvents: 'none' }}>
      <div style={{ pointerEvents: 'auto', display: 'flex', gap: 6, alignItems: 'center', background: 'rgba(10,12,20,0.85)', border: `1px solid ${t.colors.border?.primary || '#2a2f3a'}`, borderRadius: 10, padding: '6px 10px', backdropFilter: 'blur(8px)' }}>
        {onToggleSidebar && (
          <button
            onClick={onToggleSidebar}
            title="Open sidebar"
            aria-label="Toggle sidebar"
            style={{
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              width: 26, height: 26, borderRadius: 7, cursor: 'pointer',
              background: 'transparent',
              border: `1px solid ${t.colors.border?.primary || '#2a2f3a'}`,
              color: t.colors.text.primary,
            }}
          >
            <PanelLeft size={15} />
          </button>
        )}
        <input
          value={filters.query}
          onChange={(e) => setFilters({ query: e.target.value })}
          placeholder="Search projects…"
          style={{ background: 'transparent', border: 'none', outline: 'none', color: t.colors.text.primary, fontSize: 13, width: 160 }}
        />
        {onNewProject && (
          <button
            onClick={onNewProject}
            style={{
              fontSize: 10, padding: '2px 7px', borderRadius: 6, cursor: 'pointer',
              border: `1px solid ${t.colors.border?.primary || '#2a2f3a'}`,
              background: 'transparent', color: t.colors.text.secondary,
            }}
          >
            + New project
          </button>
        )}
        <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
          {PROJECT_TYPES.map((pt) => (
            <button
              key={pt}
              onClick={() => toggleType(pt)}
              style={{
                fontSize: 10, padding: '2px 7px', borderRadius: 6, cursor: 'pointer',
                border: `1px solid ${filters.types.includes(pt) ? '#4f8ff7' : t.colors.border?.primary || '#2a2f3a'}`,
                background: filters.types.includes(pt) ? 'rgba(79,143,247,0.25)' : 'transparent',
                color: filters.types.includes(pt) ? '#9ec1ff' : t.colors.text.secondary,
              }}
            >
              {PROJECT_TYPE_LABELS[pt]}
            </button>
          ))}
          <button
            onClick={() => setFilters({ agentActive: !filters.agentActive })}
            style={{
              fontSize: 10, padding: '2px 7px', borderRadius: 6, cursor: 'pointer',
              border: `1px solid ${filters.agentActive ? '#f59e0b' : t.colors.border?.primary || '#2a2f3a'}`,
              background: filters.agentActive ? 'rgba(245,158,11,0.25)' : 'transparent',
              color: filters.agentActive ? '#fbbf24' : t.colors.text.secondary,
            }}
          >
            ● agents active
          </button>
        </div>
      </div>

      <div style={{ pointerEvents: 'auto', display: 'flex', gap: 6, background: 'rgba(10,12,20,0.85)', border: `1px solid ${t.colors.border?.primary || '#2a2f3a'}`, borderRadius: 10, padding: '6px 10px', backdropFilter: 'blur(8px)' }}>
        <button
          style={{ ...btnStyle(t), display: 'flex', alignItems: 'center', gap: 5 }}
          onClick={() => setCityMood(cityMood === 'day' ? 'night' : 'day')}
          title={cityMood === 'day' ? 'Switch to night' : 'Switch to day (blue sky)'}
        >
          {cityMood === 'day' ? <Sun size={13} /> : <Moon size={13} />}
          {cityMood === 'day' ? 'Day' : 'Night'}
        </button>
        <button style={btnStyle(t)} onClick={() => setCameraTarget(cityOverviewTarget())}>Overview</button>
        <button style={btnStyle(t)} onClick={() => setCameraTarget(computeOrbitTarget(selectedProject, 0))}>0°</button>
        <button style={btnStyle(t)} onClick={() => setCameraTarget(computeOrbitTarget(selectedProject, 90))}>90°</button>
        <button style={btnStyle(t)} onClick={() => setCameraTarget(computeOrbitTarget(selectedProject, 180))}>180°</button>
        <button style={btnStyle(t)} onClick={() => setCameraTarget(computeOrbitTarget(selectedProject, 360))}>360°</button>
      </div>

      <div style={{ pointerEvents: 'auto', marginLeft: 'auto', display: 'flex', gap: 6, alignItems: 'center', background: 'rgba(10,12,20,0.85)', border: `1px solid ${t.colors.border?.primary || '#2a2f3a'}`, borderRadius: 10, padding: '6px 10px', backdropFilter: 'blur(8px)' }}>
        {crumbs.map((c, i) => (
          <span key={i} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {i > 0 && <span style={{ color: t.colors.text.secondary, fontSize: 11 }}>›</span>}
            <button
              style={{
                background: 'transparent', border: 'none', cursor: i === crumbs.length - 1 ? 'default' : 'pointer',
                color: i === crumbs.length - 1 ? t.colors.text.primary : '#8ab4ff',
                fontSize: 12, fontWeight: i === crumbs.length - 1 ? 600 : 400, padding: 0,
              }}
              onClick={() => {
                if (i === 0) exitToCity();
                else if (i === crumbs.length - 2 && nav.mode !== 'city') exitOneLevel();
              }}
            >
              {c}
            </button>
          </span>
        ))}
      </div>
    </div>
  );
}

function btnStyle(t: any): CSSProperties {
  return {
    background: 'transparent',
    border: `1px solid ${t.colors.border?.primary || '#2a2f3a'}`,
    color: t.colors.text.secondary,
    fontSize: 11,
    borderRadius: 6,
    padding: '2px 8px',
    cursor: 'pointer',
  };
}
