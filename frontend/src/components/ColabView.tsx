"use client";

import { useState, useEffect, useCallback } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { buttonBase, buttonSize, buttonVariant, inputBase, cardStyle, scrollbarStyle } from '@/lib/theme';
import { 
  Users, UserPlus, UserMinus, Wifi, WifiOff, 
  Terminal, FileText, Eye, Key,
  Shield, X, Copy, Check, Activity, Radio, AlertCircle, CheckCircle2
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
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showAuditModal, setShowAuditModal] = useState(false);
  const [newUserForm, setNewUserForm] = useState({ username: '', pin: '', confirmPin: '', permission: 'worker' as 'viewer' | 'worker', allowedWorkspaces: [] as string[] });

  const clearMessages = () => { setError(null); setSuccess(null); };

  useEffect(() => {
    if (success) {
      const timer = setTimeout(() => setSuccess(null), 4000);
      return () => clearTimeout(timer);
    }
  }, [success]);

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

  const lanUrl = typeof window !== 'undefined' ? `http://${window.location.hostname || 'localhost'}:8765` : 'http://localhost:8765';

  const handleCopyUrl = async () => {
    if (!lanUrl) return;
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(lanUrl);
        setCopiedUrl(true);
        setTimeout(() => setCopiedUrl(false), 2000);
      }
    } catch (err) {
      console.warn('Failed to copy URL:', err);
    }
  };

  const handleSelectUserAudit = async (username: string) => {
    setSelectedUser(username);
    setAuditWorkspace('');
    if (!username) {
      setAuditEvents([]);
      return;
    }
    setLoading(true);
    try {
      const data = await getCollabAudit(username);
      setAuditEvents(data.events);
    } catch (e: any) {
      setError(e.message || 'Failed to load audit');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      style={{
        height: '100%',
        overflowY: 'auto',
        overflowX: 'hidden',
        background: t.colors.bg.primary,
        color: t.colors.text.primary,
        padding: '28px 32px 56px',
        boxSizing: 'border-box',
        ...scrollbarStyle(t),
      }}
    >
      <div
        style={{
          maxWidth: '1280px',
          margin: '0 auto',
          display: 'flex',
          flexDirection: 'column',
          gap: '24px',
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '16px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <div
                style={{
                  width: 38,
                  height: 38,
                  borderRadius: 10,
                  background: t.colors.accent.primary + '18',
                  border: `1px solid ${t.colors.accent.primary}33`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Users style={{ width: 22, height: 22, color: t.colors.accent.primary }} />
              </div>
              <h1 style={{ margin: 0, fontSize: '24px', fontWeight: 700, letterSpacing: '-0.02em' }}>
                Colab & Remote Access
              </h1>
            </div>
            <p style={{ margin: '6px 0 0', fontSize: '13px', color: t.colors.text.muted, lineHeight: '1.5' }}>
              Manage remote collaborator access, secure PIN tokens, live terminal presence, and external audit logs.
            </p>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <button
              onClick={() => setShowCreateModal(true)}
              style={{
                ...buttonBase(t),
                ...buttonSize(t, 'md'),
                ...buttonVariant(t, 'primary'),
                display: 'inline-flex',
                alignItems: 'center',
                gap: '8px',
                fontWeight: 600,
              }}
            >
              <UserPlus style={{ width: 16, height: 16 }} />
              Add Collaborator
            </button>
          </div>
        </div>

        {/* Status / Feedback Banners */}
        {error && (
          <div
            style={{
              padding: '12px 16px',
              borderRadius: '8px',
              background: t.colors.danger.primary + '15',
              border: `1px solid ${t.colors.danger.primary}40`,
              color: t.colors.danger.primary,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: '13px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <AlertCircle style={{ width: 18, height: 18, flexShrink: 0 }} />
              <span>{error}</span>
            </div>
            <button
              onClick={() => setError(null)}
              style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', padding: 4 }}
            >
              <X style={{ width: 14, height: 14 }} />
            </button>
          </div>
        )}

        {success && (
          <div
            style={{
              padding: '12px 16px',
              borderRadius: '8px',
              background: t.colors.success.primary + '15',
              border: `1px solid ${t.colors.success.primary}40`,
              color: t.colors.success.primary,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: '13px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <CheckCircle2 style={{ width: 18, height: 18, flexShrink: 0 }} />
              <span>{success}</span>
            </div>
            <button
              onClick={() => setSuccess(null)}
              style={{ background: 'transparent', border: 'none', color: 'inherit', cursor: 'pointer', padding: 4 }}
            >
              <X style={{ width: 14, height: 14 }} />
            </button>
          </div>
        )}

        {/* Settings Grid (Top Row) */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))',
            gap: '18px',
          }}
        >
          {/* LAN Access Card */}
          <div
            style={{
              ...cardStyle(t),
              padding: '20px 22px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              minHeight: '170px',
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 10,
                      background: settings.lan_access ? t.colors.accent.primary + '20' : t.colors.bg.tertiary,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    {settings.lan_access ? (
                      <Wifi style={{ width: 20, height: 20, color: t.colors.accent.primary }} />
                    ) : (
                      <WifiOff style={{ width: 20, height: 20, color: t.colors.text.muted }} />
                    )}
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>LAN & Remote Access</h3>
                    <p style={{ margin: '3px 0 0', fontSize: '12px', color: t.colors.text.muted }}>
                      Allow remote browsers on local LAN / Tailscale to connect
                    </p>
                  </div>
                </div>
                <label
                  style={{
                    position: 'relative',
                    width: 48,
                    height: 26,
                    borderRadius: 13,
                    background: settings.lan_access ? t.colors.accent.primary : t.colors.border.primary,
                    cursor: loading ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    transition: 'background 0.2s',
                    flexShrink: 0,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={settings.lan_access}
                    onChange={(e) => handleSettingsChange({ lan_access: e.target.checked })}
                    disabled={loading}
                    style={{ position: 'absolute', opacity: 0, width: '100%', height: '100%', cursor: 'pointer' }}
                  />
                  <span
                    style={{
                      position: 'absolute',
                      left: settings.lan_access ? 24 : 2,
                      top: 2,
                      width: 22,
                      height: 22,
                      borderRadius: '50%',
                      background: 'white',
                      boxShadow: '0 2px 4px rgba(0,0,0,0.25)',
                      transition: 'left 0.2s',
                    }}
                  />
                </label>
              </div>
            </div>

            {settings.lan_access ? (
              <div
                style={{
                  marginTop: '12px',
                  padding: '10px 14px',
                  background: t.colors.bg.tertiary,
                  borderRadius: '8px',
                  border: `1px solid ${t.colors.border.subtle}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '10px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                  <Radio style={{ width: 14, height: 14, color: t.colors.success.primary, flexShrink: 0 }} />
                  <code style={{ fontSize: '12px', color: t.colors.accent.primary, fontFamily: t.fontFamily.mono, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {lanUrl}
                  </code>
                </div>
                <button
                  onClick={handleCopyUrl}
                  style={{
                    ...buttonBase(t),
                    ...buttonSize(t, 'sm'),
                    ...buttonVariant(t, copiedUrl ? 'primary' : 'ghost'),
                    padding: '4px 8px',
                    fontSize: '11px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    flexShrink: 0,
                  }}
                  title="Copy LAN URL"
                >
                  {copiedUrl ? <Check style={{ width: 12, height: 12 }} /> : <Copy style={{ width: 12, height: 12 }} />}
                  {copiedUrl ? 'Copied' : 'Copy'}
                </button>
              </div>
            ) : (
              <div style={{ fontSize: '12px', color: t.colors.text.muted, marginTop: '8px' }}>
                Sidecar runs on localhost only when LAN access is disabled.
              </div>
            )}
          </div>

          {/* Desktop Audit Log Card */}
          <div
            style={{
              ...cardStyle(t),
              padding: '20px 22px',
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              minHeight: '170px',
            }}
          >
            <div>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    style={{
                      width: 40,
                      height: 40,
                      borderRadius: 10,
                      background: settings.log_on_desktop ? t.colors.success.primary + '20' : t.colors.bg.tertiary,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <FileText
                      style={{
                        width: 20,
                        height: 20,
                        color: settings.log_on_desktop ? t.colors.success.primary : t.colors.text.muted,
                      }}
                    />
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>Desktop Audit Logs</h3>
                    <p style={{ margin: '3px 0 0', fontSize: '12px', color: t.colors.text.muted }}>
                      Mirror audit records to ~/Desktop/TTO-Collab-*.txt
                    </p>
                  </div>
                </div>
                <label
                  style={{
                    position: 'relative',
                    width: 48,
                    height: 26,
                    borderRadius: 13,
                    background: settings.log_on_desktop ? t.colors.success.primary : t.colors.border.primary,
                    cursor: loading ? 'not-allowed' : 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    transition: 'background 0.2s',
                    flexShrink: 0,
                  }}
                >
                  <input
                    type="checkbox"
                    checked={settings.log_on_desktop}
                    onChange={(e) => handleSettingsChange({ log_on_desktop: e.target.checked })}
                    disabled={loading}
                    style={{ position: 'absolute', opacity: 0, width: '100%', height: '100%', cursor: 'pointer' }}
                  />
                  <span
                    style={{
                      position: 'absolute',
                      left: settings.log_on_desktop ? 24 : 2,
                      top: 2,
                      width: 22,
                      height: 22,
                      borderRadius: '50%',
                      background: 'white',
                      boxShadow: '0 2px 4px rgba(0,0,0,0.25)',
                      transition: 'left 0.2s',
                    }}
                  />
                </label>
              </div>
            </div>

            <div
              style={{
                marginTop: '12px',
                padding: '10px 14px',
                background: t.colors.bg.tertiary,
                borderRadius: '8px',
                border: `1px solid ${t.colors.border.subtle}`,
                fontSize: '12px',
                color: t.colors.text.secondary,
              }}
            >
              Status:{' '}
              <strong style={{ color: settings.log_on_desktop ? t.colors.success.primary : t.colors.text.muted }}>
                {settings.log_on_desktop ? 'Logging Active' : 'Disabled'}
              </strong>{' '}
              — writes timestamped plaintext command records.
            </div>
          </div>
        </div>

        {/* Collaborators and Live Presence Grid */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))',
            gap: '20px',
          }}
        >
          {/* Collaborators Card */}
          <div
            style={{
              ...cardStyle(t),
              padding: 0,
              minHeight: '340px',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: t.shadow.sm,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '16px 20px',
                borderBottom: `1px solid ${t.colors.border.primary}`,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Users style={{ width: 18, height: 18, color: t.colors.accent.primary }} />
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>Collaborators</h3>
                <span
                  style={{
                    fontSize: '11px',
                    padding: '2px 8px',
                    borderRadius: '10px',
                    background: t.colors.bg.tertiary,
                    color: t.colors.text.secondary,
                    fontWeight: 600,
                  }}
                >
                  {users.length}
                </span>
              </div>
              <button
                onClick={() => setShowCreateModal(true)}
                style={{
                  ...buttonBase(t),
                  ...buttonSize(t, 'sm'),
                  ...buttonVariant(t, 'ghost'),
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                }}
              >
                <UserPlus style={{ width: 14, height: 14 }} />
                Add User
              </button>
            </div>

            <div style={{ flex: 1, padding: '16px', overflowY: 'auto', ...scrollbarStyle(t) }}>
              {users.length === 0 ? (
                <div
                  style={{
                    padding: '48px 24px',
                    textAlign: 'center',
                    color: t.colors.text.muted,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    minHeight: '220px',
                  }}
                >
                  <div
                    style={{
                      width: 56,
                      height: 56,
                      borderRadius: '50%',
                      background: t.colors.bg.tertiary,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      marginBottom: '14px',
                    }}
                  >
                    <Users style={{ width: 28, height: 28, color: t.colors.text.muted, opacity: 0.8 }} />
                  </div>
                  <h4 style={{ margin: '0 0 6px', fontSize: '15px', fontWeight: 600, color: t.colors.text.primary }}>
                    No collaborators yet
                  </h4>
                  <p style={{ margin: '0 0 18px', fontSize: '13px', maxWidth: '320px', lineHeight: '1.4' }}>
                    Create collaborator accounts with Worker or Viewer roles to allow team members to connect.
                  </p>
                  <button
                    onClick={() => setShowCreateModal(true)}
                    style={{
                      ...buttonBase(t),
                      ...buttonSize(t, 'sm'),
                      ...buttonVariant(t, 'primary'),
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                    }}
                  >
                    <UserPlus style={{ width: 14, height: 14 }} />
                    Add First Collaborator
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  {users.map((user) => {
                    const isOnline = presence.some((p) => p.username === user.username);
                    const isWorker = user.permission === 'worker';
                    return (
                      <div
                        key={user.username}
                        style={{
                          padding: '12px 14px',
                          background: t.colors.bg.secondary,
                          borderRadius: '8px',
                          border: `1px solid ${t.colors.border.subtle}`,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '12px',
                          flexWrap: 'wrap',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0, flex: 1 }}>
                          <div
                            style={{
                              width: 36,
                              height: 36,
                              borderRadius: 8,
                              background: isWorker ? t.colors.accent.primary + '20' : t.colors.warning.primary + '20',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0,
                            }}
                          >
                            {isWorker ? (
                              <Terminal style={{ width: 18, height: 18, color: t.colors.accent.primary }} />
                            ) : (
                              <Eye style={{ width: 18, height: 18, color: t.colors.warning.primary }} />
                            )}
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                              <span style={{ fontWeight: 600, fontSize: '14px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                {user.username}
                              </span>
                              <span
                                style={{
                                  fontSize: '10px',
                                  textTransform: 'uppercase',
                                  fontWeight: 700,
                                  padding: '2px 6px',
                                  borderRadius: '4px',
                                  background: isWorker ? t.colors.accent.primary + '20' : t.colors.warning.primary + '20',
                                  color: isWorker ? t.colors.accent.primary : t.colors.warning.primary,
                                }}
                              >
                                {user.permission}
                              </span>
                              {user.revoked && (
                                <span
                                  style={{
                                    fontSize: '10px',
                                    fontWeight: 700,
                                    padding: '2px 6px',
                                    borderRadius: '4px',
                                    background: t.colors.danger.primary + '20',
                                    color: t.colors.danger.primary,
                                  }}
                                >
                                  Revoked
                                </span>
                              )}
                              <span
                                style={{
                                  width: 8,
                                  height: 8,
                                  borderRadius: '50%',
                                  background: isOnline ? t.colors.success.primary : t.colors.text.muted,
                                  boxShadow: isOnline ? `0 0 0 2px ${t.colors.success.primary}40` : 'none',
                                }}
                                title={isOnline ? 'Online' : 'Offline'}
                              />
                            </div>
                            <div style={{ fontSize: '11px', color: t.colors.text.muted, marginTop: '2px' }}>
                              {user.allowed_workspaces.length === 0
                                ? 'All workspaces'
                                : user.allowed_workspaces
                                    .map((id) => {
                                      const ws = workspaces.find((w) => w.id === id);
                                      return ws ? ws.name : id;
                                    })
                                    .join(', ')}
                            </div>
                          </div>
                        </div>

                        <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                          <button
                            onClick={() => handleViewAudit(user.username)}
                            style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost'), padding: '6px 8px' }}
                            title="Inspect Audit Log"
                          >
                            <FileText style={{ width: 14, height: 14 }} />
                          </button>
                          <button
                            onClick={() =>
                              handleUpdateUser(user.username, {
                                permission: user.permission === 'worker' ? 'viewer' : 'worker',
                              })
                            }
                            style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost'), padding: '6px 8px' }}
                            title={user.permission === 'worker' ? 'Change to Viewer (read-only)' : 'Change to Worker (full access)'}
                          >
                            <Shield style={{ width: 14, height: 14 }} />
                          </button>
                          <button
                            onClick={() => {
                              const newPin = prompt('Enter new PIN (6+ chars):');
                              if (newPin) handleChangePin(user.username, newPin);
                            }}
                            style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'ghost'), padding: '6px 8px' }}
                            title="Change PIN"
                          >
                            <Key style={{ width: 14, height: 14 }} />
                          </button>
                          <button
                            onClick={() => handleRevokeUser(user.username)}
                            style={{ ...buttonBase(t), ...buttonSize(t, 'sm'), ...buttonVariant(t, 'danger'), padding: '6px 8px' }}
                            title="Revoke access immediately"
                          >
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

          {/* Live Presence Card */}
          <div
            style={{
              ...cardStyle(t),
              padding: 0,
              minHeight: '340px',
              display: 'flex',
              flexDirection: 'column',
              boxShadow: t.shadow.sm,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '16px 20px',
                borderBottom: `1px solid ${t.colors.border.primary}`,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Activity style={{ width: 18, height: 18, color: t.colors.success.primary }} />
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>Live Presence</h3>
                <span
                  style={{
                    fontSize: '11px',
                    padding: '2px 8px',
                    borderRadius: '10px',
                    background: presence.length > 0 ? t.colors.success.primary + '20' : t.colors.bg.tertiary,
                    color: presence.length > 0 ? t.colors.success.primary : t.colors.text.secondary,
                    fontWeight: 600,
                  }}
                >
                  {presence.length} active
                </span>
              </div>
            </div>

            <div style={{ flex: 1, padding: '16px', overflowY: 'auto', ...scrollbarStyle(t) }}>
              {presence.length === 0 ? (
                <div
                  style={{
                    padding: '48px 24px',
                    textAlign: 'center',
                    color: t.colors.text.muted,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    minHeight: '220px',
                  }}
                >
                  <div
                    style={{
                      width: 56,
                      height: 56,
                      borderRadius: '50%',
                      background: t.colors.bg.tertiary,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      marginBottom: '14px',
                    }}
                  >
                    <Activity style={{ width: 28, height: 28, color: t.colors.text.muted, opacity: 0.8 }} />
                  </div>
                  <h4 style={{ margin: '0 0 6px', fontSize: '15px', fontWeight: 600, color: t.colors.text.primary }}>
                    No active remote sessions
                  </h4>
                  <p style={{ margin: 0, fontSize: '13px', maxWidth: '300px', lineHeight: '1.4' }}>
                    When collaborators authenticate and connect to terminals, their active presence will be reported here in real time.
                  </p>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {presence.map((p) => (
                    <div
                      key={p.username + p.token_prefix}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '12px',
                        padding: '12px 14px',
                        background: t.colors.bg.secondary,
                        borderRadius: '8px',
                        border: `1px solid ${t.colors.border.subtle}`,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <span
                          style={{
                            width: 8,
                            height: 8,
                            borderRadius: '50%',
                            background: t.colors.success.primary,
                            boxShadow: `0 0 0 2px ${t.colors.success.primary}40`,
                          }}
                        />
                        <span style={{ fontWeight: 600, fontSize: '13px' }}>{p.username}</span>
                        <code
                          style={{
                            fontSize: '11px',
                            color: t.colors.text.muted,
                            fontFamily: t.fontFamily.mono,
                            background: t.colors.bg.tertiary,
                            padding: '2px 6px',
                            borderRadius: '4px',
                          }}
                        >
                          {p.token_prefix}…
                        </code>
                      </div>
                      <span
                        style={{
                          fontSize: '11px',
                          textTransform: 'uppercase',
                          fontWeight: 600,
                          color: p.permission === 'worker' ? t.colors.accent.primary : t.colors.warning.primary,
                        }}
                      >
                        {p.permission}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Audit Log Section */}
        <div
          style={{
            ...cardStyle(t),
            padding: 0,
            minHeight: '340px',
            display: 'flex',
            flexDirection: 'column',
            boxShadow: t.shadow.sm,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              padding: '16px 20px',
              borderBottom: `1px solid ${t.colors.border.primary}`,
              flexWrap: 'wrap',
              gap: '12px',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <FileText style={{ width: 18, height: 18, color: t.colors.accent.primary }} />
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>Audit Trail & Activity Log</h3>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <select
                value={selectedUser || ''}
                onChange={(e) => handleSelectUserAudit(e.target.value)}
                style={{
                  ...inputBase(t),
                  ...buttonSize(t, 'sm'),
                  padding: '6px 12px',
                  minWidth: '160px',
                  fontSize: '12px',
                }}
              >
                <option value="">Select Collaborator…</option>
                {users.map((u) => (
                  <option key={u.username} value={u.username}>
                    {u.username}
                  </option>
                ))}
              </select>

              {selectedUser && (
                <select
                  value={auditWorkspace}
                  onChange={(e) => handleViewWorkspaceAudit(selectedUser, e.target.value)}
                  style={{
                    ...inputBase(t),
                    ...buttonSize(t, 'sm'),
                    padding: '6px 12px',
                    minWidth: '160px',
                    fontSize: '12px',
                  }}
                >
                  <option value="">All Workspaces</option>
                  {workspaces.map((ws) => (
                    <option key={ws.id} value={ws.id}>
                      {ws.name}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </div>

          <div style={{ flex: 1, padding: '16px', display: 'flex', flexDirection: 'column' }}>
            {selectedUser ? (
              <div
                style={{
                  flex: 1,
                  maxHeight: '360px',
                  overflowY: 'auto',
                  fontSize: '12px',
                  fontFamily: t.fontFamily.mono,
                  background: t.colors.bg.secondary,
                  borderRadius: '8px',
                  border: `1px solid ${t.colors.border.subtle}`,
                  padding: '12px',
                  ...scrollbarStyle(t),
                }}
              >
                {auditEvents.length === 0 ? (
                  <div style={{ color: t.colors.text.muted, textAlign: 'center', padding: '40px' }}>
                    No audit events recorded for <strong>{selectedUser}</strong>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {auditEvents
                      .slice()
                      .reverse()
                      .map((event, idx) => (
                        <div
                          key={idx}
                          style={{
                            padding: '8px 12px',
                            background: t.colors.bg.tertiary,
                            borderRadius: '6px',
                            border: `1px solid ${t.colors.border.subtle}`,
                            fontSize: '12px',
                            fontFamily: t.fontFamily.mono,
                            display: 'flex',
                            gap: '12px',
                            alignItems: 'flex-start',
                            flexWrap: 'wrap',
                          }}
                        >
                          <span style={{ color: t.colors.text.muted, whiteSpace: 'nowrap', minWidth: '70px' }}>
                            {formatDate(event.ts)}
                          </span>
                          <span
                            style={{
                              color: t.colors.accent.primary,
                              whiteSpace: 'nowrap',
                              fontWeight: 600,
                              minWidth: '90px',
                            }}
                          >
                            {event.type}
                          </span>
                          <span style={{ flex: 1, color: t.colors.text.primary, wordBreak: 'break-word', minWidth: '180px' }}>
                            {JSON.stringify(event.details)}
                          </span>
                          {event.ws && (
                            <span style={{ color: t.colors.text.muted, fontSize: '11px', background: t.colors.bg.primary, padding: '1px 6px', borderRadius: '4px' }}>
                              ws: {event.ws}
                            </span>
                          )}
                          {event.tty && (
                            <span style={{ color: t.colors.text.muted, fontSize: '11px', background: t.colors.bg.primary, padding: '1px 6px', borderRadius: '4px' }}>
                              tty: {event.tty}
                            </span>
                          )}
                        </div>
                      ))}
                  </div>
                )}
              </div>
            ) : (
              <div
                style={{
                  color: t.colors.text.muted,
                  textAlign: 'center',
                  padding: '48px 24px',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <FileText style={{ width: 32, height: 32, opacity: 0.4, marginBottom: '10px' }} />
                <p style={{ margin: 0, fontSize: '13px' }}>
                  Select a collaborator above or click their audit icon (📄) to inspect recorded command events.
                </p>
              </div>
            )}
          </div>
        </div>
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
