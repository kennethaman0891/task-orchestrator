// ═══════════════════════════════════════════════════════════════════════════
// Collab API Client — remote collaboration with sidecar
// ═══════════════════════════════════════════════════════════════════════════

import { apiBase, fetchWithTimeout, handle } from '@/lib/api';

export interface CollabUser {
  username: string;
  permission: 'viewer' | 'worker';
  allowed_workspaces: string[];
  created_at: number;
  revoked: boolean;
}

export interface CollabSettings {
  lan_access: boolean;
  log_on_desktop: boolean;
}

export interface LoginResponse {
  token: string;
  username: string;
  permission: 'viewer' | 'worker';
  allowed_workspaces: string[];
}

export interface AuditEvent {
  ts: number;
  user: string;
  type: string;
  details: Record<string, any>;
  ws?: string;
  tty?: string;
}

export interface PresenceUser {
  username: string;
  permission: 'viewer' | 'worker';
  token_prefix: string;
}

function authHeaders(token: string): HeadersInit {
  return { 'Authorization': `Bearer ${token}`, 'Content-Type': 'application/json' };
}

// --- Owner API (no token needed - runs in desktop app context) ---

export async function listCollabUsers(): Promise<CollabUser[]> {
  const res = await fetchWithTimeout(`${apiBase()}/api/collab/users`);
  const data = await handle<{ users: CollabUser[] }>(res);
  return data.users;
}

export async function createCollabUser(params: {
  username: string;
  pin: string;
  permission?: 'viewer' | 'worker';
  allowed_workspaces?: string[];
}): Promise<CollabUser> {
  const res = await fetchWithTimeout(`${apiBase()}/api/collab/users`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return handle<CollabUser>(res);
}

export async function updateCollabUser(username: string, params: {
  permission?: 'viewer' | 'worker';
  allowed_workspaces?: string[];
}): Promise<CollabUser> {
  const res = await fetchWithTimeout(`${apiBase()}/api/collab/users/${username}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return handle<CollabUser>(res);
}

export async function changeCollabPin(username: string, newPin: string): Promise<{ ok: boolean }> {
  const res = await fetchWithTimeout(`${apiBase()}/api/collab/users/${username}/pin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ new_pin: newPin }),
  });
  return handle(res);
}

export async function revokeCollabUser(username: string): Promise<{ ok: boolean }> {
  const res = await fetchWithTimeout(`${apiBase()}/api/collab/users/${username}/revoke`, {
    method: 'POST',
  });
  return handle(res);
}

export async function deleteCollabUser(username: string): Promise<{ ok: boolean }> {
  const res = await fetchWithTimeout(`${apiBase()}/api/collab/users/${username}`, {
    method: 'DELETE',
  });
  return handle(res);
}

export async function getCollabSettings(): Promise<CollabSettings> {
  const res = await fetchWithTimeout(`${apiBase()}/api/collab/settings`);
  return handle<CollabSettings>(res);
}

export async function updateCollabSettings(params: {
  lan_access?: boolean;
  log_on_desktop?: boolean;
}): Promise<CollabSettings> {
  const res = await fetchWithTimeout(`${apiBase()}/api/collab/settings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  return handle<CollabSettings>(res);
}

export async function getCollabPresence(): Promise<{ users: PresenceUser[] }> {
  const res = await fetchWithTimeout(`${apiBase()}/api/collab/presence`);
  return handle(res);
}

export async function getCollabAudit(username: string, workspaceId?: string, lines = 200): Promise<{ events: AuditEvent[] }> {
  const url = new URL(`${apiBase()}/api/collab/audit/${username}`);
  if (workspaceId) url.searchParams.set('workspace_id', workspaceId);
  url.searchParams.set('lines', String(lines));
  const res = await fetchWithTimeout(url.toString());
  return handle(res);
}

export async function getCollabAuditTxt(username: string, workspaceId: string, lines = 200): Promise<{ lines: string[] }> {
  const url = new URL(`${apiBase()}/api/collab/audit/${username}/txt`);
  url.searchParams.set('workspace_id', workspaceId);
  url.searchParams.set('lines', String(lines));
  const res = await fetchWithTimeout(url.toString());
  return handle(res);
}

// --- Remote API (requires token) ---

export async function collabLogin(username: string, pin: string): Promise<LoginResponse> {
  const res = await fetchWithTimeout(`${apiBase()}/api/collab/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, pin }),
  });
  return handle<LoginResponse>(res);
}

export async function collabLogout(token: string): Promise<{ ok: boolean }> {
  const res = await fetchWithTimeout(`${apiBase()}/api/collab/logout`, {
    method: 'POST',
    headers: authHeaders(token),
  });
  return handle(res);
}

export async function injectCollabCommand(token: string, tty: string, command: string, workspaceId?: string): Promise<{ ok: boolean }> {
  const res = await fetchWithTimeout(`${apiBase()}/api/collab/terminals/${tty}/command`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify({ command, workspace_id: workspaceId }),
  });
  return handle(res);
}

export async function sendCollabInput(token: string, tty: string, data: string): Promise<{ ok: boolean }> {
  const res = await fetchWithTimeout(`${apiBase()}/api/collab/terminals/${tty}/input`, {
    method: 'POST',
    headers: authHeaders(token),
    body: JSON.stringify(data),
  });
  return handle(res);
}

export async function listCollabWorkspaces(token: string): Promise<{ allowed: string[]; all_workspaces: boolean }> {
  const res = await fetchWithTimeout(`${apiBase()}/api/collab/workspaces`, {
    headers: authHeaders(token),
  });
  return handle(res);
}
