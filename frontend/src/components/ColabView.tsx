"use client";

import { useState, useEffect, useCallback } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { buttonBase, buttonSize, buttonVariant, inputBase, cardStyle } from '@/lib/theme';
import { 
  Users, UserPlus, UserMinus, Wifi, WifiOff, 
  Terminal, FileText, Eye, Key,
  Shield,
  X
} from 'lucide-react';
import type { CollabUser, CollabSettings, PresenceUser, AuditEvent } from '@/lib/collab';
import {
  listCollabUsers, createCollabUser, updateCollabUser, changeCollabPin,
  revokeCollabUser, getCollabSettings, updateCollabSettings,
  getCollabPresence, getCollabAudit
} from '@/lib/collab';

// Lightweight date formatting
function formatDate(ts: number): string {
  const d = new Date(ts);
  return d.toLocaleString();
}

interface CollabViewProps {
  workspaces: Array<{ id: string; name: string }>;
}

export function CollabView({ workspaces }: CollabViewProps) {
  const { theme: t } = useTheme();
  const [users, setUsers] = useState<CollabUser[]>([]);
  const [settings, setSettings] = useState<CollabSettings>({ lan_access: false, log_on_desktop: true });
  const [presence, setPresence] = useState<PresenceUser[]>([]);
  const [selectedUser, setSelectedUser] = useState<string | null>(null);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);
  const [auditWorkspace, setAuditWorkspace] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [_error, setError] = useState<string | null>(null);
  const [_success, setSuccess] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showAuditModal, setShowAuditModal] = useState(false);
  const [newUserForm, setNewUserForm] = useState({ username: '', pin: '', confirmPin: '', permission: 'worker' as 'viewer' | 'worker', allowedWorkspaces: [] as string[] });

  const clearMessages = () => { setError(null); setSuccess(null); };

  const loadUsers = useCallback(async () => {
    try {
      const data = await listCollabUsers();
      setUsers(data);
    } catch (e: any) {
      setError(e.message || 'Failed to load users');
    }
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const data = await getCollabSettings();
      setSettings(data);
    } catch (e: any) {
      setError(e.message || 'Failed to load settings');
    }
  }, []);

  const loadPresence = useCallback(async () => {
    try {
      const data = await getCollabPresence();
      setPresence(data.users);
    } catch (e: any) {
      // Silent - presence is optional
    }
  }, []);

  useEffect(() => {
    loadUsers();
    loadSettings();
    loadPresence();
    const interval = setInterval(() => {
      loadUsers();
      loadPresence();
    }, 10000);
    return () => clearInterval(interval);
  }, [loadUsers, loadSettings, loadPresence]);

  const handleSettingsChange = async (params: { lan_access?: boolean; log_on_desktop?: boolean }) => {
    clearMessages();
    setLoading(true);
    try {
      const newSettings = await updateCollabSettings(params);
      setSettings(newSettings);
      setSuccess('Settings saved');
      if (params.lan_access !== undefined && params.lan_access !== settings.lan_access) {
        try {
          if (typeof window !== 'undefined' && (window as any).__TAURI_INTERNALS__) {
            const { invoke } = await import('@tauri-apps/api/core');
            await invoke('collab_restart_sidecar');
            setSuccess('Settings saved. Sidecar restarted with new LAN access setting.');
          } else {
            setSuccess('Settings saved. Restart app to apply LAN access change.');
          }
        } catch (e) {
          console.warn('Sidecar restart failed:', e);
          setSuccess('Settings saved. Please restart app to apply LAN access change.');
        }
      }
    } catch (e: any) {
      setError(e.message || 'Failed to save settings');
    } finally {
      setLoading(false);
    }
  };

  const handleCreateUser = async () => {
    if (!newUserForm.username || !newUserForm.pin) {
      setError('Username and PIN required');
      return;
    }
    if (newUserForm.pin !== newUserForm.confirmPin) {
      setError('PINs do not match');
      return;
    }
    if (newUserForm.pin.length < 6) {
      setError('PIN must be at least 6 characters');
      return;
    }
    clearMessages();
    setLoading(true);
    try {
      await createCollabUser({ username: newUserForm.username, pin: newUserForm.pin, permission: newUserForm.permission, allowed_workspaces: newUserForm.allowedWorkspaces });
      setSuccess(`User "${newUserForm.username}" created`);
      setShowCreateModal(false);
      setNewUserForm({ username: '', pin: '', confirmPin: '', permission: 'worker', allowedWorkspaces: [] });
      loadUsers();
    } catch (e: any) {
      setError(e.message || 'Failed to create user');
    } finally {
      setLoading(false);
    }
  };

  const handleUpdateUser = async (username: string, params: { permission?: 'viewer' | 'worker'; allowed_workspaces?: string[] }) => {
    clearMessages();
    setLoading(true);
    try {
      await updateCollabUser(username, params);
      setSuccess(`User "${username}" updated`);
      loadUsers();
    } catch (e: any) {
      setError(e.message || 'Failed to update user');
    } finally {
      setLoading(false);
    }
  };

  const handleChangePin = async (username: string, newPin: string) => {
    if (!newPin || newPin.length < 6) {
      setError('PIN must be at least 6 characters');
      return;
    }
    clearMessages();
    setLoading(true);
    try {
      await changeCollabPin(username, newPin);
      setSuccess(`PIN changed for "${username}"`);
      loadUsers();
    } catch (e: any) {
      setError(e.message || 'Failed to change PIN');
    } finally {
      setLoading(false);
    }
  };

  const handleRevokeUser = async (username: string) => {
    if (!confirm(`Revoke user "${username}"? This invalidates their tokens immediately.`)) return;
    clearMessages();
    setLoading(true);
    try {
      await revokeCollabUser(username);
      setSuccess(`User "${username}" revoked`);
      loadUsers();
      loadPresence();
    } catch (e: any) {
      setError(e.message || 'Failed to revoke user');
    } finally {
      setLoading(false);
    }
  }

  const handleViewAudit = async (username: string) => {
    setSelectedUser(username);
    setAuditWorkspace('');
    setShowAuditModal(true);
    try {
      const data = await getCollabAudit(username);
      setAuditEvents(data.events);
    } catch (e: any) {
      setError(e.message || 'Failed to load audit');
    } finally {
      setLoading(false);
    }
  };

  const handleViewWorkspaceAudit = async (username: string, workspaceId: string) => {
    setSelectedUser(username);
    setAuditWorkspace(workspaceId);
    setShowAuditModal(true);
    try {
      const data = await getCollabAudit(username, workspaceId);
      setAuditEvents(data.events);
    } catch (e: any) {
      setError(e.message || 'Failed to load audit');
    } finally {
      setLoading(false);
    }
  };

  const lanUrl = t.colors.accent.primary ? `http://${window.location.hostname}:8765` : '';

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column', background: t.colors.bg.primary, color: t.colors.text.primary, padding: '24px', overflow: 'auto' }}>
      <h1 style={{ margin: '0 0 24px', fontSize: '24px', fontWeight: 600 }}>
        <Users style={{ width: 28, height: 28, verticalAlign: 'middle', marginRight: '10px' }} />
        Colab
      </h1>

      {/* LAN Access Toggle */}
      <div style={{ ...cardStyle(t), padding: '20px', marginBottom: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{ width: 40, height: 40, borderRadius: 8, background: settings.lan_access ? t.colors.accent.primary + '20' : t.colors.bg.secondary, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {settings.lan_access ? <Wifi style={{ width: 20, height: 20, color: t.colors.accent.primary }} /> : <WifiOff style={{ width: 20, height: 20, color: t.colors.text.muted }} />}
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 600 }}>LAN Access</h3>
              <p style={{ margin: '4px 0 0', fontSize: '13px', color: t.colors.text.muted }}>Allow remote users on LAN/Tailscale to connect</p>
            </div>
          </div>
          <label style={{ position: 'relative', width: 52, height: 28, borderRadius: 14, background: settings.lan_access ? t.colors.accent.primary : t.colors.border.primary, cursor: 'pointer', display: 'flex', alignItems: 'center', transition: 'background 0.2s' }}>
            <input 
              type="checkbox" 
              checked={settings.lan_access}
              onChange={(e) => handleSettingsChange({ lan_access: e.target.checked })}
              disabled={loading}
              style={{ position: 'absolute', opacity: 0, width: '100%', height: '100%', cursor: 'pointer' }}
            />
            <span style={{ position: 'absolute', left: settings.lan_access ? 26 : 2, top: 2, width: 24, height: 24, borderRadius: '50%', background: 'white', boxShadow: '0 2px 4px rgba(0,0,0,0.2)', transition: 'left 0.2s' }} />
          </label>
        </div>
        {settings.lan_access && (
          <div style={{ padding: '12px', background: t.colors.bg.secondary, borderRadius: '8px', border: `1px solid ${t.colors.border.primary}`, fontSize: '13px', fontFamily: 'monospace' }}>
            <strong>Your LAN URL:</strong> <code>{lanUrl}</code>
            <p style={{ margin: '8px 0 0', fontSize: '12px', color: t.colors.text.muted }}>Share this URL with collaborators on the same network</p>
          </div>
        )}
      </div>

      {/* Desktop Log Toggle */}
      <div style={{ ...cardStyle(t), padding: '20px', marginBottom: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{ width: 40, height: 40, borderRadius: 8, background: settings.log_on_desktop ? t.colors.success.primary + '20' : t.colors.bg.secondary, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <FileText style={{ width: 20, height: 20, color: settings.log_on_desktop ? t.colors.success.primary : t.colors.text.muted }} />
            </div>
            <div>
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 600 }}>Desktop Audit Logs</h3>
              <p style={{ margin: '4px 0 0', fontSize: '13px', color: t.colors.text.muted }}>Mirror audit logs to ~/Desktop/TTO-Collab-*.txt</p>
            </div>
          </div>
          <label style={{ position: 'relative', width: 52, height: 28, borderRadius: 14, background: settings.log_on_desktop ? t.colors.success.primary : t.colors.border.primary, cursor: 'pointer', display: 'flex', alignItems: 'center', transition: 'background 0.2s' }}>
            <input 
              type="checkbox" 
              checked={settings.log_on_desktop}
              onChange={(e) => handleSettingsChange({ log_on_desktop: e.target.checked })}
              disabled={loading}
              style={{ position: 'absolute', opacity: 0, width: '100%', height: '100%', cursor: 'pointer' }}
            />
            <span style={{ position: 'absolute', left: settings.log_on_desktop ? 26 : 2, top: 2, width: 24, height: 24, borderRadius: '50%', background: 'white', boxShadow: '0 2px 4px rgba(0,0,0,0.2)', transition: 'left 0.2s' }} />
          </label>
        </div>
      </div>

      {/* Users List */}
      <div style={{ ...cardStyle(t), padding: '0', flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', borderBottom: `1px solid ${t.colors.border.primary}` }}>
          <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 600 }}>Collaborators</h3>
          <button onClick={() => setShowCreateModal(true)} style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'primary'), display: 'flex', alignItems: 'center', gap: '6px' }}>
            <UserPlus style={{ width: 14, height: 14 }} />
            Add User
          </button>
        </div>

        <div style={{ flex: 1, overflow: 'auto', padding: '0 16px 16px' }}>
          {users.length === 0 ? (
            <div style={{ padding: '40px 20px', textAlign: 'center', color: t.colors.text.muted, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
              <Users style={{ width: 48, height: 48, opacity: 0.5 }} />
              <p>No collaborators yet</p>
              <p style={{ fontSize: '13px' }}>Click "Add User" to create an account for someone</p>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
              {users.map(user => {
                const isOnline = presence.some(p => p.username === user.username);
                return (
                  <div key={user.username} style={{ ...cardStyle(t), padding: '12px 16px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flex: 1, minWidth: 0 }}>
                      <div style={{ width: 36, height: 36, borderRadius: 8, background: user.permission === 'worker' ? t.colors.accent.primary + '20' : t.colors.warning.primary + '20', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                        {user.permission === 'worker' ? <Terminal style={{ width: 18, height: 18, color: t.colors.accent.primary }} /> : <Eye style={{ width: 18, height: 18, color: t.colors.warning.primary }} />}
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                          <span style={{ fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{user.username}</span>
                          <span style={{ fontSize: '10px', padding: '1px 6px', borderRadius: '3px', background: user.permission === 'worker' ? t.colors.accent.primary + '20' : t.colors.warning.primary + '20', color: user.permission === 'worker' ? t.colors.accent.primary : t.colors.warning.primary }}>{user.permission}</span>
                          {user.revoked && <span style={{ fontSize: '10px', padding: '1px 6px', borderRadius: '3px', background: t.colors.danger.primary + '20', color: t.colors.danger.primary }}>Revoked</span>}
                          <span style={{ width: 8, height: 8, borderRadius: '50%', background: isOnline ? t.colors.success.primary : t.colors.text.muted, boxShadow: isOnline ? `0 0 0 2px ${t.colors.success.primary}40` : 'none' }} />
                        </div>
                        <div style={{ fontSize: '11px', color: t.colors.text.muted, marginTop: '2px' }}>
                          {user.allowed_workspaces.length === 0 ? 'All workspaces' : user.allowed_workspaces.map(id => {
                            const ws = workspaces.find(w => w.id === id);
                            return ws ? ws.name : id;
                          }).join(', ')}
                        </div>
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                      <button onClick={() => handleViewAudit(user.username)} style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost'), padding: '6px 10px' }} title="View audit log">
                        <FileText style={{ width: 14, height: 14 }} />
                      </button>
                      <button onClick={() => handleUpdateUser(user.username, { permission: user.permission === 'worker' ? 'viewer' : 'worker' })} style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost'), padding: '6px 10px' }} title={user.permission === 'worker' ? 'Make viewer' : 'Make worker'}>
                        <Shield style={{ width: 14, height: 14 }} />
                      </button>
                      <button onClick={() => { const newPin = prompt('New PIN (6+ chars):'); if (newPin) handleChangePin(user.username, newPin); }} style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost'), padding: '6px 10px' }} title="Change PIN">
                        <Key style={{ width: 14, height: 14 }} />
                      </button>
                      <button onClick={() => handleRevokeUser(user.username)} style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'danger'), padding: '6px 10px' }} title="Revoke access (invalidates tokens)">
                        <UserMinus style={{ width: 14, height: 14 }} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Live Presence */}
      <div style={{ ...cardStyle(t), padding: '20px', marginBottom: '16px' }}>
        <h3 style={{ margin: '0 0 16px', fontSize: '16px', fontWeight: 600 }}>Live Presence</h3>
        {presence.length === 0 ? (
          <p style={{ margin: 0, color: t.colors.text.muted, textAlign: 'center', padding: '20px' }}>No active sessions</p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {presence.map(p => (
              <div key={p.username} style={{ display: 'flex', alignItems: 'center', gap: '12px', padding: '8px 12px', background: t.colors.bg.secondary, borderRadius: '8px', border: `1px solid ${t.colors.border.primary}` }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: t.colors.success.primary, boxShadow: `0 0 0 2px ${t.colors.success.primary}40` }} />
                <span style={{ fontWeight: 500 }}>{p.username}</span>
                <span style={{ fontSize: '11px', color: t.colors.text.muted, fontFamily: 'monospace' }}>{p.token_prefix}…</span>
                <span style={{ fontSize: '11px', color: t.colors.text.muted }}>({p.permission})</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Audit Log Viewer */}
      <div style={{ ...cardStyle(t), padding: '20px', flex: 1, display: 'flex', flexDirection: 'column', minHeight: 0 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
          <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 600 }}>Audit Log</h3>
          {selectedUser && (
            <select value={auditWorkspace} onChange={(e) => handleViewWorkspaceAudit(selectedUser, e.target.value)} style={{ ...inputBase(t), ...buttonSize(t, 'sm'), padding: '6px 10px', minWidth: '180px' }}>
              <option value="">All Workspaces</option>
              {workspaces.map(ws => <option key={ws.id} value={ws.id}>{ws.name}</option>)}
            </select>
          )}
        </div>
        {selectedUser ? (
          <div style={{ flex: 1, overflow: 'auto', fontSize: '12px', fontFamily: 'monospace', background: t.colors.bg.secondary, borderRadius: '8px', border: `1px solid ${t.colors.border.primary}` }}>
            {auditEvents.length === 0 ? (
              <div style={{ color: t.colors.text.muted, textAlign: 'center', padding: '40px' }}>No audit events</div>
            ) : (
              <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {auditEvents.slice().reverse().map((event, idx) => (
                  <div key={idx} style={{ padding: '8px 12px', background: t.colors.bg.secondary, borderRadius: '6px', border: `1px solid ${t.colors.border.primary}`, fontSize: '12px', fontFamily: 'monospace', display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
                    <span style={{ color: t.colors.text.muted, whiteSpace: 'nowrap', minWidth: '70px' }}>{formatDate(event.ts)}</span>
                    <span style={{ color: t.colors.accent.primary, whiteSpace: 'nowrap', minWidth: '100px' }}>{event.type}</span>
                    <span style={{ flex: 1, color: t.colors.text.primary, wordBreak: 'break-word' }}>{JSON.stringify(event.details)}</span>
                    {event.ws && <span style={{ color: t.colors.text.muted, fontSize: '11px' }}>ws: {event.ws}</span>}
                    {event.tty && <span style={{ color: t.colors.text.muted, fontSize: '11px' }}>tty: {event.tty}</span>}
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
          <div style={{ color: t.colors.text.muted, textAlign: 'center', padding: '40px' }}>Select a user to view audit log</div>
        )}
      </div>

      {/* Create User Modal */}
      {showCreateModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '20px' }} onClick={() => setShowCreateModal(false)}>
          <div style={{ background: t.colors.bg.primary, borderRadius: '12px', padding: '24px', minWidth: 400, maxWidth: '90vw', maxHeight: '90vh', overflow: 'auto', border: `1px solid ${t.colors.border.primary}`, boxShadow: '0 20px 40px rgba(0,0,0,0.3)' }} onClick={e => e.stopPropagation()}>
            <h2 style={{ margin: '0 0 16px', fontSize: '20px', fontWeight: 600 }}>Add Collaborator</h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '13px', marginBottom: '6px' }}>Username</label>
                <input value={newUserForm.username} onChange={(e) => setNewUserForm({ ...newUserForm, username: e.target.value })} style={{ ...inputBase(t), width: '100%', padding: '10px 12px' }} placeholder="username" />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '13px', marginBottom: '6px' }}>PIN (6+ characters)</label>
                <input type="password" value={newUserForm.pin} onChange={(e) => setNewUserForm({ ...newUserForm, pin: e.target.value })} style={{ ...inputBase(t), width: '100%', padding: '10px 12px' }} placeholder="••••••" />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '13px', marginBottom: '6px' }}>Confirm PIN</label>
                <input type="password" value={newUserForm.confirmPin} onChange={(e) => setNewUserForm({ ...newUserForm, confirmPin: e.target.value })} style={{ ...inputBase(t), width: '100%', padding: '10px 12px' }} placeholder="••••••" />
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '13px', marginBottom: '6px' }}>Permission</label>
                <select value={newUserForm.permission} onChange={(e) => setNewUserForm({ ...newUserForm, permission: e.target.value as 'viewer' | 'worker' })} style={{ ...inputBase(t), width: '100%', padding: '10px 12px' }}>
                  <option value="viewer">Viewer (read-only)</option>
                  <option value="worker">Worker (full access)</option>
                </select>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '13px', marginBottom: '8px' }}>Allowed Workspaces</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                  {workspaces.map(ws => (
                    <label key={ws.id} style={{ display: 'flex', alignItems: 'center', gap: '6px', padding: '6px 10px', background: newUserForm.allowedWorkspaces.includes(ws.id) ? t.colors.accent.primary + '20' : t.colors.bg.secondary, border: `1px solid ${newUserForm.allowedWorkspaces.includes(ws.id) ? t.colors.accent.primary : t.colors.border.primary}`, borderRadius: '6px', cursor: 'pointer', fontSize: '12px' }}>
                      <input type="checkbox" checked={newUserForm.allowedWorkspaces.includes(ws.id)} onChange={(e) => setNewUserForm({ ...newUserForm, allowedWorkspaces: e.target.checked ? [...newUserForm.allowedWorkspaces, ws.id] : newUserForm.allowedWorkspaces.filter(id => id !== ws.id) })} />
                      {ws.name}
                    </label>
                  ))}
                </div>
                <p style={{ margin: '8px 0 0', fontSize: '12px', color: t.colors.text.muted }}>Leave empty for all workspaces</p>
              </div>
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '12px', marginTop: '8px' }}>
                <button onClick={() => setShowCreateModal(false)} style={{ ...buttonBase(t), ...buttonSize(t, 'md'), ...buttonVariant(t, 'ghost') }}>Cancel</button>
                <button onClick={handleCreateUser} disabled={loading} style={{ ...buttonBase(t), ...buttonSize(t, 'md'), ...buttonVariant(t, 'primary') }}>{loading ? 'Creating…' : 'Create User'}</button>
              </div>
            </div>
            <p style={{ margin: '16px 0 0', fontSize: '12px', color: t.colors.text.muted }}>PIN is hashed with PBKDF2-SHA256. Sessions expire in 7 days.</p>
        </div>
          </div>
        )}

      {/* Audit Modal */}
      {showAuditModal && (
        <div style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, padding: '20px' }} onClick={() => setShowAuditModal(false)}>
          <div style={{ background: t.colors.bg.primary, borderRadius: '12px', padding: '24px', width: '90vw', maxWidth: 800, maxHeight: '90vh', overflow: 'auto', border: `1px solid ${t.colors.border.primary}`, boxShadow: '0 20px 40px rgba(0,0,0,0.3)' }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '16px' }}>
              <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 600 }}>Audit Log for {selectedUser}</h2>
              <button onClick={() => setShowAuditModal(false)} style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost') }}>
                <X style={{ width: 18, height: 18 }} />
              </button>
            </div>
            {auditEvents.length === 0 ? (
              <p style={{ color: t.colors.text.muted, textAlign: 'center', padding: '40px' }}>No audit events</p>
            ) : (
              <div style={{ fontSize: '12px', fontFamily: 'monospace', background: t.colors.bg.secondary, borderRadius: '8px', border: `1px solid ${t.colors.border.primary}` }}>
                <div style={{ padding: '16px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {auditEvents.slice().reverse().map((event, idx) => (
                    <div key={idx} style={{ padding: '8px 12px', background: t.colors.bg.secondary, borderRadius: '6px', border: `1px solid ${t.colors.border.primary}`, fontSize: '12px', fontFamily: 'monospace', display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
                      <span style={{ color: t.colors.text.muted, whiteSpace: 'nowrap', minWidth: '70px' }}>{formatDate(event.ts)}</span>
                      <span style={{ color: t.colors.accent.primary, whiteSpace: 'nowrap', minWidth: '100px' }}>{event.type}</span>
                      <span style={{ flex: 1, color: t.colors.text.primary, wordBreak: 'break-word' }}>{JSON.stringify(event.details)}</span>
                      {event.ws && <span style={{ color: t.colors.text.muted, fontSize: '11px' }}>ws: {event.ws}</span>}
                      {event.tty && <span style={{ color: t.colors.text.muted, fontSize: '11px' }}>tty: {event.tty}</span>}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
        )}
    </div>
  );
}
