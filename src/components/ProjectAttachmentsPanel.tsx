import { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCode2,
  FileText,
  Image as ImageIcon,
  Link2,
  Loader2,
  Paperclip,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  deleteObject,
  getDownloadURL,
  ref as storageRef,
  uploadBytesResumable,
} from 'firebase/storage';
import { useAuth } from '../contexts/AuthContext';
import { type AppLang, getStoredAppLang, usePreferences } from '../contexts/PreferencesContext';
import { getLocalizedAttachmentMeta } from '../i18n/erpLabels';
import { db, handleFirestoreError, OperationType, storage } from '../lib/firebase';
import {
  type AttachmentCategory,
  type ProjectAttachment,
  WORKSPACE_ID,
} from '../types/erp';

const ATTACHMENT_BADGE_CLASS: Record<AttachmentCategory, string> = {
  client_requests:
    'bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800',
  client_designs:
    'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 border-amber-200 dark:border-amber-800',
  production_files:
    'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
};

export const MAX_DIRECT_UPLOAD_BYTES = 100 * 1024 * 1024; // 100 MB
const MAX_CHUNKED_FALLBACK_BYTES = 25 * 1024 * 1024; // 25 MB automatic Firestore chunk fallback
const RAW_CHUNK_BYTES = 480 * 1024; // 480 KB raw -> 640 KB base64 (< 750 KB rule cap)
const MAX_INLINE_URL_LENGTH = 720000;
const STORAGE_STALL_TIMEOUT_MS = 6000;
const STORAGE_SETUP_ERROR_PREFIX = 'STORAGE_SETUP_REQUIRED::';

let storageKnownUnavailableInSession = false;

const RECOMMENDED_STORAGE_RULES = `rules_version = '2';
service firebase.storage {
  match /b/{bucket}/o {
    match /projects/{projectId}/attachments/{allPaths=**} {
      allow read, write: if request.auth != null
        && (request.resource == null || request.resource.size <= 100 * 1024 * 1024);
    }
  }
}`;

export interface PendingAttachmentDraft {
  tempId: string;
  category: AttachmentCategory;
  fileName: string;
  mimeType: string;
  fileSize: number;
  fileUrl: string;
  storageKind: 'inline' | 'firebase_storage' | 'firestore_chunked' | 'external_link';
  rawFile?: File;
  note?: string;
}

export interface UploadProgressInfo {
  fileName: string;
  progress: number;
  index: number;
  total: number;
  stageLabel?: string;
}

function formatFileSize(bytes: number, lang: AppLang = getStoredAppLang()): string {
  if (!bytes || bytes <= 0) return lang === 'en' ? 'External Link' : 'Harici Bağlantı';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isImageMimeOrUrl(mimeType: string, url: string): boolean {
  if (mimeType.startsWith('image/')) return true;
  if (url.startsWith('data:image/')) return true;
  return /\.(png|jpe?g|webp|gif|svg)(\?.*)?$/i.test(url);
}

function uint8ToBase64(bytes: Uint8Array): string {
  const SLICE = 0x2000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += SLICE) {
    const sub = bytes.subarray(i, Math.min(i + SLICE, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buf = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function compressImageFile(file: File): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Görsel okunamadı.'));
      el.src = objectUrl;
    });

    const attempts = [
      { maxDim: 1400, quality: 0.82 },
      { maxDim: 1100, quality: 0.72 },
      { maxDim: 840, quality: 0.6 },
    ];

    for (const attempt of attempts) {
      const scale = Math.min(1, attempt.maxDim / Math.max(img.width, img.height, 1));
      const w = Math.max(1, Math.round(img.width * scale));
      const h = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Tarayıcı görsel işleme desteği yok.');
      ctx.drawImage(img, 0, 0, w, h);
      const dataUrl = canvas.toDataURL('image/jpeg', attempt.quality);
      if (dataUrl.length <= MAX_INLINE_URL_LENGTH) {
        return dataUrl;
      }
    }
    throw new Error('Görsel sıkıştırma sonrası eşiği aştı.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Dosya okunamadı.'));
    reader.readAsDataURL(file);
  });
}

function sanitizeStorageFileName(fileName: string): string {
  return (
    fileName
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9._-]/g, '_')
      .slice(0, 120) || 'dosya'
  );
}

function isStorageConfigOrPermissionError(err: unknown): boolean {
  const code = (err as { code?: string })?.code || '';
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  return (
    code === 'storage/unauthorized' ||
    code === 'storage/bucket-not-found' ||
    code === 'storage/unauthenticated' ||
    code === 'storage/project-not-found' ||
    code === 'storage/retry-limit-exceeded' ||
    code === 'storage/canceled' ||
    code === 'storage/unknown' ||
    msg.includes('storage_stall_timeout')
  );
}

function uploadFileToFirebaseStorage(
  file: File,
  storagePath: string,
  mimeType: string,
  onProgress?: (pct: number) => void,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const fileRef = storageRef(storage, storagePath);
    const task = uploadBytesResumable(fileRef, file, {
      contentType: mimeType || 'application/octet-stream',
    });

    let settled = false;
    let lastBytes = 0;

    const stallTimer = window.setTimeout(() => {
      if (!settled && lastBytes === 0) {
        settled = true;
        storageKnownUnavailableInSession = true;
        try {
          task.cancel();
        } catch {
          // Ignore cancel error
        }
        reject(new Error('STORAGE_STALL_TIMEOUT'));
      }
    }, STORAGE_STALL_TIMEOUT_MS);

    task.on(
      'state_changed',
      (snapshot) => {
        lastBytes = snapshot.bytesTransferred;
        if (lastBytes > 0) {
          window.clearTimeout(stallTimer);
        }
        if (snapshot.totalBytes > 0) {
          const pct = Math.min(100, Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100));
          onProgress?.(pct);
        }
      },
      (err) => {
        window.clearTimeout(stallTimer);
        if (settled) return;
        settled = true;
        if (isStorageConfigOrPermissionError(err)) {
          storageKnownUnavailableInSession = true;
        }
        reject(err instanceof Error ? err : new Error('Dosya bulut depolamaya yüklenemedi.'));
      },
      () => {
        window.clearTimeout(stallTimer);
        if (settled) return;
        settled = true;
        getDownloadURL(task.snapshot.ref)
          .then((url) => resolve(url))
          .catch((err) => reject(err));
      },
    );
  });
}

async function uploadFileInFirestoreChunks(params: {
  projectId: string;
  attId: string;
  file: File;
  category: AttachmentCategory;
  clientUids: string[];
  userId: string;
  onProgress?: (pct: number) => void;
}): Promise<number> {
  const { projectId, attId, file, category, clientUids, userId, onProgress } = params;
  const totalChunks = Math.max(1, Math.ceil(file.size / RAW_CHUNK_BYTES));

  for (let idx = 0; idx < totalChunks; idx += 1) {
    const start = idx * RAW_CHUNK_BYTES;
    const end = Math.min(file.size, start + RAW_CHUNK_BYTES);
    const buffer = await file.slice(start, end).arrayBuffer();
    const b64 = uint8ToBase64(new Uint8Array(buffer));

    await setDoc(doc(db, 'projects', projectId, 'attachments', attId, 'chunks', `c_${idx}`), {
      projectId,
      attachmentId: attId,
      chunkIndex: idx,
      data: b64,
      category,
      clientUids,
      workspaceId: WORKSPACE_ID,
      createdBy: userId,
      createdAt: serverTimestamp(),
    });

    const pct = Math.min(100, Math.round(((idx + 1) / totalChunks) * 100));
    onProgress?.(pct);
  }

  return totalChunks;
}

async function fetchChunkedAttachmentBlob(params: {
  projectId: string;
  attachmentId: string;
  mimeType: string;
  userId: string;
  isExternalClient: boolean;
}): Promise<Blob> {
  const { projectId, attachmentId, mimeType, userId, isExternalClient } = params;
  const colRef = collection(db, 'projects', projectId, 'attachments', attachmentId, 'chunks');
  const q = isExternalClient
    ? query(
        colRef,
        where('workspaceId', '==', WORKSPACE_ID),
        where('clientUids', 'array-contains', userId),
        where('category', 'in', ['client_requests', 'client_designs']),
      )
    : query(colRef, where('workspaceId', '==', WORKSPACE_ID));

  const snap = await getDocs(q);
  const parts = snap.docs
    .map((d) => d.data() as { chunkIndex: number; data: string })
    .sort((a, b) => a.chunkIndex - b.chunkIndex)
    .map((c) => base64ToUint8(c.data));

  if (parts.length === 0) {
    throw new Error('Dosya parçaları bulunamadı.');
  }
  return new Blob(parts, { type: mimeType || 'application/octet-stream' });
}

export async function prepareAttachmentFromFile(
  file: File,
  category: AttachmentCategory,
  note?: string,
  lang: AppLang = getStoredAppLang(),
): Promise<PendingAttachmentDraft> {
  if (file.size > MAX_DIRECT_UPLOAD_BYTES) {
    throw new Error(
      lang === 'en'
        ? `"${file.name}" (${formatFileSize(file.size, lang)}) exceeds the 100 MB direct upload limit. For larger files, use the "Cloud Link" option on the right.`
        : `"${file.name}" (${formatFileSize(file.size, lang)}) 100 MB doğrudan yükleme sınırını aşıyor. Daha büyük dosyalar için sağdaki "Bulut Linki" alanını kullanabilirsiniz.`,
    );
  }

  const isImage = file.type.startsWith('image/');
  const mimeType = (file.type || (isImage ? 'image/jpeg' : 'application/octet-stream')).slice(0, 120);
  const cleanName = file.name.slice(0, 180);
  const cleanNote = note?.trim().slice(0, 300) || undefined;

  if (isImage && file.size <= 4 * 1024 * 1024) {
    try {
      const compressedUrl = await compressImageFile(file);
      return {
        tempId: `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        category,
        fileName: cleanName,
        mimeType: 'image/jpeg',
        fileSize: file.size,
        fileUrl: compressedUrl,
        storageKind: 'inline',
        note: cleanNote,
      };
    } catch {
      // Fall through to large upload path
    }
  } else if (!isImage && file.size <= 500 * 1024) {
    const inlineUrl = await readFileAsDataUrl(file);
    if (inlineUrl.length <= MAX_INLINE_URL_LENGTH) {
      return {
        tempId: `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        category,
        fileName: cleanName,
        mimeType,
        fileSize: file.size,
        fileUrl: inlineUrl,
        storageKind: 'inline',
        note: cleanNote,
      };
    }
  }

  // Files between 500 KB and 100 MB
  return {
    tempId: `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    category,
    fileName: cleanName,
    mimeType,
    fileSize: file.size,
    fileUrl: '',
    storageKind: 'firebase_storage',
    rawFile: file,
    note: cleanNote,
  };
}

export async function uploadPendingAttachments(params: {
  projectId: string;
  brandId: string;
  clientUids?: string[];
  items: PendingAttachmentDraft[];
  userId: string;
  uploaderName: string;
  uploaderType: 'internal' | 'external_client';
  lang?: AppLang;
  onProgress?: (info: UploadProgressInfo) => void;
}): Promise<void> {
  const {
    projectId,
    brandId,
    clientUids = [],
    items,
    userId,
    uploaderName,
    uploaderType,
    lang = getStoredAppLang(),
    onProgress,
  } = params;

  const stageStorageLabel =
    lang === 'en' ? 'Uploading to cloud storage...' : 'Bulut depolamaya yükleniyor...';
  const stageChunkLabel =
    lang === 'en' ? 'Saving to cloud database...' : 'Bulut veritabanına kaydediliyor...';

  for (let i = 0; i < items.length; i += 1) {
    const item = items[i];
    const attId = `att_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 6)}`;
    let finalUrl = item.fileUrl;
    let finalStorageKind: ProjectAttachment['storageKind'] = item.storageKind;
    let storagePath: string | undefined;
    let chunkCount: number | undefined;

    if (item.storageKind === 'firebase_storage' && item.rawFile) {
      const canUseChunkFallback = item.rawFile.size <= MAX_CHUNKED_FALLBACK_BYTES;
      let uploadedViaStorage = false;

      if (!storageKnownUnavailableInSession || !canUseChunkFallback) {
        const safeName = sanitizeStorageFileName(item.fileName);
        storagePath = `projects/${projectId}/attachments/${attId}_${safeName}`;
        onProgress?.({
          fileName: item.fileName,
          progress: 0,
          index: i + 1,
          total: items.length,
          stageLabel: stageStorageLabel,
        });
        try {
          finalUrl = await uploadFileToFirebaseStorage(
            item.rawFile,
            storagePath,
            item.mimeType,
            (pct) => {
              onProgress?.({
                fileName: item.fileName,
                progress: pct,
                index: i + 1,
                total: items.length,
                stageLabel: stageStorageLabel,
              });
            },
          );
          uploadedViaStorage = true;
        } catch (err) {
          storagePath = undefined;
          if (!canUseChunkFallback || !isStorageConfigOrPermissionError(err)) {
            if (isStorageConfigOrPermissionError(err)) {
              throw new Error(
                lang === 'en'
                  ? `${STORAGE_SETUP_ERROR_PREFIX}For files between 25 MB and 100 MB, Firebase Console > Storage must be enabled and the rule below published (files up to 25 MB are stored directly in the cloud database).`
                  : `${STORAGE_SETUP_ERROR_PREFIX}25 MB - 100 MB arası dosyalar için Firebase Console > Storage bölümünün aktif edilmesi ve aşağıdaki kuralın yayınlanması gerekir (25 MB'a kadar olan dosyalar doğrudan bulut veritabanına kaydedilir).`,
              );
            }
            throw err;
          }
        }
      }

      if (!uploadedViaStorage) {
        finalStorageKind = 'firestore_chunked';
        finalUrl = `chunked://${attId}`;
        onProgress?.({
          fileName: item.fileName,
          progress: 0,
          index: i + 1,
          total: items.length,
          stageLabel: stageChunkLabel,
        });
        chunkCount = await uploadFileInFirestoreChunks({
          projectId,
          attId,
          file: item.rawFile,
          category: item.category,
          clientUids,
          userId,
          onProgress: (pct) => {
            onProgress?.({
              fileName: item.fileName,
              progress: pct,
              index: i + 1,
              total: items.length,
              stageLabel: stageChunkLabel,
            });
          },
        });
      }
    }

    const payload: Record<string, unknown> = {
      projectId,
      brandId,
      category: item.category,
      fileName: item.fileName.slice(0, 180),
      mimeType: item.mimeType.slice(0, 120),
      fileSize: item.fileSize,
      fileUrl: finalUrl,
      storageKind: finalStorageKind,
      uploadedByName: uploaderName.slice(0, 100),
      uploadedByType: uploaderType,
      clientUids,
      workspaceId: WORKSPACE_ID,
      createdBy: userId,
      createdAt: serverTimestamp(),
    };
    if (storagePath) {
      payload.storagePath = storagePath.slice(0, 400);
    }
    if (chunkCount) {
      payload.chunkCount = chunkCount;
    }
    if (item.note) {
      payload.note = item.note.slice(0, 300);
    }
    await setDoc(doc(db, 'projects', projectId, 'attachments', attId), payload);
  }
}

interface ProjectAttachmentsPanelProps {
  projectId?: string;
  brandId: string;
  clientUids?: string[];
  visibleCategories: AttachmentCategory[];
  uploadableCategories: AttachmentCategory[];
  allowDelete?: boolean;
  compact?: boolean;
  draftItems?: PendingAttachmentDraft[];
  onAddDraft?: (item: PendingAttachmentDraft) => void;
  onRemoveDraft?: (tempId: string) => void;
}

export function ProjectAttachmentsPanel({
  projectId,
  brandId,
  clientUids = [],
  visibleCategories,
  uploadableCategories,
  allowDelete = false,
  compact = false,
  draftItems = [],
  onAddDraft,
  onRemoveDraft,
}: ProjectAttachmentsPanelProps) {
  const { user, profile, isAdmin, isExternalClient } = useAuth();
  const { lang, L } = usePreferences();
  const [attachments, setAttachments] = useState<ProjectAttachment[]>([]);
  const [loading, setLoading] = useState(Boolean(projectId));
  const [uploadingCategory, setUploadingCategory] = useState<AttachmentCategory | null>(null);
  const [uploadProgress, setUploadProgress] = useState<UploadProgressInfo | null>(null);
  const [busyDownloadId, setBusyDownloadId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedRules, setCopiedRules] = useState(false);
  const [noteByCat, setNoteByCat] = useState<Record<string, string>>({});
  const [linkInputOpen, setLinkInputOpen] = useState<AttachmentCategory | null>(null);
  const [linkTitle, setLinkTitle] = useState('');
  const [linkUrl, setLinkUrl] = useState('');
  const [previewItem, setPreviewItem] = useState<{
    fileName: string;
    fileUrl: string;
    mimeType: string;
    note?: string;
    revokeOnClose?: boolean;
  } | null>(null);

  useEffect(() => {
    if (!projectId || !user) {
      setAttachments([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const colRef = collection(db, 'projects', projectId, 'attachments');
    const q = isExternalClient
      ? query(
          colRef,
          where('workspaceId', '==', WORKSPACE_ID),
          where('clientUids', 'array-contains', user.uid),
          where('category', 'in', ['client_requests', 'client_designs']),
        )
      : query(colRef, where('workspaceId', '==', WORKSPACE_ID));

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => ({ id: d.id, ...d.data() } as ProjectAttachment))
          .sort((a, b) => {
            const ta = a.createdAt && typeof a.createdAt.toMillis === 'function' ? a.createdAt.toMillis() : 0;
            const tb = b.createdAt && typeof b.createdAt.toMillis === 'function' ? b.createdAt.toMillis() : 0;
            return tb - ta;
          });
        setAttachments(list);
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        handleFirestoreError(err, OperationType.LIST, `projects/${projectId}/attachments`);
      },
    );

    return () => unsub();
  }, [projectId, user, isExternalClient]);

  const closePreview = () => {
    if (previewItem?.revokeOnClose && previewItem.fileUrl.startsWith('blob:')) {
      URL.revokeObjectURL(previewItem.fileUrl);
    }
    setPreviewItem(null);
  };

  const handleFileSelect = async (category: AttachmentCategory, fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !user) return;
    setErrorMsg(null);
    setUploadingCategory(category);
    setUploadProgress(null);

    try {
      const files = Array.from(fileList);
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i];
        const prepared = await prepareAttachmentFromFile(file, category, noteByCat[category], lang);
        if (projectId) {
          await uploadPendingAttachments({
            projectId,
            brandId,
            clientUids,
            items: [prepared],
            userId: user.uid,
            uploaderName: profile?.displayName || user.email || L('Kullanıcı', 'User'),
            uploaderType: isExternalClient ? 'external_client' : 'internal',
            lang,
            onProgress: (info) =>
              setUploadProgress({
                ...info,
                index: i + 1,
                total: files.length,
              }),
          });
        } else if (onAddDraft) {
          onAddDraft(prepared);
        }
      }
      setNoteByCat((prev) => ({ ...prev, [category]: '' }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : L('Dosya yüklenemedi.', 'File could not be uploaded.'));
    } finally {
      setUploadingCategory(null);
      setUploadProgress(null);
    }
  };

  const handleAddExternalLink = async (category: AttachmentCategory) => {
    if (!user || !linkUrl.trim()) return;
    const cleanUrl = linkUrl.trim();
    if (!/^https?:\/\//i.test(cleanUrl)) {
      setErrorMsg(
        L(
          'Lütfen geçerli bir https:// veya http:// bağlantısı girin.',
          'Please enter a valid https:// or http:// URL.',
        ),
      );
      return;
    }

    setErrorMsg(null);
    setUploadingCategory(category);
    try {
      const cleanName = (
        linkTitle.trim() ||
        cleanUrl.split('/').pop() ||
        L('Harici Dosya Bağlantısı', 'External File Link')
      ).slice(0, 180);
      const draft: PendingAttachmentDraft = {
        tempId: `tmp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        category,
        fileName: cleanName,
        mimeType: 'text/uri-list',
        fileSize: 0,
        fileUrl: cleanUrl.slice(0, 750000),
        storageKind: 'external_link',
        note: noteByCat[category]?.trim().slice(0, 300) || undefined,
      };
      if (projectId) {
        await uploadPendingAttachments({
          projectId,
          brandId,
          clientUids,
          items: [draft],
          userId: user.uid,
          uploaderName: profile?.displayName || user.email || L('Kullanıcı', 'User'),
          uploaderType: isExternalClient ? 'external_client' : 'internal',
          lang,
        });
      } else if (onAddDraft) {
        onAddDraft(draft);
      }
      setLinkInputOpen(null);
      setLinkTitle('');
      setLinkUrl('');
      setNoteByCat((prev) => ({ ...prev, [category]: '' }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : L('Bağlantı eklenemedi.', 'Link could not be added.'));
    } finally {
      setUploadingCategory(null);
    }
  };

  const handleChunkedAction = async (att: ProjectAttachment, mode: 'download' | 'preview') => {
    if (!projectId || !user) return;
    setBusyDownloadId(att.id);
    setErrorMsg(null);
    try {
      const blob = await fetchChunkedAttachmentBlob({
        projectId,
        attachmentId: att.id,
        mimeType: att.mimeType,
        userId: user.uid,
        isExternalClient,
      });
      const blobUrl = URL.createObjectURL(blob);
      if (mode === 'preview' && isImageMimeOrUrl(att.mimeType, att.fileName)) {
        setPreviewItem({
          fileName: att.fileName,
          fileUrl: blobUrl,
          mimeType: att.mimeType,
          note: att.note,
          revokeOnClose: true,
        });
      } else {
        const a = document.createElement('a');
        a.href = blobUrl;
        a.download = att.fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : L('Dosya indirilemedi.', 'File could not be downloaded.'));
    } finally {
      setBusyDownloadId(null);
    }
  };

  const handleDeleteAttachment = async (att: ProjectAttachment) => {
    if (!projectId || !user) return;
    try {
      if (att.storageKind === 'firestore_chunked') {
        const chunkCol = collection(db, 'projects', projectId, 'attachments', att.id, 'chunks');
        const q = isExternalClient
          ? query(
              chunkCol,
              where('workspaceId', '==', WORKSPACE_ID),
              where('clientUids', 'array-contains', user.uid),
              where('category', 'in', ['client_requests', 'client_designs']),
            )
          : query(chunkCol, where('workspaceId', '==', WORKSPACE_ID));
        const chunkSnap = await getDocs(q);
        for (const cDoc of chunkSnap.docs) {
          await deleteDoc(cDoc.ref);
        }
      } else if (att.storageKind === 'firebase_storage' && att.storagePath) {
        try {
          await deleteObject(storageRef(storage, att.storagePath));
        } catch {
          // Best-effort cleanup in Storage
        }
      }
      await deleteDoc(doc(db, 'projects', projectId, 'attachments', att.id));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `projects/${projectId}/attachments/${att.id}`);
    }
  };

  const isStorageSetupError = errorMsg?.startsWith(STORAGE_SETUP_ERROR_PREFIX);
  const displayErrorMsg = isStorageSetupError
    ? errorMsg?.slice(STORAGE_SETUP_ERROR_PREFIX.length)
    : errorMsg;

  return (
    <div className="space-y-4">
      {displayErrorMsg && (
        <div className="p-3.5 bg-red-50 dark:bg-red-950/50 border border-red-200 dark:border-red-800 rounded-lg text-xs text-red-700 dark:text-red-300 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <span>{displayErrorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="text-red-600 dark:text-red-400 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          {isStorageSetupError && isAdmin && (
            <div className="pt-2 border-t border-red-200/70 dark:border-red-800/70 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-medium text-red-900 dark:text-red-200">
                <span>
                  {L(
                    'Önerilen Firebase Storage Kuralı (100 MB sınırı için):',
                    'Recommended Firebase Storage Rule (for 100 MB limit):',
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(RECOMMENDED_STORAGE_RULES);
                    setCopiedRules(true);
                    setTimeout(() => setCopiedRules(false), 2500);
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800 rounded text-red-800 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/70 cursor-pointer"
                >
                  {copiedRules ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedRules ? L('Kopyalandı', 'Copied') : L('Kuralı Kopyala', 'Copy Rule')}</span>
                </button>
              </div>
              <pre className="p-2 bg-white/90 dark:bg-slate-950 border border-red-200 dark:border-red-800/80 rounded text-[10px] font-mono text-slate-800 dark:text-slate-200 overflow-x-auto">
                {RECOMMENDED_STORAGE_RULES}
              </pre>
            </div>
          )}
        </div>
      )}

      {visibleCategories.map((cat) => {
        const meta = getLocalizedAttachmentMeta(cat, lang);
        const canUploadHere = uploadableCategories.includes(cat);
        const catLiveItems = attachments.filter((a) => a.category === cat);
        const catDraftItems = draftItems.filter((d) => d.category === cat);
        const totalCount = catLiveItems.length + catDraftItems.length;

        return (
          <div
            key={cat}
            className={`border border-slate-200 dark:border-slate-800 rounded-xl bg-slate-50/60 dark:bg-slate-900/60 ${compact ? 'p-3.5' : 'p-4'} space-y-3`}
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="space-y-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">{meta.label}</span>
                  <span className={`px-2 py-0.5 text-[10px] font-medium border rounded ${ATTACHMENT_BADGE_CLASS[cat]}`}>
                    {totalCount} {L('dosya', 'file(s)')}
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {meta.description} ({L('Doğrudan yükleme: maks. 100 MB', 'Direct upload: max. 100 MB')})
                </p>
              </div>

              {canUploadHere && (
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-lg hover:bg-slate-800 dark:hover:bg-white cursor-pointer whitespace-nowrap">
                    {uploadingCategory === cat ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {uploadingCategory === cat
                        ? L('Yükleniyor...', 'Uploading...')
                        : L('Resim / Dosya Yükle (100 MB)', 'Upload Image / File (100 MB)')}
                    </span>
                    <input
                      type="file"
                      multiple
                      accept={
                        cat === 'production_files'
                          ? 'image/*,.pdf,.dxf,.dwg,.step,.stp,.ai,.cdr,.svg,.zip,.rar'
                          : 'image/*,.pdf'
                      }
                      disabled={uploadingCategory === cat}
                      onChange={(e) => {
                        void handleFileSelect(cat, e.target.files);
                        e.currentTarget.value = '';
                      }}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => setLinkInputOpen(linkInputOpen === cat ? null : cat)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer whitespace-nowrap"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>{L('Bulut Linki', 'Cloud Link')}</span>
                  </button>
                </div>
              )}
            </div>

            {uploadingCategory === cat && uploadProgress && (
              <div className="p-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-700 dark:text-slate-200">
                  <span className="truncate font-medium">
                    ({uploadProgress.index}/{uploadProgress.total}) {uploadProgress.fileName}
                    {uploadProgress.stageLabel ? ` · ${uploadProgress.stageLabel}` : ''}
                  </span>
                  <span className="font-mono font-semibold shrink-0 tabular-nums">
                    %{uploadProgress.progress}
                  </span>
                </div>
                <div className="h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-slate-900 dark:bg-slate-100 transition-all duration-150"
                    style={{ width: `${Math.max(4, uploadProgress.progress)}%` }}
                  />
                </div>
              </div>
            )}

            {canUploadHere && (
              <div className="space-y-2">
                <input
                  type="text"
                  maxLength={300}
                  value={noteByCat[cat] || ''}
                  onChange={(e) => setNoteByCat((prev) => ({ ...prev, [cat]: e.target.value }))}
                  placeholder={L(
                    'Yüklenecek görsel/dosya için opsiyonel kısa not...',
                    'Optional short note for the uploaded file/image...',
                  )}
                  className="w-full px-3 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-500 rounded-lg"
                />

                {linkInputOpen === cat && (
                  <div className="p-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={linkTitle}
                        onChange={(e) => setLinkTitle(e.target.value)}
                        placeholder={L(
                          'Dosya adı (Örn: Kesim_Planı_Rev2.dxf)',
                          'File name (e.g. Cut_Plan_Rev2.dxf)',
                        )}
                        className="px-3 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                      />
                      <input
                        type="url"
                        value={linkUrl}
                        onChange={(e) => setLinkUrl(e.target.value)}
                        placeholder="https://drive.google.com/..."
                        className="px-3 py-1.5 text-xs bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-lg"
                      />
                    </div>
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setLinkInputOpen(null)}
                        className="px-2.5 py-1 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
                      >
                        {L('Kapat', 'Close')}
                      </button>
                      <button
                        type="button"
                        disabled={!linkUrl.trim() || uploadingCategory === cat}
                        onClick={() => void handleAddExternalLink(cat)}
                        className="px-3 py-1 text-xs font-medium bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-950 rounded-md disabled:opacity-50 cursor-pointer"
                      >
                        {L('Bağlantıyı Ekle', 'Add Link')}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {loading ? (
              <div className="text-xs text-slate-400 dark:text-slate-500 py-2">
                {L('Dosyalar yükleniyor...', 'Loading files...')}
              </div>
            ) : totalCount === 0 ? (
              <div className="text-xs text-slate-400 dark:text-slate-500 py-2 flex items-center gap-1.5">
                <Paperclip className="w-3.5 h-3.5" />
                <span>
                  {L(
                    'Bu alanda henüz yüklenmiş görsel veya dosya bulunmuyor.',
                    'No images or files have been uploaded in this section yet.',
                  )}
                </span>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {catDraftItems.map((d) => {
                  const isImg = Boolean(d.fileUrl) && isImageMimeOrUrl(d.mimeType, d.fileUrl);
                  return (
                    <div
                      key={d.tempId}
                      className="flex items-center gap-3 p-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                    >
                      {isImg ? (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewItem({
                              fileName: d.fileName,
                              fileUrl: d.fileUrl,
                              mimeType: d.mimeType,
                              note: d.note,
                            })
                          }
                          className="w-14 h-14 rounded-md overflow-hidden border border-slate-200 dark:border-slate-700 shrink-0 cursor-pointer bg-slate-100 dark:bg-slate-800"
                        >
                          <img
                            src={d.fileUrl}
                            alt={d.fileName}
                            className="w-full h-full object-cover"
                          />
                        </button>
                      ) : (
                        <div className="w-12 h-12 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0 text-slate-600 dark:text-slate-300">
                          {d.mimeType.includes('pdf') ? (
                            <FileText className="w-5 h-5" />
                          ) : (
                            <FileCode2 className="w-5 h-5" />
                          )}
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium text-slate-900 dark:text-slate-100 truncate">
                          {d.fileName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatFileSize(d.fileSize, lang)} ·{' '}
                          {d.storageKind === 'firebase_storage'
                            ? L('Proje kaydında buluta yüklenecek', 'Will upload to cloud on project save')
                            : L('Kaydedilmeye hazır', 'Ready to save')}
                        </div>
                        {d.note && (
                          <div className="text-[11px] text-slate-600 dark:text-slate-300 truncate mt-0.5">
                            {d.note}
                          </div>
                        )}
                      </div>
                      {onRemoveDraft && (
                        <button
                          type="button"
                          onClick={() => onRemoveDraft(d.tempId)}
                          className="p-1.5 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer shrink-0"
                          title={L('Kaldır', 'Remove')}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}

                {catLiveItems.map((att) => {
                  const isChunked = att.storageKind === 'firestore_chunked';
                  const isImg = isImageMimeOrUrl(att.mimeType, att.fileUrl);
                  const canShowInlineThumb = isImg && !isChunked;
                  const canDeleteThis =
                    allowDelete &&
                    (isAdmin ||
                      !isExternalClient ||
                      (att.createdBy === user?.uid && att.category === 'client_requests'));

                  return (
                    <div
                      key={att.id}
                      className="flex items-center gap-3 p-2.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg"
                    >
                      {canShowInlineThumb ? (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewItem({
                              fileName: att.fileName,
                              fileUrl: att.fileUrl,
                              mimeType: att.mimeType,
                              note: att.note,
                            })
                          }
                          className="w-14 h-14 rounded-md overflow-hidden border border-slate-200 dark:border-slate-700 shrink-0 cursor-pointer bg-slate-100 dark:bg-slate-800 group relative"
                          title={L('Görseli Büyüt', 'Enlarge Image')}
                        >
                          <img
                            src={att.fileUrl}
                            alt={att.fileName}
                            className="w-full h-full object-cover"
                          />
                        </button>
                      ) : (
                        <div className="w-12 h-12 rounded-md bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0 text-slate-600 dark:text-slate-300">
                          {isImg ? (
                            <ImageIcon className="w-5 h-5" />
                          ) : att.mimeType.includes('pdf') ? (
                            <FileText className="w-5 h-5" />
                          ) : att.storageKind === 'external_link' ? (
                            <ExternalLink className="w-5 h-5" />
                          ) : (
                            <FileCode2 className="w-5 h-5" />
                          )}
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <div
                          className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate"
                          title={att.fileName}
                        >
                          {att.fileName}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {att.uploadedByName} · {formatFileSize(att.fileSize, lang)}
                        </div>
                        {att.note && (
                          <div
                            className="text-[11px] text-slate-600 dark:text-slate-300 truncate mt-0.5"
                            title={att.note}
                          >
                            {att.note}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {isImg && (
                          <button
                            type="button"
                            disabled={busyDownloadId === att.id}
                            onClick={() => {
                              if (isChunked) {
                                void handleChunkedAction(att, 'preview');
                              } else {
                                setPreviewItem({
                                  fileName: att.fileName,
                                  fileUrl: att.fileUrl,
                                  mimeType: att.mimeType,
                                  note: att.note,
                                });
                              }
                            }}
                            className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded cursor-pointer disabled:opacity-50"
                            title={L('Görseli İncele', 'Preview Image')}
                          >
                            {busyDownloadId === att.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Eye className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                        {isChunked ? (
                          <button
                            type="button"
                            disabled={busyDownloadId === att.id}
                            onClick={() => void handleChunkedAction(att, 'download')}
                            className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded cursor-pointer disabled:opacity-50"
                            title={L('Dosyayı İndir', 'Download File')}
                          >
                            {busyDownloadId === att.id ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Download className="w-3.5 h-3.5" />
                            )}
                          </button>
                        ) : att.storageKind === 'external_link' || att.storageKind === 'firebase_storage' ? (
                          <a
                            href={att.fileUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            download={att.storageKind === 'firebase_storage' ? att.fileName : undefined}
                            className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded cursor-pointer"
                            title={
                              att.storageKind === 'firebase_storage'
                                ? L('Dosyayı Aç / İndir', 'Open / Download File')
                                : L('Bağlantıyı Aç', 'Open Link')
                            }
                          >
                            {att.storageKind === 'firebase_storage' ? (
                              <Download className="w-3.5 h-3.5" />
                            ) : (
                              <ExternalLink className="w-3.5 h-3.5" />
                            )}
                          </a>
                        ) : (
                          <a
                            href={att.fileUrl}
                            download={att.fileName}
                            className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded cursor-pointer"
                            title={L('İndir', 'Download')}
                          >
                            <Download className="w-3.5 h-3.5" />
                          </a>
                        )}
                        {canDeleteThis && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteAttachment(att)}
                            className="p-1.5 text-slate-400 dark:text-slate-500 hover:text-red-600 dark:hover:text-red-400 rounded cursor-pointer"
                            title={L('Dosyayı Sil', 'Delete File')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}

      {/* IMAGE LIGHTBOX PREVIEW */}
      {previewItem && (
        <div
          className="fixed inset-0 z-[70] bg-slate-950/80 flex items-center justify-center p-4"
          onClick={closePreview}
        >
          <div
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-3xl w-full max-h-[90vh] flex flex-col overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2 min-w-0">
                <ImageIcon className="w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0" />
                <span className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {previewItem.fileName}
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={previewItem.fileUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  download={previewItem.fileName}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 rounded-md"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{L('İndir', 'Download')}</span>
                </a>
                <button
                  type="button"
                  onClick={closePreview}
                  className="p-1 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 bg-slate-100 dark:bg-slate-950 flex-1 overflow-auto flex items-center justify-center">
              <img
                src={previewItem.fileUrl}
                alt={previewItem.fileName}
                className="max-w-full max-h-[72vh] object-contain rounded-lg"
              />
            </div>
            {previewItem.note && (
              <div className="px-4 py-2.5 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300">
                <span className="font-semibold">{L('Not', 'Note')}: </span>
                {previewItem.note}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
