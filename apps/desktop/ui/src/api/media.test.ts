import { isVideoFile, VIDEO_EXTENSIONS } from './media';

describe('isVideoFile', () => {
  it('accepts supported video extensions', () => {
    for (const ext of VIDEO_EXTENSIONS) {
      expect(isVideoFile(`/path/to/video.${ext}`)).toBe(true);
      expect(isVideoFile(`/path/to/video.${ext.toUpperCase()}`)).toBe(true);
    }
  });

  it('rejects unsupported extensions', () => {
    expect(isVideoFile('/path/to/file.txt')).toBe(false);
    expect(isVideoFile('/path/to/file.jpg')).toBe(false);
    expect(isVideoFile('/path/to/file.mp3')).toBe(false);
    expect(isVideoFile('/path/to/file.pdf')).toBe(false);
  });

  it('handles paths without extensions', () => {
    expect(isVideoFile('/path/to/noextension')).toBe(false);
  });
});
