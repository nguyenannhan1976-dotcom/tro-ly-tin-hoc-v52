import React from 'react';
import type { GradeLevel, LessonMaterial } from '../types';
import { MaterialService } from '../services/materialService';
import { LibraryService, emitLibraryUpdated, onLibraryUpdated } from '../services/libraryService';
import { saveMaterialToCloudStrict, enqueuePendingCloudSync, removePendingCloudSync } from '../services/firestoreSyncService';
import {
  getMaterialConfirmationState,
  hasCompleteFourFrames,
  type MaterialConfirmationState,
} from '../utils/materialConfirmation';
import {
  loadLastMaterialIdForLesson,
  saveLastMaterialIdForLesson,
} from '../utils/materialSync';

export type MaterialSourceTab = 'upload' | 'manual';

const toActiveTab = (st?: string): MaterialSourceTab =>
  st === 'manual' ? 'manual' : 'upload';

export interface QueuedUploadFile {
  name: string;
  size: number;
  originalSize?: number;
  mimeType: string;
  dataBase64: string;
  previewUrl?: string;
  pageCount?: number;
  compressed?: boolean;
  fileHash?: string;
}

interface LessonMaterialContextValue {
  activeMaterial: LessonMaterial | null;
  confirmationState: MaterialConfirmationState;
  sourceType: MaterialSourceTab;
  setSourceType: (tab: MaterialSourceTab) => void;
  uploadedFiles: QueuedUploadFile[];
  setUploadedFiles: React.Dispatch<React.SetStateAction<QueuedUploadFile[]>>;
  manualText: string;
  setManualText: React.Dispatch<React.SetStateAction<string>>;
  forcePdfOcr: boolean;
  setForcePdfOcr: React.Dispatch<React.SetStateAction<boolean>>;
  getCachedByHash: (contentHash: string) => LessonMaterial | null;
  cacheMaterialByHash: (contentHash: string, mat: LessonMaterial) => void;
  setActiveMaterialForLesson: (mat: LessonMaterial | null) => void;
  selectLibraryMaterial: (mat: LessonMaterial) => void;
  applySyncedMaterial: (mat: LessonMaterial) => void;
  preserveInputsForNextSync: () => void;
  invalidateMaterial: (opts?: { invalidateOnServer?: boolean }) => void;
  pendingCloudSyncCount: number;
  retryPendingCloudSync: () => Promise<void>;
}

const LessonMaterialContext = React.createContext<LessonMaterialContextValue | null>(null);

interface LessonMaterialProviderProps {
  currentGrade: GradeLevel;
  currentLesson: string;
  children: React.ReactNode;
}

export const LessonMaterialProvider: React.FC<LessonMaterialProviderProps> = ({
  currentGrade,
  currentLesson,
  children,
}) => {
  const [activeMaterial, setActiveMaterial] = React.useState<LessonMaterial | null>(null);
  const [sourceType, setSourceType] = React.useState<MaterialSourceTab>('upload');
  const [uploadedFiles, setUploadedFiles] = React.useState<QueuedUploadFile[]>([]);
  const [manualText, setManualText] = React.useState<string>('');
  const [forcePdfOcr, setForcePdfOcr] = React.useState<boolean>(false);
  const [pendingCloudSyncCount, setPendingCloudSyncCount] = React.useState<number>(() =>
    LibraryService.getPendingCloudSyncCount()
  );

  // Shared content-hash cache across WorksheetModule and GameWorkshopModule
  const hashCacheRef = React.useRef<Map<string, LessonMaterial>>(new Map());
  const pendingLibraryMaterialRef = React.useRef<LessonMaterial | null>(null);
  const preserveInputsOnSyncRef = React.useRef<boolean>(false);
  const loadSeqRef = React.useRef<number>(0);
  const activeMaterialRef = React.useRef<LessonMaterial | null>(null);

  React.useEffect(() => {
    return onLibraryUpdated(() => {
      setPendingCloudSyncCount(LibraryService.getPendingCloudSyncCount());
    });
  }, []);

  const retryPendingCloudSync = React.useCallback(async () => {
    await LibraryService.retryPendingCloudSync();
    setPendingCloudSyncCount(LibraryService.getPendingCloudSyncCount());
  }, []);

  React.useEffect(() => {
    activeMaterialRef.current = activeMaterial;
    if (activeMaterial?.analysis?.contentHash && hasCompleteFourFrames(activeMaterial)) {
      hashCacheRef.current.set(activeMaterial.analysis.contentHash, activeMaterial);
    }
  }, [activeMaterial]);

  const getCachedByHash = React.useCallback((contentHash: string): LessonMaterial | null => {
    if (!contentHash) return null;
    const hit = hashCacheRef.current.get(contentHash);
    if (hit && hasCompleteFourFrames(hit)) {
      return hit;
    }
    return null;
  }, []);

  const cacheMaterialByHash = React.useCallback((contentHash: string, mat: LessonMaterial) => {
    if (!contentHash || !mat || !hasCompleteFourFrames(mat)) return;
    hashCacheRef.current.set(contentHash, mat);
  }, []);

  // Sync only when grade or lesson actually changes (NOT when switching Worksheet <-> Game modules!)
  React.useEffect(() => {
    const seq = ++loadSeqRef.current;
    const pending = pendingLibraryMaterialRef.current;
    const isPendingMatch =
      pending && pending.grade === currentGrade && pending.lessonTitle === currentLesson;

    if (isPendingMatch) {
      pendingLibraryMaterialRef.current = null;
      const shouldPreserve = preserveInputsOnSyncRef.current;
      preserveInputsOnSyncRef.current = false;
      activeMaterialRef.current = pending;
      setActiveMaterial(pending);
      if (pending.sourceType) {
        setSourceType(toActiveTab(pending.sourceType));
      }
      if (!shouldPreserve && pending.sourceType === 'manual' && pending.manualText) {
        setManualText(pending.manualText);
      }
      if (pending.id) {
        saveLastMaterialIdForLesson(currentGrade, currentLesson, pending.id);
      }
      return;
    }

    // Also keep activeMaterial if it already strictly matches the new (currentGrade, currentLesson)
    const currentMat = activeMaterialRef.current;
    if (
      currentMat &&
      currentMat.grade === currentGrade &&
      currentMat.lessonTitle === currentLesson &&
      hasCompleteFourFrames(currentMat) &&
      currentMat.analysis?.isMatchLesson !== false
    ) {
      preserveInputsOnSyncRef.current = false;
      saveLastMaterialIdForLesson(currentGrade, currentLesson, currentMat.id);
      return;
    }

    // Grade or lesson changed: invalidate previous material & confirmation immediately
    activeMaterialRef.current = null;
    setActiveMaterial(null);
    if (preserveInputsOnSyncRef.current) {
      preserveInputsOnSyncRef.current = false;
    } else {
      setUploadedFiles([]);
      setManualText('');
    }

    const lastMatId = loadLastMaterialIdForLesson(currentGrade, currentLesson);

    LibraryService.listMaterialsMerged({ grade: currentGrade, lessonTitle: currentLesson })
      .then(({ materials }) => {
        if (loadSeqRef.current !== seq) return;
        const list = Array.isArray(materials) ? materials : [];
        if (list.length > 0) {
          const validList = list.filter(
            (m) =>
              m.grade === currentGrade &&
              m.lessonTitle === currentLesson &&
              hasCompleteFourFrames(m) &&
              m.analysis?.isMatchLesson !== false
          );
          const matched =
            (lastMatId ? validList.find((m) => m.id === lastMatId) : undefined) ||
            validList.find((m) => m.analysis?.isConfirmedByTeacher) ||
            validList[0];
          if (matched) {
            activeMaterialRef.current = matched;
            setActiveMaterial(matched);
            if (matched.sourceType) {
              setSourceType(toActiveTab(matched.sourceType));
            }
            if (matched.sourceType === 'manual' && matched.manualText) {
              setManualText(matched.manualText);
            }
            saveLastMaterialIdForLesson(currentGrade, currentLesson, matched.id);
          }
        }
      })
      .catch(() => {});
  }, [currentGrade, currentLesson]);

  const setActiveMaterialForLesson = React.useCallback(
    (mat: LessonMaterial | null) => {
      // Bump seq so any in-flight lesson load cannot overwrite a fresh analysis/confirmation
      loadSeqRef.current += 1;
      activeMaterialRef.current = mat;
      setActiveMaterial(mat);
      if (mat?.id && mat.grade && mat.lessonTitle) {
        saveLastMaterialIdForLesson(mat.grade, mat.lessonTitle, mat.id);
      }
    },
    []
  );

  const selectLibraryMaterial = React.useCallback((mat: LessonMaterial) => {
    loadSeqRef.current += 1;
    pendingLibraryMaterialRef.current = mat;
    activeMaterialRef.current = mat;
    setActiveMaterial(mat);
    if (mat.sourceType) {
      setSourceType(toActiveTab(mat.sourceType));
    }
    if (mat.sourceType === 'manual' && mat.manualText) {
      setManualText(mat.manualText);
    }
    if (mat.id && mat.grade && mat.lessonTitle) {
      saveLastMaterialIdForLesson(mat.grade, mat.lessonTitle, mat.id);
    }
  }, []);

  const applySyncedMaterial = React.useCallback((mat: LessonMaterial) => {
    // Preserve uploadedFiles/manualText/sourceType AND all 4 analysis frames while grade/lesson sync completes
    loadSeqRef.current += 1;
    pendingLibraryMaterialRef.current = mat;
    preserveInputsOnSyncRef.current = true;
    activeMaterialRef.current = mat;
    setActiveMaterial(mat);
    if (mat.sourceType) {
      setSourceType(toActiveTab(mat.sourceType));
    }
    if (mat.id && mat.grade && mat.lessonTitle) {
      saveLastMaterialIdForLesson(mat.grade, mat.lessonTitle, mat.id);
    }
  }, []);

  const preserveInputsForNextSync = React.useCallback(() => {
    preserveInputsOnSyncRef.current = true;
  }, []);

  const invalidateMaterial = React.useCallback(
    (opts?: { invalidateOnServer?: boolean }) => {
      loadSeqRef.current += 1;
      const prev = activeMaterialRef.current;
      activeMaterialRef.current = null;
      setActiveMaterial(null);

      if (
        opts?.invalidateOnServer !== false &&
        prev?.id &&
        prev.analysis?.isConfirmedByTeacher
      ) {
        MaterialService.invalidateMaterial(prev.id).catch(() => {});
        const unconfirmedCopy: LessonMaterial = {
          ...prev,
          analysis: {
            ...prev.analysis,
            isConfirmedByTeacher: false,
            confirmationRecord: undefined,
          },
        };
        saveMaterialToCloudStrict(unconfirmedCopy)
          .then((res) => {
            if (res.ok) {
              removePendingCloudSync('material', unconfirmedCopy.id);
            } else {
              enqueuePendingCloudSync({
                id: unconfirmedCopy.id,
                kind: 'material',
                label: unconfirmedCopy.lessonTitle || unconfirmedCopy.id,
                payload: unconfirmedCopy,
                lastError: res.error,
                lastCode: res.code,
              });
            }
            emitLibraryUpdated({ reason: 'material-invalidated' });
          })
          .catch(() => {});
      }
    },
    []
  );

  const confirmationState = React.useMemo(
    () => getMaterialConfirmationState(activeMaterial, currentGrade, currentLesson),
    [activeMaterial, currentGrade, currentLesson]
  );

  const value = React.useMemo<LessonMaterialContextValue>(
    () => ({
      activeMaterial,
      confirmationState,
      sourceType,
      setSourceType,
      uploadedFiles,
      setUploadedFiles,
      manualText,
      setManualText,
      forcePdfOcr,
      setForcePdfOcr,
      getCachedByHash,
      cacheMaterialByHash,
      setActiveMaterialForLesson,
      selectLibraryMaterial,
      applySyncedMaterial,
      preserveInputsForNextSync,
      invalidateMaterial,
      pendingCloudSyncCount,
      retryPendingCloudSync,
    }),
    [
      activeMaterial,
      confirmationState,
      sourceType,
      uploadedFiles,
      manualText,
      forcePdfOcr,
      getCachedByHash,
      cacheMaterialByHash,
      setActiveMaterialForLesson,
      selectLibraryMaterial,
      applySyncedMaterial,
      preserveInputsForNextSync,
      invalidateMaterial,
      pendingCloudSyncCount,
      retryPendingCloudSync,
    ]
  );

  return (
    <LessonMaterialContext.Provider value={value}>
      {children}
    </LessonMaterialContext.Provider>
  );
};

export function useLessonMaterial(): LessonMaterialContextValue {
  const ctx = React.useContext(LessonMaterialContext);
  if (!ctx) {
    throw new Error('useLessonMaterial must be used within a LessonMaterialProvider');
  }
  return ctx;
}
