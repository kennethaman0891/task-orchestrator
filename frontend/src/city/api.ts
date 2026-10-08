// Developer City — REST client for the project registry (sidecar API).
// Reuses the same base-URL resolution as the rest of the app.

import { apiBase, imageBlobUrl, putFile } from '@/lib/api';
import type { BuildingConfig, CityMeta, Project } from '@/city/types';

const TIMEOUT_MS = 10000;

async function req<T>(path: string, init?: RequestInit): Promise<T> {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${apiBase()}${path}`, { ...init, signal: controller.signal });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const j = await res.json();
        if (j.detail) msg = typeof j.detail === 'string' ? j.detail : JSON.stringify(j.detail);
      } catch { /* keep default */ }
      throw new Error(msg);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(id);
  }
}

export function listProjects(): Promise<{ projects: Project[] }> {
  return req('/api/projects');
}

export function getProject(id: string): Promise<Project> {
  return req(`/api/projects/${encodeURIComponent(id)}`);
}

export function createProject(
  // `building` may be a PARTIAL config: the server merges it over the type's defaults.
  body: Omit<Partial<Project>, 'building'> & { building?: Partial<BuildingConfig> },
): Promise<Project> {
  return req('/api/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function patchProject(
  // `building` may be PARTIAL: the server merges it over the stored config.
  id: string,
  body: Omit<Partial<Project>, 'building'> & {
    building?: Partial<BuildingConfig>;
    agent_snapshot?: Record<string, unknown>;
  },
): Promise<Project> {
  return req(`/api/projects/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

export function deleteProject(id: string): Promise<{ ok: boolean }> {
  return req(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function saveAgentSnapshot(id: string, snapshot: Record<string, unknown>): Promise<{ ok: boolean }> {
  return req(`/api/projects/${encodeURIComponent(id)}/agent-snapshot`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(snapshot),
  });
}

export function getCityMeta(): Promise<CityMeta> {
  return req('/api/projects/__meta');
}

/** URL for rendering a logo/screenshot stored by absolute path. */
export { imageBlobUrl, putFile };
