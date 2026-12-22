import { useCallback, useState } from 'react';
import { storageApi } from '../../lib/api';
import { reverseEngineeringApi } from '../../lib/reverse-engineering-api';
import type { AspectRatio, Attachment } from '../types';
import type {
  ReSourceRole,
  ReStagedReference,
  ReUniversalResourceType,
} from './ReverseReferenceUploadControl';

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

export interface UseReverseReferenceUploadOptions {
  projectId?: string;
  conversationId?: string;
  aspectRatio?: AspectRatio;
  onJobCreated?: (jobId: string | null, setId: string | null) => void;
  onAnalysisStarted?: () => void;
  onToast?: (title: string, description?: string, type?: 'success' | 'info' | 'error') => void;
}

export interface ReverseReferenceUploadController {
  stagedRefs: ReStagedReference[];
  rightsConfirmed: boolean;
  setRightsConfirmed: (next: boolean) => void;
  analyzing: boolean;
  styleName: string;
  setStyleName: (name: string) => void;
  modeGoal: 'extract_style' | 'build_template' | 'style_and_template';
  setModeGoal: (goal: 'extract_style' | 'build_template' | 'style_and_template') => void;
  targetAspectRatio: AspectRatio;
  setTargetAspectRatio: (ratio: AspectRatio) => void;
  briefNotes: string;
  setBriefNotes: (notes: string) => void;
  addFiles: (files: FileList) => void;
  changeRole: (id: string, role: ReSourceRole) => void;
  changeResourceType: (id: string, resourceType: ReUniversalResourceType) => void;
  updateRefMeta: (
    id: string,
    patch: Partial<Pick<ReStagedReference, 'userLabel' | 'purposeNote' | 'focusStartSec' | 'focusEndSec' | 'passageRange'>>,
  ) => void;
  removeRef: (id: string) => void;
  retryRef: (att: Attachment) => void;
  startAnalysis: (notes?: string) => Promise<void>;
  addToActiveSet: (setId: string) => Promise<void>;
  clearRefs: () => void;
}

function buildFocusSelection(ref: ReStagedReference) {
  const focus: { startSec?: number; endSec?: number; passageRange?: string } = {};
  const s = ref.focusStartSec !== undefined && ref.focusStartSec.trim() !== '' ? Number(ref.focusStartSec) : NaN;
  const e = ref.focusEndSec !== undefined && ref.focusEndSec.trim() !== '' ? Number(ref.focusEndSec) : NaN;
  if (Number.isFinite(s) && s >= 0 && s <= 7200) focus.startSec = s;
  if (Number.isFinite(e) && e >= 0 && e <= 7200) focus.endSec = e;
  if (ref.passageRange?.trim()) focus.passageRange = ref.passageRange.trim().slice(0, 160);
  return Object.keys(focus).length > 0 ? focus : undefined;
}

function mapAttachmentKindToResourceType(kind: Attachment['kind']): ReUniversalResourceType {
  if (kind === 'reference_image') return 'image';
  if (kind === 'voiceover') return 'audio';
  if (kind === 'script') return 'script';
  if (kind === 'other') return 'style_package';
  return 'video';
}

export function useReverseReferenceUpload({
  projectId,
  conversationId,
  aspectRatio = '9:16',
  onJobCreated,
  onAnalysisStarted,
  onToast,
}: UseReverseReferenceUploadOptions): ReverseReferenceUploadController {
  const [stagedRefs, setStagedRefs] = useState<ReStagedReference[]>([]);
  const [rightsConfirmed, setRightsConfirmed] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [styleName, setStyleName] = useState('');
  const [modeGoal, setModeGoal] = useState<'extract_style' | 'build_template' | 'style_and_template'>('style_and_template');
  const [targetAspectRatio, setTargetAspectRatio] = useState<AspectRatio>(aspectRatio);
  const [briefNotes, setBriefNotes] = useState('');

  const uploadSingleReference = useCallback(
    async (tempId: string, file: File, abortCtrl: AbortController) => {
      const lowerName = file.name.toLowerCase();
      const kind =
        file.type.startsWith('image/') || /\.(png|jpg|jpeg|webp)$/i.test(lowerName)
          ? 'reference_image'
          : file.type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|flac|ogg)$/i.test(lowerName)
            ? 'voiceover'
            : /\.(txt|md|srt|vtt)$/i.test(lowerName)
              ? 'script'
              : /\.(json|svg)$/i.test(lowerName)
                ? 'other'
                : 'reference_video';
      try {
        const intentRes = await storageApi.createUploadIntent({
          filename: file.name,
          size: file.size,
          mimeType: file.type || (kind === 'reference_image' ? 'image/png' : 'video/mp4'),
          kind,
          conversationId,
          projectId,
        });
        const chunkSize = intentRes.chunkSize || 5 * 1024 * 1024;
        let uploadedBytes = 0;

        setStagedRefs((prev) =>
          prev.map((r) =>
            r.attachment.id === tempId
              ? {
                  ...r,
                  attachment: {
                    ...r.attachment,
                    ticketId: intentRes.ticketId,
                    uploadUrl: intentRes.uploadUrl,
                    confirmUrl: intentRes.confirmUrl,
                  },
                }
              : r,
          ),
        );

        while (uploadedBytes < file.size) {
          if (abortCtrl.signal.aborted) throw new DOMException('Upload aborted', 'AbortError');
          const start = uploadedBytes;
          const end = Math.min(start + chunkSize, file.size);
          await storageApi.uploadChunk(
            intentRes.uploadUrl,
            file.slice(start, end),
            (loaded) => {
              const pct = Math.min(99, Math.round(((start + loaded) / Math.max(file.size, 1)) * 100));
              setStagedRefs((prev) =>
                prev.map((r) =>
                  r.attachment.id === tempId ? { ...r, attachment: { ...r.attachment, progress: pct } } : r,
                ),
              );
            },
            abortCtrl.signal,
            start,
          );
          uploadedBytes = end;
        }

        const confirmRes = await storageApi.confirmUpload(intentRes.confirmUrl);
        const asset = confirmRes.asset;

        setStagedRefs((prev) =>
          prev.map((r) =>
            r.attachment.id === tempId
              ? {
                  ...r,
                  attachment: {
                    ...r.attachment,
                    id: asset.id,
                    status: asset.status === 'processing' ? 'processing' : 'ready',
                    progress: 100,
                    mime: asset.mime,
                    url: asset.downloadUrl,
                    duration: asset.duration ? formatDuration(asset.duration) : undefined,
                    width: asset.width,
                    height: asset.height,
                  },
                }
              : r,
          ),
        );

        if (asset.status === 'processing') {
          const pollTimer = setInterval(async () => {
            try {
              const probeRes = await storageApi.getAssetStatus(asset.id);
              const probed = probeRes.asset;
              if (probed.status === 'ready') {
                clearInterval(pollTimer);
                setStagedRefs((prev) =>
                  prev.map((r) =>
                    r.attachment.id === asset.id
                      ? {
                          ...r,
                          attachment: {
                            ...r.attachment,
                            status: 'ready',
                            duration: probed.duration ? formatDuration(probed.duration) : undefined,
                            width: probed.width,
                            height: probed.height,
                          },
                        }
                      : r,
                  ),
                );
              } else if (probed.status === 'rejected') {
                clearInterval(pollTimer);
                setStagedRefs((prev) =>
                  prev.map((r) =>
                    r.attachment.id === asset.id
                      ? {
                          ...r,
                          attachment: {
                            ...r.attachment,
                            status: 'error',
                            error: probed.error || 'Media validation failed',
                          },
                        }
                      : r,
                  ),
                );
              }
            } catch {
              // ignore transient poll failures
            }
          }, 1200);
          setTimeout(() => clearInterval(pollTimer), 45000);
        }
      } catch (err: any) {
        if (abortCtrl.signal.aborted) {
          setStagedRefs((prev) => prev.filter((r) => r.attachment.id !== tempId));
          return;
        }
        setStagedRefs((prev) =>
          prev.map((r) =>
            r.attachment.id === tempId
              ? { ...r, attachment: { ...r.attachment, status: 'error', error: err?.message || 'Upload failed' } }
              : r,
          ),
        );
      }
    },
    [conversationId, projectId],
  );

  const addFiles = useCallback(
    (files: FileList) => {
      const fileArr = Array.from(files);
      const remainingSlots = Math.max(0, 8 - stagedRefs.length);
      const accepted = fileArr.slice(0, remainingSlots);
      if (accepted.length === 0) return;

      const nextItems: ReStagedReference[] = accepted.map((f) => {
        const lname = f.name.toLowerCase();
        const attType: Attachment['type'] = f.type.startsWith('image/')
          ? 'image'
          : f.type.startsWith('audio/') || /\.(mp3|wav|m4a|aac|flac|ogg)$/i.test(lname)
            ? 'audio'
            : /\.(txt|md|srt|vtt|json)$/i.test(lname)
              ? 'file'
              : 'video';
        const attKind: Attachment['kind'] = attType === 'image'
          ? 'reference_image'
          : attType === 'audio'
            ? 'voiceover'
            : attType === 'file'
              ? 'script'
              : 'reference_video';
        return {
          attachment: {
            id: `reup-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: f.name,
            size: formatFileSize(f.size),
            type: attType,
            kind: attKind,
            rawFile: f,
            mime: f.type || undefined,
            status: 'uploading',
            progress: 0,
            abortController: new AbortController(),
          },
          role: attType === 'audio' ? 'audio' : attType === 'file' ? 'overall' : 'overall',
          resourceType: mapAttachmentKindToResourceType(attKind),
        };
      });

      setStagedRefs((prev) => [...prev, ...nextItems].slice(0, 8));
      for (const item of nextItems) {
        if (item.attachment.rawFile && item.attachment.abortController) {
          void uploadSingleReference(item.attachment.id, item.attachment.rawFile, item.attachment.abortController);
        }
      }
    },
    [stagedRefs.length, uploadSingleReference],
  );

  const changeRole = useCallback((id: string, role: ReSourceRole) => {
    setStagedRefs((prev) => prev.map((r) => (r.attachment.id === id ? { ...r, role } : r)));
  }, []);

  const changeResourceType = useCallback((id: string, resourceType: ReUniversalResourceType) => {
    setStagedRefs((prev) => prev.map((r) => (r.attachment.id === id ? { ...r, resourceType } : r)));
  }, []);

  const updateRefMeta = useCallback(
    (
      id: string,
      patch: Partial<Pick<ReStagedReference, 'userLabel' | 'purposeNote' | 'focusStartSec' | 'focusEndSec' | 'passageRange'>>,
    ) => {
      setStagedRefs((prev) => prev.map((r) => (r.attachment.id === id ? { ...r, ...patch } : r)));
    },
    [],
  );

  const removeRef = useCallback((id: string) => {
    setStagedRefs((prev) => {
      const target = prev.find((r) => r.attachment.id === id);
      target?.attachment.abortController?.abort();
      return prev.filter((r) => r.attachment.id !== id);
    });
  }, []);

  const retryRef = useCallback(
    (att: Attachment) => {
      if (!att.rawFile) return;
      const ctrl = new AbortController();
      setStagedRefs((prev) =>
        prev.map((r) =>
          r.attachment.id === att.id
            ? { ...r, attachment: { ...r.attachment, status: 'uploading', error: undefined, abortController: ctrl } }
            : r,
        ),
      );
      void uploadSingleReference(att.id, att.rawFile, ctrl);
    },
    [uploadSingleReference],
  );

  const startAnalysis = useCallback(
    async (notes = '') => {
      const readyRefs = stagedRefs.filter((r) => r.attachment.status === 'ready');
      if (readyRefs.length === 0 || !rightsConfirmed) return;
      setAnalyzing(true);
      try {
        const trimmedNotes = (notes || briefNotes).trim();
        const trimmedName = styleName.trim();
        const created = await reverseEngineeringApi.createSet({
          title:
            trimmedName ||
            (trimmedNotes
              ? trimmedNotes.slice(0, 60)
              : `Style Set (${readyRefs.length} ref${readyRefs.length > 1 ? 's' : ''})`),
          ...(trimmedName ? { styleName: trimmedName } : {}),
          notes: trimmedNotes,
          projectId: projectId ?? null,
          conversationId: conversationId ?? null,
          modeGoal,
          targetAspectRatio,
          sources: readyRefs.map((r) => ({
            assetId: r.attachment.id,
            role: r.role,
            resourceType: r.resourceType,
            ...(r.userLabel?.trim() ? { userLabel: r.userLabel.trim() } : {}),
            ...(r.purposeNote?.trim() ? { purposeNote: r.purposeNote.trim() } : {}),
            ...(buildFocusSelection(r) ? { focusSelection: buildFocusSelection(r) } : {}),
            rightsConfirmed,
          })),
          autoStart: true,
        });
        onJobCreated?.(created.job?.id ?? null, created.set?.id ?? null);
        onAnalysisStarted?.();
        setStagedRefs([]);
        onToast?.('Style Extraction Started', 'Analyzing reference structure and streaming progress into Chat.');
      } catch (err: any) {
        onToast?.('Analysis failed', err?.message || 'Failed to start reference analysis', 'error');
      } finally {
        setAnalyzing(false);
      }
    },
    [stagedRefs, rightsConfirmed, briefNotes, styleName, projectId, conversationId, modeGoal, targetAspectRatio, onJobCreated, onAnalysisStarted, onToast],
  );

  const addToActiveSet = useCallback(
    async (setId: string) => {
      const readyRefs = stagedRefs.filter((r) => r.attachment.status === 'ready');
      if (!setId || readyRefs.length === 0 || !rightsConfirmed) return;
      setAnalyzing(true);
      try {
        await reverseEngineeringApi.addSetResources(
          setId,
          readyRefs.map((r) => ({
            assetId: r.attachment.id,
            role: r.role,
            resourceType: r.resourceType,
            ...(r.userLabel?.trim() ? { userLabel: r.userLabel.trim() } : {}),
            ...(r.purposeNote?.trim() ? { purposeNote: r.purposeNote.trim() } : {}),
            ...(buildFocusSelection(r) ? { focusSelection: buildFocusSelection(r) } : {}),
            rightsConfirmed,
          })),
        );
        setStagedRefs([]);
        onAnalysisStarted?.();
        onToast?.('Resources Added', 'Updated active reference set cleanly.');
      } catch (err: any) {
        onToast?.('Failed to add resources', err?.message || 'Could not append resources to active set', 'error');
      } finally {
        setAnalyzing(false);
      }
    },
    [stagedRefs, rightsConfirmed, onAnalysisStarted, onToast],
  );

  const clearRefs = useCallback(() => {
    setStagedRefs([]);
  }, []);

  return {
    stagedRefs,
    rightsConfirmed,
    setRightsConfirmed,
    analyzing,
    styleName,
    setStyleName,
    modeGoal,
    setModeGoal,
    targetAspectRatio,
    setTargetAspectRatio,
    briefNotes,
    setBriefNotes,
    addFiles,
    changeRole,
    changeResourceType,
    updateRefMeta,
    removeRef,
    retryRef,
    startAnalysis,
    addToActiveSet,
    clearRefs,
  };
}
