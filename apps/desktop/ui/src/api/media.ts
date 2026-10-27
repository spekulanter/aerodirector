export const VIDEO_EXTENSIONS = ['mp4', 'mov', 'mkv', 'avi', 'mxf'];

export function isVideoFile(path: string): boolean {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  return VIDEO_EXTENSIONS.includes(ext);
}
