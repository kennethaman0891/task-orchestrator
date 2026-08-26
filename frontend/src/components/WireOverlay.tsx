import { useEffect, useRef, useState, useCallback } from 'react';

export interface WireConnection {
  from: string; // pane id
  to: string;
  label?: string;
  color?: string;
}

interface Props {
  containerRef: React.RefObject<HTMLDivElement | null>;
  connections: WireConnection[];
  itemRefs: Map<string, HTMLButtonElement>;
  /** Currently selected source pane for wire drawing (in "connecting" mode). */
  wireSource: string | null;
  /** Callback when user clicks a terminal endpoint. */
  onEndpointClick: (paneId: string) => void;
}

/**
 * Interactive SVG wire overlay.
 * - Shows animated flowing wires between connected terminals
 * - Click endpoint dots to start/end a wire connection
 * - Purple animated wires for pending connections, blue for linked
 */
export function WireOverlay({ containerRef, connections, itemRefs, wireSource, onEndpointClick }: Props) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [paths, setPaths] = useState<Array<{
    key: string;
    d: string;
    color: string;
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    label?: string;
  }>>([]);

  // Endpoint positions for each terminal
  const [endpoints, setEndpoints] = useState<Array<{
    paneId: string;
    x: number;
    y: number;
    isConnected: boolean;
    isSource: boolean;
  }>>([]);

  const recalc = useCallback(() => {
    const container = containerRef.current;
    if (!container) return;

    const containerRect = container.getBoundingClientRect();
    const scrollY = container.scrollTop;
    const newEndpoints: typeof endpoints = [];
    const newPaths: typeof paths = [];

    for (const [paneId, el] of itemRefs.entries()) {
      const rect = el.getBoundingClientRect();
      const x = rect.right - containerRect.left + 8;
      const y = rect.top - containerRect.top + rect.height / 2 + scrollY;
      const isConnected = connections.some((c) => c.from === paneId || c.to === paneId);
      const isSource = wireSource === paneId;
      newEndpoints.push({ paneId, x, y, isConnected, isSource });
    }

    for (const conn of connections) {
      const fromEp = newEndpoints.find((e) => e.paneId === conn.from);
      const toEp = newEndpoints.find((e) => e.paneId === conn.to);
      if (!fromEp || !toEp) continue;

      const midX = Math.max(fromEp.x, toEp.x) + 50;
      const d = `M ${fromEp.x} ${fromEp.y} C ${midX} ${fromEp.y}, ${midX} ${toEp.y}, ${toEp.x} ${toEp.y}`;

      newPaths.push({
        key: `${conn.from}-${conn.to}`,
        d,
        color: conn.color || '#4a9eff',
        fromX: fromEp.x,
        fromY: fromEp.y,
        toX: toEp.x,
        toY: toEp.y,
        label: conn.label,
      });
    }

    setEndpoints(newEndpoints);
    setPaths(newPaths);
  }, [connections, itemRefs, containerRef, wireSource]);

  useEffect(() => {
    recalc();
    const container = containerRef.current;
    if (!container) return;

    const onScroll = () => recalc();
    container.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', recalc);
    const interval = setInterval(recalc, 300);

    return () => {
      container.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', recalc);
      clearInterval(interval);
    };
  }, [recalc, containerRef]);

  return (
    <svg
      ref={svgRef}
      className="wire-overlay"
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        width: '100%',
        height: '100%',
        pointerEvents: 'none',
        zIndex: 5,
        overflow: 'visible',
      }}
    >
      <defs>
        {paths.map((p) => (
          <linearGradient key={`grad-${p.key}`} id={`wire-grad-${p.key}`} x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor={p.color} stopOpacity={0.9} />
            <stop offset="100%" stopColor={p.color} stopOpacity={0.5} />
          </linearGradient>
        ))}
        <filter id="wire-glow">
          <feGaussianBlur stdDeviation="3" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <filter id="ep-glow">
          <feGaussianBlur stdDeviation="2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      {/* Wire paths */}
      {paths.map((p) => (
        <g key={p.key}>
          <path d={p.d} fill="none" stroke={p.color} strokeWidth={4} strokeOpacity={0.15} filter="url(#wire-glow)" />
          <path d={p.d} fill="none" stroke={`url(#wire-grad-${p.key})`} strokeWidth={2} strokeLinecap="round" className="wire-path" />
          <path d={p.d} fill="none" stroke={p.color} strokeWidth={2} strokeDasharray="4 12" strokeLinecap="round" className="wire-flow" />
          {p.label && (
            <text
              x={(p.fromX + p.toX) / 2 + 20}
              y={(p.fromY + p.toY) / 2 - 8}
              fill={p.color}
              fontSize={9}
              fontFamily="Menlo, Monaco, SF Mono, monospace"
              textAnchor="middle"
              className="wire-label"
            >
              {p.label}
            </text>
          )}
        </g>
      ))}

      {/* Endpoint dots — interactive */}
      {endpoints.map((ep) => (
        <g key={ep.paneId} style={{ pointerEvents: 'all', cursor: 'crosshair' }}>
          {/* Outer glow ring */}
          <circle
            cx={ep.x}
            cy={ep.y}
            r={ep.isSource ? 12 : 9}
            fill={ep.isSource ? '#c084fc' : ep.isConnected ? '#4a9eff' : '#333'}
            fillOpacity={ep.isSource ? 0.25 : ep.isConnected ? 0.15 : 0.1}
            className={ep.isSource ? 'wire-ep-ring-active' : 'wire-ep-ring'}
          />
          {/* Main dot */}
          <circle
            cx={ep.x}
            cy={ep.y}
            r={ep.isSource ? 6 : 5}
            fill={ep.isSource ? '#c084fc' : ep.isConnected ? '#4a9eff' : '#555'}
            stroke={ep.isSource ? '#c084fc' : ep.isConnected ? '#4a9eff' : '#666'}
            strokeWidth={1.5}
            className="wire-ep-dot"
            filter={ep.isSource || ep.isConnected ? 'url(#ep-glow)' : undefined}
          />
          {/* Click target (invisible, larger) */}
          <circle
            cx={ep.x}
            cy={ep.y}
            r={16}
            fill="transparent"
            style={{ cursor: 'crosshair' }}
            onMouseDown={(e) => {
              e.stopPropagation();
              onEndpointClick(ep.paneId);
            }}
          />
        </g>
      ))}
    </svg>
  );
}
