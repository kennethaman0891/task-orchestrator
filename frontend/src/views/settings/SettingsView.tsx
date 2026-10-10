'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { useTheme } from '@/contexts/ThemeContext';
import { buttonBase, buttonSize, buttonVariant } from '@/lib/theme';
import { THEMES, type Workspace, type View } from '@/lib/workspace';
import {
  getOwnerProfile,
  setOwnerProfile,
  setOwnerPlan,
  getCollabSettings,
  updateCollabSettings,
  listCollabUsers,
  type OwnerProfile,
  type CollabSettings,
  type CollabUser,
} from '@/lib/collab';
import type { UnifiedTerminal } from '@/types';
import {
  Settings,
  User,
  CreditCard,
  Sparkles,
  Palette,
  Network,
  Shield,
  Check,
  ArrowLeft,
  RefreshCw,
  Copy,
  Users,
  Building2,
  HardDrive,
  Terminal,
  CheckCircle2,
  Lock,
} from 'lucide-react';

interface SettingsViewProps {
  onView: (v: View) => void;
  onToast?: (msg: string, error?: boolean) => void;
  connected?: boolean;
  workspaces?: Workspace[];
  terminals?: Record<string, UnifiedTerminal>;
  previousView?: View;
}

type SettingsTab = 'account' | 'plans' | 'appearance' | 'network' | 'system';

interface PlanDetail {
  id: 'paid' | 'pro' | 'plus';
  name: string;
  badge?: string;
  tagline: string;
  monthlyPrice: number;
  annualPrice: number;
  highlight?: boolean;
  description: string;
  features: { label: string; highlight?: boolean }[];
  limits: {
    workspaces: string;
    terminals: string;
    collaborators: string;
    citySimulation: string;
    custom3dModels: string;
    aiAgents: string;
    smtpEmail: string;
  };
}

const PLANS: PlanDetail[] = [
  {
    id: 'paid',
    name: 'Paid',
    tagline: 'Standard Developer Tier',
    monthlyPrice: 12,
    annualPrice: 10,
    description: 'Core native terminal power and developer workspace orchestration for focused engineers.',
    features: [
      { label: 'Up to 16 Concurrent Terminal PTY Panes' },
      { label: '8 Configurable Dedicated Workspaces' },
      { label: '3D Developer City Visualizer (Standard Models & Flora)' },
      { label: 'Local AI Code Reviews & Terminal Suggestions' },
      { label: 'Local LAN Collaboration (Up to 2 Guest Seats)' },
      { label: 'Standard Keyboard Shortcuts & Layout Presets' },
      { label: 'Community Forum & Local Telemetry' },
    ],
    limits: {
      workspaces: '8 Workspaces',
      terminals: '16 PTY Panes',
      collaborators: '2 LAN Guests',
      citySimulation: 'Standard 3D City',
      custom3dModels: 'Basic Presets',
      aiAgents: 'Single Agent Review',
      smtpEmail: 'Manual Link Sharing',
    },
  },
  {
    id: 'pro',
    name: 'Pro',
    badge: 'MOST POPULAR',
    tagline: 'Power Orchestration & Living 3D City',
    monthlyPrice: 29,
    annualPrice: 24,
    highlight: true,
    description: 'Supercharged autonomous agents, living 3D city simulator, and instant 2D-to-3D volumetric models.',
    features: [
      { label: 'Unlimited Dedicated Workspaces & Terminal Panes', highlight: true },
      { label: 'Living 3D City Simulation: Vehicles, Flapping Birds, Weather & Fireflies', highlight: true },
      { label: 'Client-Side 2D-to-3D Image Volumetric Customizer (Zero API Keys)', highlight: true },
      { label: 'Day / Night Celestial Lighting: 3D Sun, Corona, Moon & Stars', highlight: true },
      { label: 'Autonomous Multi-Agent Copilot: Jarvis & OpenDots Parallel Run', highlight: true },
      { label: 'Up to 10 Concurrent LAN Collaborators with 1-Click Magic Links' },
      { label: 'Live Git & Workspace File Synchronization' },
      { label: 'Priority Sidecar Compute & Real-time Telemetry' },
    ],
    limits: {
      workspaces: 'Unlimited',
      terminals: 'Unlimited Panes',
      collaborators: '10 Collaborators',
      citySimulation: 'Living 3D City (Vehicles, Birds, Sun/Moon)',
      custom3dModels: 'Instant 2D-to-3D Volumetric (No API Keys)',
      aiAgents: 'Multi-Agent Parallel Swarm',
      smtpEmail: 'Magic Links + Access PIN',
    },
  },
  {
    id: 'plus',
    name: 'Plus',
    badge: 'ENTERPRISE',
    tagline: 'Team Hub & Automated Dispatch',
    monthlyPrice: 79,
    annualPrice: 64,
    description: 'Enterprise team collaboration with automated SMTP email delivery, sandboxes, and audit vault.',
    features: [
      { label: 'Everything in Pro, plus:', highlight: true },
      { label: 'Unlimited Team Collaborators with Role-Based Access Control', highlight: true },
      { label: 'Automated SMTP Email Dispatch (1-Click Direct to Inboxes)', highlight: true },
      { label: 'Multi-tenant Workspace Sandboxing & Network Isolation', highlight: true },
      { label: 'Immutable Security Audit Log & Real-Time Presence Mesh', highlight: true },
      { label: 'Dedicated Remote Tunnel Gateway & Custom Domain Routing' },
      { label: 'Custom Skyline 3D City Themes & Organization Presets' },
      { label: '24/7 Priority Architecture Support & SLA' },
    ],
    limits: {
      workspaces: 'Unlimited Sandboxes',
      terminals: 'Unlimited Panes',
      collaborators: 'Unlimited Team Seats',
      citySimulation: 'Custom Skyline & Living Simulation',
      custom3dModels: 'Unlimited 3D Volumetric Assets',
      aiAgents: 'Swarm Orchestration + Custom Models',
      smtpEmail: 'Direct Automated SMTP Dispatch',
    },
  },
];

export function SettingsView({
  onView,
  onToast,
  connected = true,
  workspaces = [],
  terminals = {},
  previousView = 'workspace',
}: SettingsViewProps) {
  const { theme: t, setTheme } = useTheme();

  // Active navigation tab
  const [activeTab, setActiveTab] = useState<SettingsTab>('account');

  // Billing toggle (monthly / annual)
  const [annualBilling, setAnnualBilling] = useState(true);

  // Profile data
  const [owner, setOwner] = useState<OwnerProfile | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [switchingPlan, setSwitchingPlan] = useState<string | null>(null);

  // Form states
  const [nameDraft, setNameDraft] = useState('');
  const [emailDraft, setEmailDraft] = useState('');
  const [instanceDraft, setInstanceDraft] = useState('');
  const [taglineDraft, setTaglineDraft] = useState('');

  // Collab & System settings
  const [collabSettings, setCollabSettings] = useState<CollabSettings | null>(null);
  const [collaborators, setCollaborators] = useState<CollabUser[]>([]);

  // Copy feedback state
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Load Host Account & Settings
  const loadData = async () => {
    try {
      const [ownerRes, settingsRes, usersRes] = await Promise.all([
        getOwnerProfile(),
        getCollabSettings().catch(() => null),
        listCollabUsers().catch(() => []),
      ]);
      if (ownerRes.owner) {
        setOwner(ownerRes.owner);
        setNameDraft(ownerRes.owner.name || '');
        setEmailDraft(ownerRes.owner.email || '');
        setInstanceDraft(ownerRes.owner.instance_name || '');
        setTaglineDraft(ownerRes.owner.tagline || '');
      }
      if (settingsRes) {
        setCollabSettings(settingsRes);
      }
      setCollaborators(usersRes);
    } catch (err) {
      console.error('[SettingsView] Error loading settings:', err);
    }
  };

  useEffect(() => {
    void loadData();
  }, []);

  const activePlanId: 'paid' | 'pro' | 'plus' = owner?.plan || 'pro';
  const activePlanDetail = PLANS.find((p) => p.id === activePlanId) || PLANS[1];

  // Save Account Profile
  const handleSaveProfile = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!emailDraft.trim()) {
      onToast?.('Please enter a valid email address', true);
      return;
    }
    setSavingProfile(true);
    try {
      const res = await setOwnerProfile({
        email: emailDraft.trim(),
        name: nameDraft.trim() || emailDraft.split('@')[0],
        instance_name: instanceDraft.trim() || `${nameDraft || 'Host'}'s Task Orchestrator`,
        tagline: taglineDraft.trim(),
        plan: activePlanId,
      });
      setOwner(res.owner);
      onToast?.('Account details saved successfully!');
    } catch (err: any) {
      onToast?.(`Failed to save account: ${err?.message || 'Network error'}`, true);
    } finally {
      setSavingProfile(false);
    }
  };

  // Switch / Upgrade Plan
  const handleSelectPlan = async (planId: 'paid' | 'pro' | 'plus') => {
    if (planId === activePlanId) return;
    setSwitchingPlan(planId);
    try {
      const res = await setOwnerPlan(planId);
      setOwner(res.owner);
      const targetName = PLANS.find((p) => p.id === planId)?.name || planId;
      onToast?.(`Successfully switched to the ${targetName} Plan!`);
    } catch (err: any) {
      onToast?.(`Failed to switch plan: ${err?.message || 'Error'}`, true);
    } finally {
      setSwitchingPlan(null);
    }
  };

  // Toggle LAN access
  const handleToggleLan = async () => {
    if (!collabSettings) return;
    const nextVal = !collabSettings.lan_access;
    try {
      const updated = await updateCollabSettings({ lan_access: nextVal });
      setCollabSettings(updated);
      onToast?.(`LAN Access ${nextVal ? 'enabled' : 'disabled'}`);
    } catch (err: any) {
      onToast?.(`Failed to update LAN settings: ${err?.message || 'Error'}`, true);
    }
  };

  // Copy helper
  const copyToClipboard = (text: string, key: string) => {
    void navigator.clipboard.writeText(text);
    setCopiedKey(key);
    onToast?.(`Copied to clipboard!`);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const livePanesCount = useMemo(() => {
    return Object.values(terminals).filter((t) => t.is_live || t.session_id).length;
  }, [terminals]);

  return (
    <div
      style={{
        flex: 1,
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        background: t.colors.bg.primary,
        color: t.colors.text.primary,
        overflow: 'hidden',
      }}
    >
      {/* ── Top Header Bar ── */}
      <header
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '14px 24px',
          borderBottom: `1px solid ${t.colors.border.primary}`,
          background: t.colors.bg.secondary,
          flexShrink: 0,
          gap: '16px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <button
            onClick={() => onView(previousView || 'workspace')}
            style={{
              ...buttonBase(t),
              ...buttonSize(t, 'sm'),
              ...buttonVariant(t, 'ghost'),
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 10px',
              color: t.colors.text.secondary,
            }}
            title="Return to previous view"
          >
            <ArrowLeft size={14} />
            <span style={{ fontSize: '12px' }}>Back</span>
          </button>

          <div style={{ width: '1px', height: '20px', background: t.colors.border.subtle }} />

          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <div
              style={{
                width: '32px',
                height: '32px',
                borderRadius: '8px',
                background: t.colors.accent.light,
                color: t.colors.accent.primary,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                boxShadow: '0 2px 8px rgba(0,0,0,0.1)',
              }}
            >
              <Settings size={18} />
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <h1 style={{ margin: 0, fontSize: '16px', fontWeight: 600, color: t.colors.text.primary }}>
                  Account & Settings
                </h1>
                <span
                  style={{
                    padding: '2px 8px',
                    borderRadius: '999px',
                    fontSize: '11px',
                    fontWeight: 600,
                    textTransform: 'uppercase',
                    letterSpacing: '0.5px',
                    background:
                      activePlanId === 'plus'
                        ? 'rgba(168, 85, 247, 0.18)'
                        : activePlanId === 'pro'
                        ? `${t.colors.accent.light}`
                        : 'rgba(56, 189, 248, 0.16)',
                    color:
                      activePlanId === 'plus'
                        ? '#c084fc'
                        : activePlanId === 'pro'
                        ? t.colors.accent.primary
                        : '#38bdf8',
                    border: `1px solid ${
                      activePlanId === 'plus'
                        ? 'rgba(168, 85, 247, 0.35)'
                        : activePlanId === 'pro'
                        ? `${t.colors.accent.primary}50`
                        : 'rgba(56, 189, 248, 0.35)'
                    }`,
                  }}
                >
                  {activePlanDetail.name} Plan Active
                </span>
              </div>
              <p style={{ margin: 0, fontSize: '12px', color: t.colors.text.muted }}>
                Manage account profile, subscription plans, system preferences, and collaboration.
              </p>
            </div>
          </div>
        </div>

        {/* Right side diagnostics pill */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '4px 10px',
              borderRadius: '20px',
              fontSize: '11px',
              background: t.colors.bg.elevated,
              border: `1px solid ${t.colors.border.subtle}`,
            }}
          >
            <span
              style={{
                width: '7px',
                height: '7px',
                borderRadius: '50%',
                background: connected ? '#22c55e' : '#ef4444',
                boxShadow: connected ? '0 0 8px #22c55e' : 'none',
              }}
            />
            <span style={{ color: t.colors.text.secondary }}>
              Backend: {connected ? 'Connected' : 'Offline'}
            </span>
          </div>

          <button
            onClick={() => void loadData()}
            style={{
              ...buttonBase(t),
              ...buttonSize(t, 'sm'),
              ...buttonVariant(t, 'ghost'),
              padding: '6px',
            }}
            title="Refresh Account Data"
          >
            <RefreshCw size={14} />
          </button>
        </div>
      </header>

      {/* ── Subheader Navigation Tabs ── */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: '4px',
          padding: '0 24px',
          background: t.colors.bg.secondary,
          borderBottom: `1px solid ${t.colors.border.primary}`,
          overflowX: 'auto',
          flexShrink: 0,
        }}
      >
        <button
          onClick={() => setActiveTab('account')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '12px 16px',
            border: 'none',
            borderBottom: activeTab === 'account' ? `2px solid ${t.colors.accent.primary}` : '2px solid transparent',
            background: 'transparent',
            color: activeTab === 'account' ? t.colors.accent.primary : t.colors.text.secondary,
            fontWeight: activeTab === 'account' ? 600 : 500,
            fontSize: '13px',
            cursor: 'pointer',
            transition: 'all 0.15s ease',
          }}
        >
          <User size={15} />
          <span>Account Details</span>
        </button>

        <button
          onClick={() => setActiveTab('plans')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '12px 16px',
            border: 'none',
            borderBottom: activeTab === 'plans' ? `2px solid ${t.colors.accent.primary}` : '2px solid transparent',
            background: 'transparent',
            color: activeTab === 'plans' ? t.colors.accent.primary : t.colors.text.secondary,
            fontWeight: activeTab === 'plans' ? 600 : 500,
            fontSize: '13px',
            cursor: 'pointer',
            transition: 'all 0.15s ease',
          }}
        >
          <CreditCard size={15} />
          <span>Plans & Pricing</span>
          <span
            style={{
              padding: '1px 6px',
              borderRadius: '10px',
              fontSize: '10px',
              fontWeight: 700,
              background: 'linear-gradient(135deg, #f59e0b, #ef4444)',
              color: '#fff',
            }}
          >
            Paid • Pro • Plus
          </span>
        </button>

        <button
          onClick={() => setActiveTab('appearance')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '12px 16px',
            border: 'none',
            borderBottom: activeTab === 'appearance' ? `2px solid ${t.colors.accent.primary}` : '2px solid transparent',
            background: 'transparent',
            color: activeTab === 'appearance' ? t.colors.accent.primary : t.colors.text.secondary,
            fontWeight: activeTab === 'appearance' ? 600 : 500,
            fontSize: '13px',
            cursor: 'pointer',
            transition: 'all 0.15s ease',
          }}
        >
          <Palette size={15} />
          <span>Appearance & Themes</span>
        </button>

        <button
          onClick={() => setActiveTab('network')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '12px 16px',
            border: 'none',
            borderBottom: activeTab === 'network' ? `2px solid ${t.colors.accent.primary}` : '2px solid transparent',
            background: 'transparent',
            color: activeTab === 'network' ? t.colors.accent.primary : t.colors.text.secondary,
            fontWeight: activeTab === 'network' ? 600 : 500,
            fontSize: '13px',
            cursor: 'pointer',
            transition: 'all 0.15s ease',
          }}
        >
          <Network size={15} />
          <span>Collaboration & LAN</span>
        </button>

        <button
          onClick={() => setActiveTab('system')}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            padding: '12px 16px',
            border: 'none',
            borderBottom: activeTab === 'system' ? `2px solid ${t.colors.accent.primary}` : '2px solid transparent',
            background: 'transparent',
            color: activeTab === 'system' ? t.colors.accent.primary : t.colors.text.secondary,
            fontWeight: activeTab === 'system' ? 600 : 500,
            fontSize: '13px',
            cursor: 'pointer',
            transition: 'all 0.15s ease',
          }}
        >
          <Shield size={15} />
          <span>System & Info</span>
        </button>
      </div>

      {/* ── Main Scrollable Body ── */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '28px 32px 48px',
          maxWidth: '1200px',
          margin: '0 auto',
          width: '100%',
          boxSizing: 'border-box',
        }}
      >
        {/* ══════════════════════════════════════════════════════════════════════
            TAB 1: ACCOUNT DETAILS & INFORMATION
        ══════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'account' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '28px' }}>
            {/* Account Card Hero Banner */}
            <div
              style={{
                borderRadius: '14px',
                background: `linear-gradient(135deg, ${t.colors.bg.secondary} 0%, ${t.colors.bg.elevated} 100%)`,
                border: `1px solid ${t.colors.border.primary}`,
                padding: '24px 28px',
                position: 'relative',
                overflow: 'hidden',
                boxShadow: t.shadow.md,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'flex-start',
                  justifyContent: 'space-between',
                  flexWrap: 'wrap',
                  gap: '20px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '18px' }}>
                  <div
                    style={{
                      width: '68px',
                      height: '68px',
                      borderRadius: '18px',
                      background: `linear-gradient(135deg, ${t.colors.accent.primary}, #8b5cf6)`,
                      color: '#ffffff',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      fontSize: '28px',
                      fontWeight: 700,
                      boxShadow: '0 8px 24px rgba(0,0,0,0.25)',
                      flexShrink: 0,
                    }}
                  >
                    {(owner?.name || owner?.email || 'H').charAt(0).toUpperCase()}
                  </div>

                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: t.colors.text.primary }}>
                        {owner?.name || 'Host Account'}
                      </h2>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '3px 8px',
                          borderRadius: '6px',
                          fontSize: '11px',
                          fontWeight: 600,
                          background: 'rgba(34, 197, 94, 0.16)',
                          color: '#22c55e',
                          border: '1px solid rgba(34, 197, 94, 0.3)',
                        }}
                      >
                        <CheckCircle2 size={12} />
                        Verified Host
                      </span>
                    </div>

                    <div style={{ marginTop: '4px', fontSize: '13px', color: t.colors.text.muted }}>
                      {owner?.email || 'admin@local'} • {owner?.instance_name || "Host's Task Orchestrator"}
                    </div>

                    {owner?.tagline && (
                      <div
                        style={{
                          marginTop: '6px',
                          fontSize: '12px',
                          color: t.colors.text.secondary,
                          fontStyle: 'italic',
                        }}
                      >
                        "{owner.tagline}"
                      </div>
                    )}
                  </div>
                </div>

                {/* Plan Badge & Action */}
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-end',
                    gap: '10px',
                  }}
                >
                  <div
                    style={{
                      padding: '8px 14px',
                      borderRadius: '10px',
                      background: t.colors.bg.primary,
                      border: `1px solid ${t.colors.border.primary}`,
                      display: 'flex',
                      alignItems: 'center',
                      gap: '10px',
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '10px', color: t.colors.text.muted, textTransform: 'uppercase' }}>
                        Subscription Tier
                      </div>
                      <div
                        style={{
                          fontSize: '15px',
                          fontWeight: 700,
                          color:
                            activePlanId === 'plus'
                              ? '#c084fc'
                              : activePlanId === 'pro'
                              ? t.colors.accent.primary
                              : '#38bdf8',
                        }}
                      >
                        {activePlanDetail.name} Plan
                      </div>
                    </div>
                    <button
                      onClick={() => setActiveTab('plans')}
                      style={{
                        ...buttonBase(t),
                        ...buttonSize(t, 'sm'),
                        ...buttonVariant(t, 'primary'),
                        padding: '5px 10px',
                        fontSize: '11px',
                      }}
                    >
                      Change Plan →
                    </button>
                  </div>

                  <span style={{ fontSize: '11px', color: t.colors.text.muted }}>
                    Instance Node: <code style={{ fontFamily: t.fontFamily.mono }}>tto-node-8765-mac</code>
                  </span>
                </div>
              </div>
            </div>

            {/* Account Details & Usage Cards Grid */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
                gap: '24px',
              }}
            >
              {/* Form: Editable Account Information */}
              <div
                style={{
                  borderRadius: '12px',
                  background: t.colors.bg.secondary,
                  border: `1px solid ${t.colors.border.primary}`,
                  padding: '24px',
                  boxShadow: t.shadow.sm,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '18px' }}>
                  <User size={18} style={{ color: t.colors.accent.primary }} />
                  <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>Edit Account Information</h3>
                </div>

                <form onSubmit={handleSaveProfile} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                  <div>
                    <label
                      style={{
                        display: 'block',
                        fontSize: '12px',
                        fontWeight: 500,
                        color: t.colors.text.secondary,
                        marginBottom: '5px',
                      }}
                    >
                      Host Display Name
                    </label>
                    <input
                      type="text"
                      value={nameDraft}
                      onChange={(e) => setNameDraft(e.target.value)}
                      placeholder="e.g. Kenneth Aman"
                      style={{
                        width: '100%',
                        padding: '9px 12px',
                        borderRadius: '6px',
                        background: t.colors.bg.elevated,
                        border: `1px solid ${t.colors.border.primary}`,
                        color: t.colors.text.primary,
                        fontSize: '13px',
                        boxSizing: 'border-box',
                        outline: 'none',
                      }}
                    />
                  </div>

                  <div>
                    <label
                      style={{
                        display: 'block',
                        fontSize: '12px',
                        fontWeight: 500,
                        color: t.colors.text.secondary,
                        marginBottom: '5px',
                      }}
                    >
                      Account Email Address <span style={{ color: '#ef4444' }}>*</span>
                    </label>
                    <input
                      type="email"
                      value={emailDraft}
                      onChange={(e) => setEmailDraft(e.target.value)}
                      placeholder="e.g. host@example.com"
                      required
                      style={{
                        width: '100%',
                        padding: '9px 12px',
                        borderRadius: '6px',
                        background: t.colors.bg.elevated,
                        border: `1px solid ${t.colors.border.primary}`,
                        color: t.colors.text.primary,
                        fontSize: '13px',
                        boxSizing: 'border-box',
                        outline: 'none',
                      }}
                    />
                  </div>

                  <div>
                    <label
                      style={{
                        display: 'block',
                        fontSize: '12px',
                        fontWeight: 500,
                        color: t.colors.text.secondary,
                        marginBottom: '5px',
                      }}
                    >
                      Instance Name
                    </label>
                    <input
                      type="text"
                      value={instanceDraft}
                      onChange={(e) => setInstanceDraft(e.target.value)}
                      placeholder="e.g. Main Production Orchestrator"
                      style={{
                        width: '100%',
                        padding: '9px 12px',
                        borderRadius: '6px',
                        background: t.colors.bg.elevated,
                        border: `1px solid ${t.colors.border.primary}`,
                        color: t.colors.text.primary,
                        fontSize: '13px',
                        boxSizing: 'border-box',
                        outline: 'none',
                      }}
                    />
                  </div>

                  <div>
                    <label
                      style={{
                        display: 'block',
                        fontSize: '12px',
                        fontWeight: 500,
                        color: t.colors.text.secondary,
                        marginBottom: '5px',
                      }}
                    >
                      Bio / Tagline
                    </label>
                    <input
                      type="text"
                      value={taglineDraft}
                      onChange={(e) => setTaglineDraft(e.target.value)}
                      placeholder="e.g. Lead Engineer & Agent Orchestrator"
                      style={{
                        width: '100%',
                        padding: '9px 12px',
                        borderRadius: '6px',
                        background: t.colors.bg.elevated,
                        border: `1px solid ${t.colors.border.primary}`,
                        color: t.colors.text.primary,
                        fontSize: '13px',
                        boxSizing: 'border-box',
                        outline: 'none',
                      }}
                    />
                  </div>

                  <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'flex-end' }}>
                    <button
                      type="submit"
                      disabled={savingProfile}
                      style={{
                        ...buttonBase(t),
                        ...buttonSize(t, 'md'),
                        ...buttonVariant(t, 'primary'),
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '8px 16px',
                      }}
                    >
                      {savingProfile ? <RefreshCw size={14} className="animate-spin" /> : <Check size={14} />}
                      <span>{savingProfile ? 'Saving...' : 'Save Account Details'}</span>
                    </button>
                  </div>
                </form>
              </div>

              {/* Resource Quotas & Active Usage */}
              <div
                style={{
                  borderRadius: '12px',
                  background: t.colors.bg.secondary,
                  border: `1px solid ${t.colors.border.primary}`,
                  padding: '24px',
                  boxShadow: t.shadow.sm,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '16px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <HardDrive size={18} style={{ color: t.colors.accent.primary }} />
                  <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>Active Quotas & Resource Usage</h3>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: '8px',
                      background: t.colors.bg.elevated,
                      border: `1px solid ${t.colors.border.subtle}`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <Building2 size={16} style={{ color: t.colors.text.muted }} />
                      <span style={{ fontSize: '13px', color: t.colors.text.secondary }}>Dedicated Workspaces</span>
                    </div>
                    <span style={{ fontSize: '13px', fontWeight: 600, color: t.colors.text.primary }}>
                      {workspaces.length} / {activePlanDetail.limits.workspaces}
                    </span>
                  </div>

                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: '8px',
                      background: t.colors.bg.elevated,
                      border: `1px solid ${t.colors.border.subtle}`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <Terminal size={16} style={{ color: t.colors.text.muted }} />
                      <span style={{ fontSize: '13px', color: t.colors.text.secondary }}>Live Terminal PTY Panes</span>
                    </div>
                    <span style={{ fontSize: '13px', fontWeight: 600, color: t.colors.text.primary }}>
                      {livePanesCount} / {activePlanDetail.limits.terminals}
                    </span>
                  </div>

                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: '8px',
                      background: t.colors.bg.elevated,
                      border: `1px solid ${t.colors.border.subtle}`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <Users size={16} style={{ color: t.colors.text.muted }} />
                      <span style={{ fontSize: '13px', color: t.colors.text.secondary }}>Collaborators Joined</span>
                    </div>
                    <span style={{ fontSize: '13px', fontWeight: 600, color: t.colors.text.primary }}>
                      {collaborators.length} / {activePlanDetail.limits.collaborators}
                    </span>
                  </div>

                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: '8px',
                      background: t.colors.bg.elevated,
                      border: `1px solid ${t.colors.border.subtle}`,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <Sparkles size={16} style={{ color: t.colors.text.muted }} />
                      <span style={{ fontSize: '13px', color: t.colors.text.secondary }}>3D City Simulation Level</span>
                    </div>
                    <span
                      style={{
                        fontSize: '12px',
                        fontWeight: 600,
                        color: t.colors.accent.primary,
                      }}
                    >
                      {activePlanDetail.limits.citySimulation}
                    </span>
                  </div>
                </div>

                {/* Security Credentials Summary */}
                <div
                  style={{
                    marginTop: '8px',
                    padding: '14px',
                    borderRadius: '8px',
                    background: t.colors.bg.elevated,
                    border: `1px solid ${t.colors.border.subtle}`,
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '8px' }}>
                    <Lock size={14} style={{ color: '#22c55e' }} />
                    <span style={{ fontSize: '12px', fontWeight: 600, color: t.colors.text.primary }}>
                      Host Security Status
                    </span>
                  </div>
                  <p style={{ margin: 0, fontSize: '11px', color: t.colors.text.muted, lineHeight: 1.5 }}>
                    Local Unix domain socket active with sidecar verification. Desktop host is granted root administrative execution on this node.
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════════
            TAB 2: PLANS & PRICING (PAID, PRO, PLUS)
        ══════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'plans' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '32px' }}>
            {/* Header & Annual Toggle */}
            <div style={{ textAlign: 'center', maxWidth: '640px', margin: '0 auto' }}>
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '6px',
                  padding: '4px 12px',
                  borderRadius: '20px',
                  background: t.colors.accent.light,
                  color: t.colors.accent.primary,
                  fontSize: '12px',
                  fontWeight: 600,
                  marginBottom: '10px',
                }}
              >
                <Sparkles size={13} />
                Flexible Subscription Plans
              </div>
              <h2 style={{ margin: '0 0 8px', fontSize: '26px', fontWeight: 700, color: t.colors.text.primary }}>
                Select Your Orchestrator Plan
              </h2>
              <p style={{ margin: 0, fontSize: '14px', color: t.colors.text.muted, lineHeight: 1.5 }}>
                Scale your engineering workflow with Paid, Pro, or Plus. Switch or test plans anytime with instant activation.
              </p>

              {/* Monthly / Annual Toggle Switch */}
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '12px',
                  marginTop: '20px',
                  padding: '4px 6px',
                  background: t.colors.bg.secondary,
                  border: `1px solid ${t.colors.border.primary}`,
                  borderRadius: '30px',
                }}
              >
                <button
                  type="button"
                  onClick={() => setAnnualBilling(false)}
                  style={{
                    padding: '6px 14px',
                    borderRadius: '20px',
                    border: 'none',
                    background: !annualBilling ? t.colors.bg.elevated : 'transparent',
                    color: !annualBilling ? t.colors.text.primary : t.colors.text.muted,
                    fontWeight: !annualBilling ? 600 : 500,
                    fontSize: '12px',
                    cursor: 'pointer',
                    transition: 'all 0.15s',
                  }}
                >
                  Monthly Billing
                </button>

                <button
                  type="button"
                  onClick={() => setAnnualBilling(true)}
                  style={{
                    padding: '6px 14px',
                    borderRadius: '20px',
                    border: 'none',
                    background: annualBilling ? t.colors.accent.primary : 'transparent',
                    color: annualBilling ? '#ffffff' : t.colors.text.muted,
                    fontWeight: annualBilling ? 600 : 500,
                    fontSize: '12px',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    transition: 'all 0.15s',
                  }}
                >
                  <span>Annual Billing</span>
                  <span
                    style={{
                      background: annualBilling ? '#ffffff' : '#22c55e',
                      color: annualBilling ? t.colors.accent.primary : '#ffffff',
                      fontSize: '10px',
                      fontWeight: 700,
                      padding: '1px 6px',
                      borderRadius: '10px',
                    }}
                  >
                    Save 20%
                  </span>
                </button>
              </div>
            </div>

            {/* The 3 Cards Grid (Paid, Pro, Plus) */}
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))',
                gap: '24px',
                alignItems: 'stretch',
              }}
            >
              {PLANS.map((plan) => {
                const isCurrent = activePlanId === plan.id;
                const price = annualBilling ? plan.annualPrice : plan.monthlyPrice;

                return (
                  <div
                    key={plan.id}
                    style={{
                      borderRadius: '16px',
                      background: plan.highlight
                        ? `linear-gradient(180deg, ${t.colors.bg.elevated} 0%, ${t.colors.bg.secondary} 100%)`
                        : t.colors.bg.secondary,
                      border: plan.highlight
                        ? `2px solid ${t.colors.accent.primary}`
                        : isCurrent
                        ? `2px solid #22c55e`
                        : `1px solid ${t.colors.border.primary}`,
                      padding: '28px 24px',
                      display: 'flex',
                      flexDirection: 'column',
                      position: 'relative',
                      boxShadow: plan.highlight ? t.shadow.lg : t.shadow.sm,
                      transition: 'transform 0.2s ease, box-shadow 0.2s ease',
                    }}
                  >
                    {/* Badge / Ribbon */}
                    {plan.badge && (
                      <div
                        style={{
                          position: 'absolute',
                          top: '-12px',
                          left: '50%',
                          transform: 'translateX(-50%)',
                          background:
                            plan.id === 'plus'
                              ? 'linear-gradient(135deg, #a855f7, #6366f1)'
                              : 'linear-gradient(135deg, #f59e0b, #ef4444)',
                          color: '#ffffff',
                          fontSize: '10px',
                          fontWeight: 700,
                          padding: '3px 12px',
                          borderRadius: '12px',
                          letterSpacing: '0.8px',
                          boxShadow: '0 4px 12px rgba(0,0,0,0.2)',
                          textTransform: 'uppercase',
                        }}
                      >
                        {plan.badge}
                      </div>
                    )}

                    {/* Plan Header */}
                    <div style={{ marginBottom: '16px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <h3 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: t.colors.text.primary }}>
                          {plan.name}
                        </h3>
                        {isCurrent && (
                          <span
                            style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              padding: '2px 8px',
                              borderRadius: '6px',
                              fontSize: '11px',
                              fontWeight: 600,
                              background: 'rgba(34, 197, 94, 0.16)',
                              color: '#22c55e',
                            }}
                          >
                            <CheckCircle2 size={12} />
                            Current Plan
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '12px', color: t.colors.text.muted, marginTop: '4px' }}>
                        {plan.tagline}
                      </div>
                    </div>

                    {/* Pricing */}
                    <div style={{ marginBottom: '18px' }}>
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: '4px' }}>
                        <span style={{ fontSize: '32px', fontWeight: 800, color: t.colors.text.primary }}>
                          ${price}
                        </span>
                        <span style={{ fontSize: '13px', color: t.colors.text.muted }}>/ month</span>
                      </div>
                      <div style={{ fontSize: '11px', color: t.colors.text.muted, marginTop: '2px' }}>
                        {annualBilling ? `Billed annually ($${price * 12}/yr)` : 'Billed monthly'}
                      </div>
                    </div>

                    <p style={{ margin: '0 0 20px', fontSize: '12px', color: t.colors.text.secondary, lineHeight: 1.5 }}>
                      {plan.description}
                    </p>

                    {/* Action Select Button */}
                    <button
                      onClick={() => handleSelectPlan(plan.id)}
                      disabled={isCurrent || switchingPlan === plan.id}
                      style={{
                        ...buttonBase(t),
                        ...buttonSize(t, 'md'),
                        ...(isCurrent
                          ? buttonVariant(t, 'secondary')
                          : plan.highlight
                          ? buttonVariant(t, 'primary')
                          : buttonVariant(t, 'secondary')),
                        ...(isCurrent && {
                          background: 'rgba(34, 197, 94, 0.12)',
                          color: '#22c55e',
                          borderColor: 'rgba(34, 197, 94, 0.35)',
                        }),
                        width: '100%',
                        padding: '10px 0',
                        fontSize: '13px',
                        fontWeight: 600,
                        cursor: isCurrent ? 'default' : 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '6px',
                        marginBottom: '24px',
                      }}
                    >
                      {switchingPlan === plan.id ? (
                        <>
                          <RefreshCw size={14} className="animate-spin" />
                          <span>Updating...</span>
                        </>
                      ) : isCurrent ? (
                        <>
                          <Check size={14} style={{ color: '#22c55e' }} />
                          <span>Active on this Node</span>
                        </>
                      ) : (
                        <span>{plan.id === 'plus' ? 'Upgrade to Plus' : `Switch to ${plan.name}`}</span>
                      )}
                    </button>

                    {/* Feature List */}
                    <div style={{ flex: 1 }}>
                      <div
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          color: t.colors.text.muted,
                          textTransform: 'uppercase',
                          letterSpacing: '0.6px',
                          marginBottom: '12px',
                        }}
                      >
                        Included Features
                      </div>
                      <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        {plan.features.map((feat, idx) => (
                          <li
                            key={idx}
                            style={{
                              display: 'flex',
                              alignItems: 'flex-start',
                              gap: '8px',
                              fontSize: '12px',
                              color: feat.highlight ? t.colors.text.primary : t.colors.text.secondary,
                              fontWeight: feat.highlight ? 500 : 400,
                              lineHeight: 1.4,
                            }}
                          >
                            <span
                              style={{
                                color: feat.highlight ? t.colors.accent.primary : '#22c55e',
                                marginTop: '2px',
                                flexShrink: 0,
                              }}
                            >
                              <Check size={14} />
                            </span>
                            <span>{feat.label}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    {/* Footer Limits Pill */}
                    <div
                      style={{
                        marginTop: '20px',
                        paddingTop: '16px',
                        borderTop: `1px solid ${t.colors.border.subtle}`,
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontSize: '11px',
                        color: t.colors.text.muted,
                      }}
                    >
                      <span>Capacity:</span>
                      <strong style={{ color: t.colors.text.primary }}>{plan.limits.workspaces}</strong>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Detailed Feature Comparison Matrix */}
            <div
              style={{
                borderRadius: '14px',
                background: t.colors.bg.secondary,
                border: `1px solid ${t.colors.border.primary}`,
                padding: '24px',
                boxShadow: t.shadow.sm,
              }}
            >
              <h3 style={{ margin: '0 0 16px', fontSize: '16px', fontWeight: 600, color: t.colors.text.primary }}>
                Comprehensive Plan Comparison Matrix
              </h3>

              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '12px' }}>
                  <thead>
                    <tr style={{ borderBottom: `1px solid ${t.colors.border.primary}` }}>
                      <th style={{ textAlign: 'left', padding: '10px 14px', color: t.colors.text.muted }}>Feature</th>
                      <th style={{ textAlign: 'center', padding: '10px 14px', color: '#38bdf8' }}>Paid ($12/mo)</th>
                      <th style={{ textAlign: 'center', padding: '10px 14px', color: t.colors.accent.primary }}>
                        Pro ($29/mo)
                      </th>
                      <th style={{ textAlign: 'center', padding: '10px 14px', color: '#c084fc' }}>Plus ($79/mo)</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr style={{ borderBottom: `1px solid ${t.colors.border.subtle}` }}>
                      <td style={{ padding: '12px 14px', color: t.colors.text.primary }}>Workspaces</td>
                      <td style={{ textAlign: 'center', padding: '12px 14px' }}>8 Workspaces</td>
                      <td style={{ textAlign: 'center', padding: '12px 14px', fontWeight: 600 }}>Unlimited</td>
                      <td style={{ textAlign: 'center', padding: '12px 14px', fontWeight: 600 }}>Unlimited Sandboxes</td>
                    </tr>
                    <tr style={{ borderBottom: `1px solid ${t.colors.border.subtle}` }}>
                      <td style={{ padding: '12px 14px', color: t.colors.text.primary }}>Terminal PTY Panes</td>
                      <td style={{ textAlign: 'center', padding: '12px 14px' }}>16 Concurrent</td>
                      <td style={{ textAlign: 'center', padding: '12px 14px', fontWeight: 600 }}>Unlimited</td>
                      <td style={{ textAlign: 'center', padding: '12px 14px', fontWeight: 600 }}>Unlimited</td>
                    </tr>
                    <tr style={{ borderBottom: `1px solid ${t.colors.border.subtle}` }}>
                      <td style={{ padding: '12px 14px', color: t.colors.text.primary }}>3D Developer City Simulation</td>
                      <td style={{ textAlign: 'center', padding: '12px 14px' }}>Standard 3D City</td>
                      <td style={{ textAlign: 'center', padding: '12px 14px', color: t.colors.accent.primary, fontWeight: 600 }}>
                        Living Simulation (Vehicles, Birds, Sun/Moon)
                      </td>
                      <td style={{ textAlign: 'center', padding: '12px 14px', fontWeight: 600 }}>
                        Custom Skylines + Living Simulation
                      </td>
                    </tr>
                    <tr style={{ borderBottom: `1px solid ${t.colors.border.subtle}` }}>
                      <td style={{ padding: '12px 14px', color: t.colors.text.primary }}>2D-to-3D Image Volumetric Models</td>
                      <td style={{ textAlign: 'center', padding: '12px 14px' }}>Presets Only</td>
                      <td style={{ textAlign: 'center', padding: '12px 14px', color: '#22c55e', fontWeight: 600 }}>
                        Instant Local (No API Keys)
                      </td>
                      <td style={{ textAlign: 'center', padding: '12px 14px', color: '#22c55e', fontWeight: 600 }}>
                        Instant Local + Team Library
                      </td>
                    </tr>
                    <tr style={{ borderBottom: `1px solid ${t.colors.border.subtle}` }}>
                      <td style={{ padding: '12px 14px', color: t.colors.text.primary }}>Autonomous AI Copilots</td>
                      <td style={{ textAlign: 'center', padding: '12px 14px' }}>Single Agent Review</td>
                      <td style={{ textAlign: 'center', padding: '12px 14px', fontWeight: 600 }}>
                        Jarvis + OpenDots Parallel Swarm
                      </td>
                      <td style={{ textAlign: 'center', padding: '12px 14px', fontWeight: 600 }}>
                        Custom Agents + Organization Swarm
                      </td>
                    </tr>
                    <tr style={{ borderBottom: `1px solid ${t.colors.border.subtle}` }}>
                      <td style={{ padding: '12px 14px', color: t.colors.text.primary }}>Collaborator Seats</td>
                      <td style={{ textAlign: 'center', padding: '12px 14px' }}>2 Guests</td>
                      <td style={{ textAlign: 'center', padding: '12px 14px' }}>Up to 10 Seats</td>
                      <td style={{ textAlign: 'center', padding: '12px 14px', fontWeight: 600 }}>Unlimited Seats</td>
                    </tr>
                    <tr style={{ borderBottom: `1px solid ${t.colors.border.subtle}` }}>
                      <td style={{ padding: '12px 14px', color: t.colors.text.primary }}>Automated SMTP Email Dispatch</td>
                      <td style={{ textAlign: 'center', padding: '12px 14px', color: t.colors.text.muted }}>Manual Links</td>
                      <td style={{ textAlign: 'center', padding: '12px 14px', color: t.colors.text.muted }}>Magic Link Copy</td>
                      <td style={{ textAlign: 'center', padding: '12px 14px', color: '#22c55e', fontWeight: 600 }}>
                        1-Click Automated Delivery
                      </td>
                    </tr>
                    <tr>
                      <td style={{ padding: '12px 14px', color: t.colors.text.primary }}>Support Level</td>
                      <td style={{ textAlign: 'center', padding: '12px 14px' }}>Community</td>
                      <td style={{ textAlign: 'center', padding: '12px 14px' }}>Priority Discord/Email</td>
                      <td style={{ textAlign: 'center', padding: '12px 14px', fontWeight: 600 }}>24/7 SLA & Dedicated Architect</td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════════
            TAB 3: APPEARANCE & THEMES
        ══════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'appearance' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
            <div
              style={{
                borderRadius: '12px',
                background: t.colors.bg.secondary,
                border: `1px solid ${t.colors.border.primary}`,
                padding: '24px',
                boxShadow: t.shadow.sm,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px' }}>
                <Palette size={18} style={{ color: t.colors.accent.primary }} />
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>Application Color Theme</h3>
              </div>
              <p style={{ margin: '0 0 20px', fontSize: '13px', color: t.colors.text.muted }}>
                Select a visual color palette. Theme changes apply instantly to the desktop shell, terminal panels, and sidecar.
              </p>

              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: '16px',
                }}
              >
                {THEMES.map((th) => {
                  const isCurrent = t.name === th.name;
                  return (
                    <button
                      key={th.name}
                      onClick={() => setTheme(th.name)}
                      style={{
                        padding: '16px',
                        borderRadius: '10px',
                        background: isCurrent ? t.colors.accent.light : t.colors.bg.elevated,
                        border: isCurrent
                          ? `2px solid ${t.colors.accent.primary}`
                          : `1px solid ${t.colors.border.primary}`,
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'flex-start',
                        gap: '10px',
                        cursor: 'pointer',
                        textAlign: 'left',
                        transition: 'all 0.15s ease',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                        <span style={{ fontSize: '14px', fontWeight: 600, color: t.colors.text.primary }}>
                          {th.label}
                        </span>
                        {isCurrent && <Check size={16} style={{ color: t.colors.accent.primary }} />}
                      </div>

                      <div style={{ display: 'flex', gap: '6px' }}>
                        <span style={{ width: '16px', height: '16px', borderRadius: '4px', background: '#090a0f', border: '1px solid #333' }} />
                        <span style={{ width: '16px', height: '16px', borderRadius: '4px', background: '#3b82f6', border: '1px solid #333' }} />
                        <span style={{ width: '16px', height: '16px', borderRadius: '4px', background: '#10b981', border: '1px solid #333' }} />
                        <span style={{ width: '16px', height: '16px', borderRadius: '4px', background: '#ec4899', border: '1px solid #333' }} />
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* City Graphics Preferences */}
            <div
              style={{
                borderRadius: '12px',
                background: t.colors.bg.secondary,
                border: `1px solid ${t.colors.border.primary}`,
                padding: '24px',
                boxShadow: t.shadow.sm,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '14px' }}>
                <Building2 size={18} style={{ color: t.colors.accent.primary }} />
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>Developer City 3D Simulation Preferences</h3>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '12px 14px',
                    borderRadius: '8px',
                    background: t.colors.bg.elevated,
                    border: `1px solid ${t.colors.border.subtle}`,
                  }}
                >
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 500, color: t.colors.text.primary }}>
                      Atmospheric Celestial Lighting (3D Sun & Moon)
                    </div>
                    <div style={{ fontSize: '11px', color: t.colors.text.muted }}>
                      Renders dynamic 3D sun corona during day and cratered 3D moon with starfield during night
                    </div>
                  </div>
                  <span style={{ fontSize: '12px', fontWeight: 600, color: '#22c55e' }}>Enabled (Auto)</span>
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '12px 14px',
                    borderRadius: '8px',
                    background: t.colors.bg.elevated,
                    border: `1px solid ${t.colors.border.subtle}`,
                  }}
                >
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 500, color: t.colors.text.primary }}>
                      Urban Vehicles & Flapping Bird Flocks
                    </div>
                    <div style={{ fontSize: '11px', color: t.colors.text.muted }}>
                      Animates cars along city avenues and birds soaring above the skyline
                    </div>
                  </div>
                  <span style={{ fontSize: '12px', fontWeight: 600, color: '#22c55e' }}>Enabled (60 FPS)</span>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════════
            TAB 4: COLLABORATION & NETWORK
        ══════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'network' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
            <div
              style={{
                borderRadius: '12px',
                background: t.colors.bg.secondary,
                border: `1px solid ${t.colors.border.primary}`,
                padding: '24px',
                boxShadow: t.shadow.sm,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px' }}>
                <Network size={18} style={{ color: t.colors.accent.primary }} />
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>Local Network (LAN) Remote Gateway</h3>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    padding: '14px 16px',
                    borderRadius: '8px',
                    background: t.colors.bg.elevated,
                    border: `1px solid ${t.colors.border.subtle}`,
                  }}
                >
                  <div>
                    <div style={{ fontSize: '13px', fontWeight: 600, color: t.colors.text.primary }}>
                      Allow Remote LAN Connections
                    </div>
                    <div style={{ fontSize: '11px', color: t.colors.text.muted, marginTop: '2px' }}>
                      When enabled, teammates on the same local WiFi / LAN can access your instance via web browser
                    </div>
                  </div>

                  <button
                    onClick={handleToggleLan}
                    style={{
                      ...buttonBase(t),
                      ...buttonSize(t, 'sm'),
                      background: collabSettings?.lan_access ? '#22c55e' : t.colors.bg.secondary,
                      color: collabSettings?.lan_access ? '#ffffff' : t.colors.text.muted,
                      border: `1px solid ${collabSettings?.lan_access ? '#22c55e' : t.colors.border.primary}`,
                      padding: '6px 14px',
                      fontWeight: 600,
                    }}
                  >
                    {collabSettings?.lan_access ? 'Enabled' : 'Disabled'}
                  </button>
                </div>

                {/* Host LAN URL */}
                <div
                  style={{
                    padding: '14px 16px',
                    borderRadius: '8px',
                    background: t.colors.bg.elevated,
                    border: `1px solid ${t.colors.border.subtle}`,
                  }}
                >
                  <div style={{ fontSize: '12px', color: t.colors.text.muted, marginBottom: '6px' }}>
                    Local Gateway Access URL:
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <code
                      style={{
                        padding: '6px 10px',
                        borderRadius: '6px',
                        background: t.colors.bg.primary,
                        color: t.colors.accent.primary,
                        fontSize: '12px',
                        fontFamily: t.fontFamily.mono,
                        flex: 1,
                      }}
                    >
                      http://localhost:8765
                    </code>
                    <button
                      onClick={() => copyToClipboard('http://localhost:8765', 'url')}
                      style={{
                        ...buttonBase(t),
                        ...buttonSize(t, 'sm'),
                        ...buttonVariant(t, 'secondary'),
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                      }}
                    >
                      {copiedKey === 'url' ? <Check size={13} /> : <Copy size={13} />}
                      <span>{copiedKey === 'url' ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Quick Link to Colab tab */}
            <div
              style={{
                borderRadius: '12px',
                background: t.colors.bg.secondary,
                border: `1px solid ${t.colors.border.primary}`,
                padding: '20px 24px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div>
                <h4 style={{ margin: '0 0 4px', fontSize: '14px', fontWeight: 600 }}>Manage Collaborators & Invites</h4>
                <p style={{ margin: 0, fontSize: '12px', color: t.colors.text.muted }}>
                  {collaborators.length} collaborator(s) registered. View active presence and dispatch invitations.
                </p>
              </div>
              <button
                onClick={() => onView('colab')}
                style={{
                  ...buttonBase(t),
                  ...buttonSize(t, 'md'),
                  ...buttonVariant(t, 'primary'),
                }}
              >
                Open Colab Tab →
              </button>
            </div>
          </div>
        )}

        {/* ══════════════════════════════════════════════════════════════════════
            TAB 5: SYSTEM & INFO
        ══════════════════════════════════════════════════════════════════════ */}
        {activeTab === 'system' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
            <div
              style={{
                borderRadius: '12px',
                background: t.colors.bg.secondary,
                border: `1px solid ${t.colors.border.primary}`,
                padding: '24px',
                boxShadow: t.shadow.sm,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '16px' }}>
                <Shield size={18} style={{ color: t.colors.accent.primary }} />
                <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 600 }}>System Diagnostics & Platform Info</h3>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    padding: '10px 14px',
                    borderRadius: '6px',
                    background: t.colors.bg.elevated,
                    fontSize: '12px',
                  }}
                >
                  <span style={{ color: t.colors.text.muted }}>Application Version</span>
                  <strong style={{ color: t.colors.text.primary }}>v0.9.0 (Golden Release)</strong>
                </div>

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    padding: '10px 14px',
                    borderRadius: '6px',
                    background: t.colors.bg.elevated,
                    fontSize: '12px',
                  }}
                >
                  <span style={{ color: t.colors.text.muted }}>Desktop Engine</span>
                  <strong style={{ color: t.colors.text.primary }}>Tauri 2.0 (Rust PTY Core)</strong>
                </div>

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    padding: '10px 14px',
                    borderRadius: '6px',
                    background: t.colors.bg.elevated,
                    fontSize: '12px',
                  }}
                >
                  <span style={{ color: t.colors.text.muted }}>Sidecar API Daemon</span>
                  <strong style={{ color: connected ? '#22c55e' : '#ef4444' }}>
                    {connected ? 'FastAPI / Uvicorn (Port 8765) Online' : 'Disconnected'}
                  </strong>
                </div>

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    padding: '10px 14px',
                    borderRadius: '6px',
                    background: t.colors.bg.elevated,
                    fontSize: '12px',
                  }}
                >
                  <span style={{ color: t.colors.text.muted }}>Operating System Platform</span>
                  <strong style={{ color: t.colors.text.primary }}>macOS Darwin (arm64 Apple Silicon)</strong>
                </div>

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    padding: '10px 14px',
                    borderRadius: '6px',
                    background: t.colors.bg.elevated,
                    fontSize: '12px',
                  }}
                >
                  <span style={{ color: t.colors.text.muted }}>Local Collab Store Path</span>
                  <code style={{ fontSize: '11px', fontFamily: t.fontFamily.mono, color: t.colors.text.secondary }}>
                    ~/.local/share/tto/collab
                  </code>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
