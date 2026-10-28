// Real project commands for the Tauri host: thin typed wrappers over the
// generated bindings plus Tauri 2 dialog plugin file pickers.
import { open, save } from '@tauri-apps/plugin-dialog';
import { commands } from '../bindings';
import type { EditRequest, FrameRate, ProjectSettings, ProjectState, ExportPreset, JobStatus, SrtImportResult } from '../bindings';
import { unwrapResult } from './adapter';

export { CommandError } from './adapter';

const PROJECT_FILTERS = [{ name: 'AeroDirector Project', extensions: ['json'] }];

export const nativeApi = {
  mode: 'native' as const,
  newProject: async (frameRate: FrameRate, width: number, height: number): Promise<ProjectState> =>
    unwrapResult(await commands.projectNew(frameRate, width, height)),
  openProject: async (path: string): Promise<ProjectState> =>
    unwrapResult(await commands.projectOpen(path)),
  save: async (): Promise<void> => {
    unwrapResult(await commands.projectSave());
  },
  saveAs: async (path: string): Promise<void> => {
    unwrapResult(await commands.projectSaveAs(path));
  },
  closeProject: async (): Promise<void> => {
    unwrapResult(await commands.projectClose());
  },
  getState: async (): Promise<ProjectState> => unwrapResult(await commands.getState()),
  // Read-only; carries no project identity, so callers must guard staleness.
  projectSettings: async (): Promise<ProjectSettings> => unwrapResult(await commands.projectSettings()),
  applyEdit: async (expectedRevision: string, request: EditRequest): Promise<string> =>
    unwrapResult(await commands.applyEdit(expectedRevision, request)),
  applyBatch: async (expectedRevision: string, requests: EditRequest[]): Promise<string> =>
    unwrapResult(await commands.applyBatch(expectedRevision, requests)),
  undo: async (expectedRevision: string): Promise<string> =>
    unwrapResult(await commands.undo(expectedRevision)),
  redo: async (expectedRevision: string): Promise<string> =>
    unwrapResult(await commands.redo(expectedRevision)),
  pickOpenPath: async (): Promise<string | null> => {
    const picked = await open({ multiple: false, filters: PROJECT_FILTERS });
    return typeof picked === 'string' ? picked : null;
  },
  pickSavePath: async (defaultName: string): Promise<string | null> => {
    const picked = await save({ defaultPath: defaultName, filters: PROJECT_FILTERS });
    return typeof picked === 'string' ? picked : null;
  },
  pickExportPath: async (defaultName: string): Promise<string | null> => {
    const picked = await save({
      defaultPath: defaultName,
      filters: [{ name: 'Video', extensions: ['mp4'] }],
    });
    return typeof picked === 'string' ? picked : null;
  },
  pickSrtPath: async (): Promise<string | null> => {
    const picked = await open({
      multiple: false,
      filters: [{ name: 'SubRip subtitles', extensions: ['srt'] }],
    });
    return typeof picked === 'string' ? picked : null;
  },
  pickMediaPaths: async (): Promise<string[]> => {
    const picked = await open({
      multiple: true,
      filters: [{ name: 'Video', extensions: ['mp4', 'mov', 'mkv', 'avi', 'mxf'] }],
    });
    if (picked === null) return [];
    return typeof picked === 'string' ? [picked] : picked;
  },
  importMedia: async (paths: string[]): Promise<number> =>
    unwrapResult(await commands.importMedia(paths)),
  mediaRelink: async (mediaId: string, newPath: string): Promise<void> => {
    unwrapResult(await commands.mediaRelink(mediaId, newPath));
  },
  importSrt: async (expectedRevision: string, path: string): Promise<SrtImportResult> =>
    unwrapResult(await commands.importSrt(expectedRevision, path)),
  mediaCheckExist: async (): Promise<Record<string, boolean>> => {
    return unwrapResult(await commands.mediaCheckExist());
  },
  renderPreview: async (expectedRevision: string): Promise<number> =>
    unwrapResult(await commands.renderPreview(expectedRevision)),
  exportPreset: async (preset: ExportPreset, outPath: string, overwrite: boolean, includeAudio: boolean): Promise<number> =>
    unwrapResult(await commands.exportPreset(preset, outPath, overwrite, includeAudio)),
  oneTap: async (expectedRevision: string, style: 'Cinematic' | 'Highlight', targetSeconds: number): Promise<number> =>
    unwrapResult(await commands.oneTap(expectedRevision, style, targetSeconds)),
  regenerateTail: async (expectedRevision: string, style: 'Cinematic' | 'Highlight', targetSeconds: number): Promise<number> =>
    unwrapResult(await commands.regenerateTail(expectedRevision, style, targetSeconds)),
  regenerateUnprotected: async (expectedRevision: string, style: 'Cinematic' | 'Highlight', targetSeconds: number): Promise<number> =>
    unwrapResult(await commands.regenerateUnprotected(expectedRevision, style, targetSeconds)),
  cancelJob: async (id: number): Promise<null> =>
    unwrapResult(await commands.cancelJob(id)),
  jobStatus: async (id: number): Promise<JobStatus> =>
    unwrapResult(await commands.jobStatus(id)),
  revealInExplorer: async (path: string): Promise<void> => {
    unwrapResult(await commands.revealInExplorer(path));
  },
};
