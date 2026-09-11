/**
 * Shared file-tree icons used by the IDE Explorer sidebar and the Files
 * sidebar (FileBrowser). Pure SVG — no emoji dependency.
 */

/** Per-type file icon colors keyed by extension. */
const FILE_ICONS: Record<string, string> = {
  ts: '#3178c6',
  tsx: '#3178c6',
  js: '#f0db4f',
  jsx: '#61dafb',
  py: '#3776ab',
  json: '#8bc34a',
  css: '#42a5f5',
  scss: '#f06292',
  html: '#e44d26',
  md: '#78909c',
  rs: '#dea584',
  php: '#777bb4',
  go: '#00add8',
  rb: '#cc342d',
  sh: '#4db6ac',
  sql: '#ff7043',
  yml: '#ffb300',
  yaml: '#ffb300',
  toml: '#9fa8da',
  lock: '#b0bec5',
  vue: '#41b883',
  svg: '#ffa726',
  png: '#26a69a',
  jpg: '#66bb6a',
  jpeg: '#66bb6a',
  gif: '#ef5350',
  pdf: '#ef5350',
  txt: '#9e9e9e',
};

/** Color for a file's icon based on its extension (falls back to gray). */
export function fileIconColor(name: string): string {
  const ext = name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
  return FILE_ICONS[ext] ?? '#8e8e9a';
}

/** Folder glyph — open (amber) when expanded, closed (yellow) otherwise. */
export function FolderIcon({ open }: { open?: boolean }) {
  return (
    <svg width="15" height="13" viewBox="0 0 16 13" aria-hidden="true">
      {open ? (
        <path
          d="M1 2a1 1 0 0 1 1-1h3.5l1.5 1.5H13A1 1 0 0 1 14 3.5V5H2.5a1 1 0 0 0-.95.68L1 8V2z"
          fill="#e8a33d"
        />
      ) : (
        <path
          d="M1 2a1 1 0 0 1 1-1h3.5l2 2H14a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1V2z"
          fill="#f5c542"
        />
      )}
      <path
        d="M1 8.6l.9-2.7A1 1 0 0 1 2.83 5.2H15l-1 6.6a1 1 0 0 1-1 .9H2.3a1 1 0 0 1-1-1.1L1 8.6z"
        fill="#c9892e"
        opacity="0.55"
      />
    </svg>
  );
}

/** File glyph — document with a folded corner, tinted per extension. */
export function FileIcon({ name }: { name: string }) {
  const fill = fileIconColor(name);
  return (
    <svg width="13" height="15" viewBox="0 0 13 15" aria-hidden="true">
      <path
        d="M2 0h6l5 5v9a1 1 0 0 1-1 1H2a1 1 0 0 1-1-1V1a1 1 0 0 1 1-1z"
        fill={fill}
        opacity="0.92"
      />
      <path d="M8 0l5 5H8z" fill="#ffffff" opacity="0.3" />
    </svg>
  );
}