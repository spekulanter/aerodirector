import { useCallback, useEffect, useRef, useState, useMemo } from 'react';
import { Button } from '../components/Button';
import { useProject } from '../project/store';
import type { EditRequest, TimelineClip } from '../bindings';
import { prepareGain, prepareFade, dedupCommit, FLICKS_PER_SEC } from './inspectorAudioDedup';
import { protectionToggle } from './protectionModel';
import { formatSeqTime, parseFrameRate, exactTimeToFrame, formatFrameTimecode, frameFlicks } from '../api/time';
import { parseId } from '../api/ids';

interface InspectorProps {
  clip: TimelineClip | null;
  onExport: () => void;
  onQuickAdjust: () => void;
