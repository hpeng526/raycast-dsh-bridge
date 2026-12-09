import { getPreferenceValues } from "@raycast/api";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface DshPreferences {
  baseUrl?: string;
  workspacePath?: string;
  showAllWorkspaces?: boolean;
}

export interface WorkspaceInfo {
  path: string;
  title?: string;
  sessionIds?: string[];
}

export interface WorkspaceRegistry {
  defaultWorkspaceId?: string;
  workspaces: Record<string, WorkspaceInfo>;
  archivedSessionIds: string[];
}

export interface DshConfig {
  baseUrl: string;
  workspacePath: string;
  defaultWorkspaceId?: string;
  showAllWorkspaces: boolean;
  registry: WorkspaceRegistry;
}

export function readWorkspaceRegistry(home: string = os.homedir()): WorkspaceRegistry {
  try {
    const file = path.join(home, ".dsh", "storages", "workspace.json");
    const raw = JSON.parse(fs.readFileSync(file, "utf8")) as {
      global?: { defaultWorkspaceId?: string; archivedSessionIds?: string[] };
      tables?: { workspaces?: Record<string, WorkspaceInfo> };
    };
    return {
      defaultWorkspaceId: raw.global?.defaultWorkspaceId,
      workspaces: raw.tables?.workspaces ?? {},
      archivedSessionIds: raw.global?.archivedSessionIds ?? [],
    };
  } catch {
    return { workspaces: {}, archivedSessionIds: [] };
  }
}

export function getDshConfig(): DshConfig {
  const prefs = getPreferenceValues<DshPreferences>();
  // Empty by default: the RPC layer auto-discovers the ephemeral DSH port.
  // An explicit preference (or DSH_WEB_URL for testing) is used as a hint.
  const baseUrl = (prefs.baseUrl?.trim() || process.env.DSH_WEB_URL || "").replace(/\/+$/, "");
  const registry = readWorkspaceRegistry();
  const defaultWorkspace = registry.defaultWorkspaceId
    ? registry.workspaces[registry.defaultWorkspaceId]
    : undefined;
  const workspacePath = (prefs.workspacePath?.trim() || defaultWorkspace?.path || "").replace(/\/+$/, "");
  return {
    baseUrl,
    workspacePath,
    defaultWorkspaceId: registry.defaultWorkspaceId,
    showAllWorkspaces: Boolean(prefs.showAllWorkspaces),
    registry,
  };
}
