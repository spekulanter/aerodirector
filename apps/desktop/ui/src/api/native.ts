// Real project commands for the Tauri host: thin typed wrappers over the
// generated bindings plus Tauri 2 dialog plugin file pickers.
import { open, save } from '@tauri-apps/plugin-dialog';
import { commands } from '../bindings';
import type { GeneratedMusic, MusicOptions, MusicSettings, AiResult, Waveform, AiSettings, EditRequest, FrameRate, McpStatus, ProjectSettings, ProjectState, ExportPreset, JobStatus, OneTapBookendFade } from '../bindings';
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
  /** Ask for a replacement file, then relink; resolves false when the pick was cancelled. */
  relinkMedia: async (mediaId: string): Promise<boolean> => {
    const picked = await open({ multiple: false, directory: false });
    if (typeof picked !== 'string') return false;
    unwrapResult(await commands.relinkMedia(mediaId, picked));
    return true;
  },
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
  pickMediaPaths: async (): Promise<string[]> => {
    const picked = await open({
      multiple: true,
      filters: [{ name: 'Video', extensions: ['mp4', 'mov', 'mkv', 'avi', 'mxf'] }],
    });
    if (picked === null) return [];
    return typeof picked === 'string' ? [picked] : picked;
  },
  pickAudioFilePath: async (): Promise<string | null> => {
    const picked = await open({
      multiple: false,
      filters: [{ name: 'Audio', extensions: ['mp3', 'wav', 'aac', 'm4a', 'ogg', 'flac'] }],
    });
    return typeof picked === 'string' ? picked : null;
  },
  importMedia: async (paths: string[]): Promise<number> =>
    unwrapResult(await commands.importMedia(paths)),
  renderPreview: async (expectedRevision: string): Promise<number> =>
    unwrapResult(await commands.renderPreview(expectedRevision)),
  exportPreset: async (preset: ExportPreset, outPath: string, overwrite: boolean, includeAudio: boolean): Promise<number> =>
    unwrapResult(await commands.exportPreset(preset, outPath, overwrite, includeAudio)),
  oneTapCreative: async (expectedRevision: string, targetSeconds: number, seed: number | null): Promise<number> =>
    unwrapResult(await commands.oneTapCreative(expectedRevision, targetSeconds, seed)),
  oneTap: async (expectedRevision: string, style: 'Cinematic' | 'Highlight', targetSeconds: number, bookendFade: OneTapBookendFade): Promise<number> =>
    unwrapResult(await commands.oneTap(expectedRevision, style, targetSeconds, bookendFade)),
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
  showInFolder: async (path: string): Promise<void> => {
    unwrapResult(await commands.showInFolder(path));
  },
  musicOptions: async (): Promise<MusicOptions> => unwrapResult(await commands.musicOptions()),
  musicSettings: async (): Promise<MusicSettings> => unwrapResult(await commands.musicSettings()),
  /** `elevenlabsKey`: undefined keeps the stored key, an empty string removes it. */
  musicSetSettings: async (elevenlabsKey: string | undefined, localUrl: string): Promise<void> => {
    unwrapResult(await commands.musicSetSettings(elevenlabsKey ?? null, localUrl));
  },
  generateMusic: async (provider: 'local', prompt: string | null): Promise<GeneratedMusic> =>
    unwrapResult(await commands.generateMusic(provider, prompt)),
  cancelMusic: async (): Promise<void> => {
    await commands.cancelMusic();
  },
  musicWaveform: async (): Promise<Waveform> => unwrapResult(await commands.musicWaveform()),
  mediaWaveform: async (mediaId: string): Promise<Waveform> => unwrapResult(await commands.mediaWaveform(mediaId)),
  aiSettings: async (): Promise<AiSettings> => unwrapResult(await commands.aiSettings()),
  /** `apiKey`: undefined keeps the stored key, an empty string clears it. */
  aiSetSettings: async (baseUrl: string, model: string, apiKey?: string): Promise<AiSettings> =>
    unwrapResult(await commands.aiSetSettings(baseUrl, model, apiKey ?? null)),
  aiDirect: async (request: string): Promise<AiResult> => unwrapResult(await commands.aiDirect(request)),
  aiCancel: async (): Promise<void> => {
    await commands.aiCancel();
  },
  openMusicFolder: async (): Promise<void> => {
    unwrapResult(await commands.openMusicFolder());
  },
  mcpStatus: async (): Promise<McpStatus> => unwrapResult(await commands.mcpStatus()),
  mcpSetEnabled: async (enabled: boolean): Promise<McpStatus> =>
    unwrapResult(await commands.mcpSetEnabled(enabled)),
};
