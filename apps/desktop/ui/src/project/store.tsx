// Project state store: single mutable-state path from the UI into the real
// generated commands (or the separated browser demo). Refreshes actual state
// after successful commands and surfaces ApiError / stale revisions visibly.
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { EditRequest, FrameRate, ProjectState } from '../bindings';
import { nativeApi } from '../api/native';
import { CommandError } from '../api/adapter';
import { demoApi } from '../api/demo';
import { isTauriEnvironment } from '../env';
import { canRetry, initialRate, rateReducer } from './rateState';
import type { RateStatus } from './rateState';
import { enterOperation, leaveOperation } from './operationGate';
import type { OperationGate } from './operationGate';
