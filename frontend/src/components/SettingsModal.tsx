import { useState } from 'react';

interface Props {
  onClose: () => void;
}

const THEMES = [
  { id: 'void', name: 'Void', desc: 'Pure dark' },
  { id: 'neon', name: 'Neon Tokyo', desc: 'Cyberpunk neon' },
  { id: 'synthwave', name: 'Synthwave', desc: 'Retro purple/pink' },
  { id: 'dracula', name: 'Dracula', desc: 'Classic Dracula' },
  { id: 'carbon', name: 'Carbon', desc: 'IBM Carbon dark' },
  { id: 'obsidian', name: 'Obsidian', desc: 'Deep blue-black' },
  { id: 'paper', name: 'Paper', desc: 'Light theme' },
];

export function SettingsModal({ onClose }: Props) {
  const [fontSize, setFontSize] = useState(() => {
    try { return parseInt(localStorage.getItem('editorFontSize') || '14'); } catch { return 14; }
  });
  const [termFontSize, setTermFontSize] = useState(() => {
    try { return parseInt(localStorage.getItem('terminalFontSize') || '11'); } catch { return 11; }
  });
  const [tabSize, setTabSize] = useState(() => {
    try { return parseInt(localStorage.getItem('editorTabSize') || '2'); } catch { return 2; }
  });
  const [wordWrap, setWordWrap] = useState(() => {
    try { return localStorage.getItem('editorWordWrap') !== 'false'; } catch { return true; }
  });
  const [minimapEnabled, setMinimapEnabled] = useState(() => {
    try { return localStorage.getItem('minimapEnabled') !== 'false'; } catch { return true; }
  });
  const [theme, setTheme] = useState(() => {
    try { return localStorage.getItem('tto-theme') || 'void'; } catch { return 'void'; }
  });

  const handleSave = () => {
    try {
      localStorage.setItem('editorFontSize', String(fontSize));
      localStorage.setItem('terminalFontSize', String(termFontSize));
      localStorage.setItem('editorTabSize', String(tabSize));
      localStorage.setItem('editorWordWrap', wordWrap ? 'true' : 'false');
      localStorage.setItem('minimapEnabled', minimapEnabled ? 'true' : 'false');
      localStorage.setItem('tto-theme', theme);
      onClose();
    } catch {}
  };

  return (
    <div className="settings-overlay">
      <div className="settings-modal">
        <div className="settings-header">
          <h2>Settings</h2>
          <button className="settings-close" onClick={onClose}>×</button>
        </div>

        <div className="settings-body">
          {/* Editor Settings */}
          <section className="settings-section">
            <h3>Editor</h3>
            <div className="setting-row">
              <label>Font Size</label>
              <input
                type="number"
                min={10}
                max={24}
                value={fontSize}
                onChange={(e) => setFontSize(parseInt(e.target.value) || 14)}
                className="setting-input"
              />
            </div>
            <div className="setting-row">
              <label>Tab Size</label>
              <select
                value={tabSize}
                onChange={(e) => setTabSize(parseInt(e.target.value))}
                className="setting-select"
              >
                <option value={2}>2 spaces</option>
                <option value={4}>4 spaces</option>
                <option value={8}>8 spaces (tabs)</option>
              </select>
            </div>
            <div className="setting-row">
              <label>Word Wrap</label>
              <input
                type="checkbox"
                checked={wordWrap}
                onChange={(e) => setWordWrap(e.target.checked)}
                className="setting-checkbox"
              />
            </div>
            <div className="setting-row">
              <label>Minimap</label>
              <input
                type="checkbox"
                checked={minimapEnabled}
                onChange={(e) => setMinimapEnabled(e.target.checked)}
                className="setting-checkbox"
              />
            </div>
          </section>

          {/* Terminal Settings */}
          <section className="settings-section">
            <h3>Terminal</h3>
            <div className="setting-row">
              <label>Font Size</label>
              <input
                type="number"
                min={8}
                max={20}
                value={termFontSize}
                onChange={(e) => setTermFontSize(parseInt(e.target.value) || 11)}
                className="setting-input"
              />
              <span className="setting-hint">Smaller = more CLI fits; refresh terminals to apply</span>
            </div>
          </section>

          {/* Theme Settings */}
          <section className="settings-section">
            <h3>Theme</h3>
            <div className="theme-grid">
              {THEMES.map(t => (
                <button
                  key={t.id}
                  className={`theme-btn ${theme === t.id ? 'active' : ''}`}
                  onClick={() => setTheme(t.id)}
                >
                  <div className="theme-swatch theme-{t.id}" />
                  <div className="theme-info">
                    <div className="theme-name">{t.name}</div>
                    <div className="theme-desc">{t.desc}</div>
                  </div>
                </button>
              ))}
            </div>
          </section>
        </div>

        <div className="settings-footer">
          <button className="btn secondary" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={handleSave}>Save Settings</button>
        </div>
      </div>
    </div>
  );
}
