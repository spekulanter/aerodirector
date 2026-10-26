// Focused tests for Inspector source file lookup helpers.
// Self-asserting script, same convention as ./inspectorAudioDedup.test.ts.
// Run: node --experimental-strip-types src/studio/inspectorSourceLookup.test.ts
import { extractFilename, findMediaById } from './inspectorSourceLookup.ts';
import type { MediaDescriptor } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

// --- extractFilename ---
assert(extractFilename('') === '', 'extractFilename empty string');
assert(extractFilename('video.mp4') === 'video.mp4', 'extractFilename no separator');
assert(extractFilename('/path/to/video.mp4') === 'video.mp4', 'extractFilename Unix path');
assert(extractFilename('C:\\Users\\test\\video.mp4') === 'video.mp4', 'extractFilename Windows path');
assert(extractFilename('/home/user/project/clip.mov') === 'clip.mov', 'extractFilename Unix deep path');
assert(extractFilename('D:\\Projects\\AeroDirector\\media\\DJI_0001.mp4') === 'DJI_0001.mp4', 'extractFilename Windows deep path');
assert(extractFilename('relative/path/file.txt') === 'file.txt', 'extractFilename relative path');
assert(extractFilename('file_with_no_extension') === 'file_with_no_extension', 'extractFilename no extension');
assert(extractFilename('/trailing/slash/') === '', 'extractFilename trailing slash');
assert(extractFilename('C:\\') === '', 'extractFilename Windows root');

// Edge cases with mixed separators (should handle gracefully)
assert(extractFilename('mixed/path\\separators/file.mp4') === 'file.mp4', 'extractFilename mixed separators');

// --- findMediaById ---
const mockMedia: MediaDescriptor[] = [
  {
    id: 'media_001',
    original_path: '/path/to/video1.mp4',
    proxy_path: null,
    frame_rate: { num: 30, den: 1 },
    time_base: { num: 1, den: 30 },
    frame_count: 300,
    duration: { ticks: '300', time_base: { num: 1, den: 30 } },
    resolution: { width: 1920, height: 1080 },
    has_audio: true,
    dji_summary: null,
    srt_path: null,
  },
  {
    id: 'media_002',
    original_path: 'C:\\Users\\test\\video2.mov',
    proxy_path: '/tmp/proxy.mov',
    frame_rate: { num: 24, den: 1 },
    time_base: { num: 1, den: 24 },
    frame_count: 480,
    duration: { ticks: '480', time_base: { num: 1, den: 24 } },
    resolution: { width: 3840, height: 2160 },
    has_audio: false,
    dji_summary: null,
    srt_path: null,
  },
];

const found1 = findMediaById(mockMedia, 'media_001');
assert(found1 !== undefined, 'findMediaById finds existing media_001');
assert(found1?.original_path === '/path/to/video1.mp4', 'findMediaById returns correct media_001');

const found2 = findMediaById(mockMedia, 'media_002');
assert(found2 !== undefined, 'findMediaById finds existing media_002');
assert(found2?.original_path === 'C:\\Users\\test\\video2.mov', 'findMediaById returns correct media_002');

const notFound = findMediaById(mockMedia, 'media_999');
assert(notFound === undefined, 'findMediaById returns undefined for non-existent ID');

const emptyResult = findMediaById([], 'media_001');
assert(emptyResult === undefined, 'findMediaById returns undefined for empty array');

// --- Integration scenario: extract filename from found media ---
const media = findMediaById(mockMedia, 'media_001');
assert(media !== undefined, 'integration: media found');
const filename = extractFilename(media!.original_path);
assert(filename === 'video1.mp4', 'integration: filename extracted correctly');

const media2 = findMediaById(mockMedia, 'media_002');
assert(media2 !== undefined, 'integration: media2 found');
const filename2 = extractFilename(media2!.original_path);
assert(filename2 === 'video2.mov', 'integration: Windows path filename extracted correctly');

console.log('All inspectorSourceLookup tests passed.');
