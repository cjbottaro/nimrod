import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { open } from '@tauri-apps/plugin-dialog';
import type { PalettePage } from '../command-palette';
import { projectPort } from '../project-frame';
import { projectPathParts } from '../project-path';
import type { ProjectWindow } from './project-session';
import type { ProjectState } from './project-state';

interface ProjectPickerHost {
  enterWorkspace(path: string): Promise<void>;
  render(paths: string[]): void;
  showProjects(): Promise<void>;
  error(message: string): void;
}

/** The welcome flow can enter this window. Recent-project actions always
 * delegate window selection to native code and only update the local list. */
export function projectPicker(scope: ProjectWindow, state: ProjectState, host: ProjectPickerHost) {
  const recentKey = 'nimrod.workspaces.v1';
  let opening: Promise<boolean> | undefined;

  function recentWorkspaces(): string[] {
    const raw = state.read(recentKey);
    return Array.isArray(raw) ? raw.filter((s): s is string => typeof s === 'string') : [];
  }

  function renderRecents(): void { host.render(recentWorkspaces()); }

  function remember(path: string): void {
    // The ordinary native router atomically records explicit opens, not
    // hydration of dormant projects or stale per-document snapshots.
    if (projectPort || getCurrentWindow().label.startsWith('workspace-')) return;
    state.save(recentKey, [path, ...recentWorkspaces().filter(p => p !== path)].slice(0, 30));
    renderRecents();
  }

  async function openWorkspace(path: string): Promise<boolean> {
    if (!scope.ready || scope.settingsOpen) return false;
    if (opening) return opening;
    opening = (async () => {
      try {
        const result = await invoke<{ cwd: string; current: boolean }>('open_workspace', { cwd: path });
        remember(result.cwd);
        if (!result.current) return false;
        if (!scope.workspace) await host.enterWorkspace(result.cwd);
        return scope.workspace === result.cwd;
      } catch (e) { host.error(String(e)); return false; }
    })();
    try { return await opening; } finally { opening = undefined; }
  }

  async function pickWorkspace(): Promise<void> {
    if (!scope.ready || scope.settingsOpen) return;
    try { const path = await open({ directory: true, multiple: false, title: 'Open project directory' }); if (typeof path === 'string') await openWorkspace(path); }
    catch (e) { host.error(String(e)); }
  }

  async function openProjectDirectory(path: string): Promise<void> {
    const result = await invoke<{ cwd: string }>('open_project_directory', { cwd: path });
    remember(result.cwd);
  }

  async function paletteProjects(): Promise<PalettePage> {
    const projects = await invoke<{ cwd: string; open: boolean }[]>('list_projects');
    return { items: projects.map(project => {
      const { name, parent } = projectPathParts(project.cwd);
      return {
        id: project.cwd, label: name, projectParent: parent,
        detail: project.cwd, projectOpen: project.open,
        run: () => openProjectDirectory(project.cwd),
      };
    }) };
  }

  async function takeProjectPickerRequest(): Promise<void> {
    if (!scope.ready || scope.unloading) return;
    if (await invoke<boolean>('take_project_picker_request')) await host.showProjects();
  }

  function listenForRequests() {
    return listen('nimrod-open-project', () => { void takeProjectPickerRequest(); },
      { target: { kind: 'WebviewWindow', label: getCurrentWindow().label } });
  }

  return { openWorkspace, pickWorkspace, remember, renderRecents, paletteProjects, takeProjectPickerRequest, listenForRequests };
}
