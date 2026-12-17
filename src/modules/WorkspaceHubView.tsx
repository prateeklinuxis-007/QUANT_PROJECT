import {
  Bookmark,
  Check,
  CheckSquare,
  Database,
  ExternalLink,
  FilePlus,
  FileText,
  Mail,
  Plus,
  RefreshCw,
  Search,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import React, { useCallback, useEffect, useState } from 'react';
import { apiGet } from '../api';
import { TerminalPanel } from '../components/TerminalPanel';
import { authFetch } from '../lib/firebase';
import {
  appendToGoogleDoc,
  createGoogleDoc,
  createTask,
  deleteTask,
  getGoogleDocContent,
  listGmailMessages,
  listGoogleDocs,
  listTaskLists,
  listTasks,
  sendGmailMessage,
  trashGmailMessage,
  trashGoogleDoc,
  updateTask,
  WorkspaceAuthError,
  type DriveDocFile,
  type GmailMessageSummary,
  type GoogleTaskItem,
  type GoogleTaskList,
} from '../lib/workspaceApi';

interface WorkspaceHubViewProps {
  symbol: string;
  accessToken: string | null;
  userEmail: string | null;
  onAuthExpired: () => void;
  onConnectGoogle?: () => void;
}

interface PendingConfirm {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => Promise<void>;
}

interface CloudNote {
  id: number;
  symbol: string;
  title: string;
  content: string;
  docId: string | null;
  updatedAt: string;
}

interface CloudBookmark {
  id: number;
  itemType: 'doc' | 'task' | 'email';
  externalId: string;
  title: string;
  symbol: string | null;
  createdAt: string;
}

function isSafeHttpsUrl(url?: string): url is string {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === 'https:';
  } catch {
    return false;
  }
}

export const WorkspaceHubView: React.FC<WorkspaceHubViewProps> = ({
  symbol,
  accessToken,
  userEmail,
  onAuthExpired,
  onConnectGoogle,
}) => {
  const [activeTab, setActiveTab] = useState<'docs' | 'tasks' | 'gmail' | 'cloud'>(() =>
    accessToken ? 'docs' : 'cloud'
  );
  const [stockSnap, setStockSnap] = useState<any>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSuccess, setBannerSuccess] = useState<string | null>(null);
  const [pendingConfirm, setPendingConfirm] = useState<PendingConfirm | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  // Google Docs state
  const [docsQuery, setDocsQuery] = useState('');
  const [docsList, setDocsList] = useState<DriveDocFile[]>([]);
  const [docsLoading, setDocsLoading] = useState(false);
  const [selectedDoc, setSelectedDoc] = useState<{
    documentId: string;
    title: string;
    plainText: string;
    endIndex: number;
    webViewLink?: string;
  } | null>(null);
  const [docLoading, setDocLoading] = useState(false);
  const [newDocTitle, setNewDocTitle] = useState('');
  const [newDocBody, setNewDocBody] = useState('');
  const [appendText, setAppendText] = useState('');

  // Google Tasks state
  const [taskLists, setTaskLists] = useState<GoogleTaskList[]>([]);
  const [selectedTaskListId, setSelectedTaskListId] = useState<string>('');
  const [tasks, setTasks] = useState<GoogleTaskItem[]>([]);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskNotes, setNewTaskNotes] = useState('');
  const [newTaskDue, setNewTaskDue] = useState('');

  // Gmail state
  const [gmailQuery, setGmailQuery] = useState('');
  const [messages, setMessages] = useState<GmailMessageSummary[]>([]);
  const [gmailLoading, setGmailLoading] = useState(false);
  const [selectedMsg, setSelectedMsg] = useState<GmailMessageSummary | null>(null);
  const [composeTo, setComposeTo] = useState('');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');

  // Cloud SQL Notes & Bookmarks state
  const [cloudNotes, setCloudNotes] = useState<CloudNote[]>([]);
  const [cloudBookmarks, setCloudBookmarks] = useState<CloudBookmark[]>([]);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const [editingNoteId, setEditingNoteId] = useState<number | null>(null);

  const handleError = useCallback(
    (err: unknown) => {
      if (err instanceof WorkspaceAuthError) {
        onAuthExpired();
        setBannerError(err.message);
        return;
      }
      setBannerError(err instanceof Error ? err.message : 'Operation failed.');
    },
    [onAuthExpired]
  );

  const buildBriefText = useCallback(
    (snap: any) => {
      if (!snap?.meta) return `NSE Equity Research Brief — ${symbol}`;
      const latestObs = snap.observations?.[snap.observations.length - 1];
      const latestInd = snap.indicators?.[snap.indicators.length - 1];
      return [
        `NSE QUANTITATIVE LIQUIDITY BRIEF: ${snap.meta.symbol} (${snap.meta.companyName})`,
        `Sector: ${snap.meta.sector} | Date: ${latestObs?.date ?? 'N/A'}`,
        `Close: INR ${latestObs?.close?.toFixed(2) ?? 'N/A'} | Volume: ${latestObs?.volume?.toLocaleString() ?? 'N/A'}`,
        `Liquidity Score: ${latestInd?.liquidityScore?.toFixed(1) ?? 'N/A'} / 100 (${latestInd?.liquidityCategory ?? 'N/A'})`,
        `Realised Vol (20d): ${latestInd?.realisedVol20 != null ? (latestInd.realisedVol20 * 100).toFixed(2) + '%' : 'N/A'} | GARCH(1,1) Cond Vol: ${snap.garchSummary?.latestCondVol != null ? (snap.garchSummary.latestCondVol * 100).toFixed(2) + '%' : 'N/A'}`,
        `HMM Regime: ${snap.currentRegime?.label ?? 'N/A'}`,
        `Short-Term (1-5d) Stress Prob: ${snap.latestShortPred ? (snap.latestShortPred.prob * 100).toFixed(1) + '%' : 'N/A'}`,
        `Medium-Term (6-20d) Stress Prob: ${snap.latestMediumPred ? (snap.latestMediumPred.prob * 100).toFixed(1) + '%' : 'N/A'}`,
      ].join('\n');
    },
    [symbol]
  );

  // Load live NSE context for active symbol to help pre-fill real briefs
  useEffect(() => {
    apiGet(`/api/stock/${encodeURIComponent(symbol)}`)
      .then((res) => setStockSnap(res))
      .catch(() => setStockSnap(null));
  }, [symbol]);

  // Load Cloud SQL notes & bookmarks
  const loadCloudWorkspace = useCallback(async () => {
    setCloudLoading(true);
    try {
      const res = await authFetch('/api/cloud/workspace');
      if (res.status === 401) {
        onAuthExpired();
        return;
      }
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Failed to load saved research notes');
      setCloudNotes(data.notes ?? []);
      setCloudBookmarks(data.bookmarks ?? []);
    } catch (err) {
      handleError(err);
    } finally {
      setCloudLoading(false);
    }
  }, [handleError, onAuthExpired]);

  // Load Google Docs
  const loadDocs = useCallback(
    async (q = docsQuery) => {
      if (!accessToken) return;
      setDocsLoading(true);
      try {
        const files = await listGoogleDocs(accessToken, q);
        setDocsList(files);
      } catch (err) {
        handleError(err);
      } finally {
        setDocsLoading(false);
      }
    },
    [accessToken, docsQuery, handleError]
  );

  // Load Task Lists & Tasks
  const loadTaskListsAndItems = useCallback(async () => {
    if (!accessToken) return;
    setTasksLoading(true);
    try {
      const lists = await listTaskLists(accessToken);
      setTaskLists(lists);
      const targetId = selectedTaskListId && lists.some((l) => l.id === selectedTaskListId)
        ? selectedTaskListId
        : lists[0]?.id ?? '';
      setSelectedTaskListId(targetId);
      if (targetId) {
        const items = await listTasks(accessToken, targetId);
        setTasks(items);
      } else {
        setTasks([]);
      }
    } catch (err) {
      handleError(err);
    } finally {
      setTasksLoading(false);
    }
  }, [accessToken, handleError, selectedTaskListId]);

  const loadTasksForList = useCallback(
    async (listId: string) => {
      if (!accessToken || !listId) return;
      setTasksLoading(true);
      try {
        const items = await listTasks(accessToken, listId);
        setTasks(items);
      } catch (err) {
        handleError(err);
      } finally {
        setTasksLoading(false);
      }
    },
    [accessToken, handleError]
  );

  // Load Gmail
  const loadGmail = useCallback(
    async (q = gmailQuery) => {
      if (!accessToken) return;
      setGmailLoading(true);
      try {
        const msgs = await listGmailMessages(accessToken, q, 12);
        setMessages(msgs);
        if (msgs.length > 0 && !selectedMsg) {
          setSelectedMsg(msgs[0]);
        }
      } catch (err) {
        handleError(err);
      } finally {
        setGmailLoading(false);
      }
    },
    [accessToken, gmailQuery, handleError, selectedMsg]
  );

  useEffect(() => {
    loadCloudWorkspace();
  }, [loadCloudWorkspace]);

  useEffect(() => {
    if (!accessToken) return;
    if (activeTab === 'docs') loadDocs('');
    else if (activeTab === 'tasks') loadTaskListsAndItems();
    else if (activeTab === 'gmail') loadGmail('');
  }, [activeTab, accessToken]);

  const executeConfirmed = async () => {
    if (!pendingConfirm) return;
    setConfirmBusy(true);
    setBannerError(null);
    try {
      await pendingConfirm.onConfirm();
      setPendingConfirm(null);
    } catch (err) {
      handleError(err);
    } finally {
      setConfirmBusy(false);
    }
  };

  // Actions
  const openDoc = async (file: DriveDocFile) => {
    if (!accessToken) return;
    setDocLoading(true);
    setBannerError(null);
    try {
      const content = await getGoogleDocContent(accessToken, file.id);
      setSelectedDoc({ ...content, webViewLink: file.webViewLink });
    } catch (err) {
      handleError(err);
    } finally {
      setDocLoading(false);
    }
  };

  const handleCreateDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken || !newDocTitle.trim()) return;
    setBannerError(null);
    try {
      const created = await createGoogleDoc(accessToken, newDocTitle.trim(), newDocBody);
      setBannerSuccess(`Created Google Doc "${created.title}".`);
      setNewDocTitle('');
      setNewDocBody('');
      await loadDocs('');
      const full = await getGoogleDocContent(accessToken, created.documentId);
      setSelectedDoc(full);
    } catch (err) {
      handleError(err);
    }
  };

  const requestAppendDoc = () => {
    if (!accessToken || !selectedDoc || !appendText.trim()) return;
    const targetDoc = selectedDoc;
    const textToWrite = appendText.trim();
    setPendingConfirm({
      title: `Update Google Doc "${targetDoc.title}"?`,
      description: `This will append ${textToWrite.length} characters to the end of "${targetDoc.title}".`,
      confirmLabel: 'Confirm Append',
      onConfirm: async () => {
        await appendToGoogleDoc(accessToken, targetDoc.documentId, textToWrite, targetDoc.endIndex);
        setAppendText('');
        const refreshed = await getGoogleDocContent(accessToken, targetDoc.documentId);
        setSelectedDoc({ ...refreshed, webViewLink: targetDoc.webViewLink });
        setBannerSuccess(`Updated Google Doc "${targetDoc.title}".`);
      },
    });
  };

  const requestTrashDoc = (file: DriveDocFile) => {
    if (!accessToken) return;
    setPendingConfirm({
      title: `Move "${file.name}" to Trash?`,
      description: `This will move Google Doc "${file.name}" into Google Drive Trash.`,
      confirmLabel: 'Move to Trash',
      destructive: true,
      onConfirm: async () => {
        await trashGoogleDoc(accessToken, file.id);
        if (selectedDoc?.documentId === file.id) setSelectedDoc(null);
        await loadDocs();
        setBannerSuccess(`Moved "${file.name}" to Trash.`);
      },
    });
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken || !selectedTaskListId || !newTaskTitle.trim()) return;
    setBannerError(null);
    try {
      await createTask(accessToken, selectedTaskListId, {
        title: newTaskTitle.trim(),
        notes: newTaskNotes,
        dueDate: newTaskDue,
      });
      setNewTaskTitle('');
      setNewTaskNotes('');
      setNewTaskDue('');
      setBannerSuccess('Created Google Task.');
      await loadTasksForList(selectedTaskListId);
    } catch (err) {
      handleError(err);
    }
  };

  const requestToggleTask = (task: GoogleTaskItem) => {
    if (!accessToken || !selectedTaskListId) return;
    const nextStatus = task.status === 'completed' ? 'needsAction' : 'completed';
    setPendingConfirm({
      title: `Update Task "${task.title}"?`,
      description: `Mark "${task.title}" as ${nextStatus === 'completed' ? 'Completed' : 'Needs Action'} in Google Tasks?`,
      confirmLabel: 'Confirm Update',
      onConfirm: async () => {
        await updateTask(accessToken, selectedTaskListId, task.id, { status: nextStatus });
        await loadTasksForList(selectedTaskListId);
        setBannerSuccess(`Updated task "${task.title}".`);
      },
    });
  };

  const requestDeleteTask = (task: GoogleTaskItem) => {
    if (!accessToken || !selectedTaskListId) return;
    setPendingConfirm({
      title: `Delete Task "${task.title}"?`,
      description: `Permanently delete "${task.title}" from your Google Tasks list? This action cannot be undone.`,
      confirmLabel: 'Delete Task',
      destructive: true,
      onConfirm: async () => {
        await deleteTask(accessToken, selectedTaskListId, task.id);
        await loadTasksForList(selectedTaskListId);
        setBannerSuccess(`Deleted task "${task.title}".`);
      },
    });
  };

  const requestSendEmail = (e: React.FormEvent) => {
    e.preventDefault();
    if (!accessToken || !composeTo.trim()) return;
    setPendingConfirm({
      title: `Send Email via Gmail to ${composeTo.trim()}?`,
      description: `Subject: "${composeSubject.trim() || 'NSE Quantitative Research Brief'}". Preview: "${composeBody.slice(0, 140)}${composeBody.length > 140 ? '...' : ''}"`,
      confirmLabel: 'Send Email',
      onConfirm: async () => {
        await sendGmailMessage(accessToken, {
          to: composeTo,
          subject: composeSubject,
          body: composeBody,
        });
        setComposeTo('');
        setComposeSubject('');
        setComposeBody('');
        setBannerSuccess('Email sent via Gmail.');
        await loadGmail();
      },
    });
  };

  const requestTrashEmail = (msg: GmailMessageSummary) => {
    if (!accessToken) return;
    setPendingConfirm({
      title: `Move Email "${msg.subject}" to Trash?`,
      description: `Move message from ${msg.from} into Gmail Trash?`,
      confirmLabel: 'Move to Trash',
      destructive: true,
      onConfirm: async () => {
        await trashGmailMessage(accessToken, msg.id);
        if (selectedMsg?.id === msg.id) setSelectedMsg(null);
        await loadGmail();
        setBannerSuccess(`Moved "${msg.subject}" to Gmail Trash.`);
      },
    });
  };

  const handleBookmarkWorkspaceItem = async (
    itemType: 'doc' | 'task' | 'email',
    externalId: string,
    title: string
  ) => {
    setBannerError(null);
    try {
      const res = await authFetch('/api/cloud/bookmarks', {
        method: 'POST',
        body: JSON.stringify({ itemType, externalId, title, symbol }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Failed to bookmark item');
      setBannerSuccess(`Linked ${itemType} "${title}" to ${symbol} in Cloud SQL.`);
      await loadCloudWorkspace();
    } catch (err) {
      handleError(err);
    }
  };

  const handleSaveCloudNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!noteTitle.trim() || !noteContent.trim()) return;
    setBannerError(null);
    try {
      if (editingNoteId) {
        const noteId = editingNoteId;
        setPendingConfirm({
          title: `Update Research Note "${noteTitle.trim()}"?`,
          description: `Overwrite your saved Cloud SQL research note for ${symbol}?`,
          confirmLabel: 'Confirm Update',
          onConfirm: async () => {
            const res = await authFetch(`/api/cloud/notes/${noteId}`, {
              method: 'PUT',
              body: JSON.stringify({ symbol, title: noteTitle.trim(), content: noteContent }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error ?? 'Update failed');
            setEditingNoteId(null);
            setNoteTitle('');
            setNoteContent('');
            setBannerSuccess('Updated research note in Cloud SQL.');
            await loadCloudWorkspace();
          },
        });
        return;
      }
      const res = await authFetch('/api/cloud/notes', {
        method: 'POST',
        body: JSON.stringify({ symbol, title: noteTitle.trim(), content: noteContent }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Save failed');
      setNoteTitle('');
      setNoteContent('');
      setBannerSuccess('Saved research note to Cloud SQL.');
      await loadCloudWorkspace();
    } catch (err) {
      handleError(err);
    }
  };

  const requestDeleteCloudNote = (note: CloudNote) => {
    setPendingConfirm({
      title: `Delete Research Note "${note.title}"?`,
      description: `Permanently delete this ${note.symbol} research note from Cloud SQL?`,
      confirmLabel: 'Delete Note',
      destructive: true,
      onConfirm: async () => {
        const res = await authFetch(`/api/cloud/notes/${note.id}`, { method: 'DELETE' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? 'Delete failed');
        setBannerSuccess(`Deleted note "${note.title}".`);
        await loadCloudWorkspace();
      },
    });
  };

  const requestDeleteBookmark = (bm: CloudBookmark) => {
    setPendingConfirm({
      title: `Remove Link "${bm.title}"?`,
      description: `Remove this linked ${bm.itemType} bookmark from Cloud SQL? (Does not delete the original Google Workspace item.)`,
      confirmLabel: 'Remove Link',
      destructive: true,
      onConfirm: async () => {
        const res = await authFetch(`/api/cloud/bookmarks/${bm.id}`, { method: 'DELETE' });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? 'Delete failed');
        setBannerSuccess('Bookmark removed.');
        await loadCloudWorkspace();
      },
    });
  };

  return (
    <div className="p-1.5 space-y-1.5 bg-[#04070c]">
      {/* Top Sub-Tab Bar */}
      <div className="bg-[#080c12] border border-[#162231] px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
        <div className="flex items-center gap-1">
          {[
            { id: 'docs', label: 'Google Docs & Drive', icon: FileText },
            { id: 'tasks', label: 'Google Tasks', icon: CheckSquare },
            { id: 'gmail', label: 'Gmail', icon: Mail },
            { id: 'cloud', label: 'Cloud SQL Notes & Links', icon: Database },
          ].map((t) => {
            const Icon = t.icon;
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id as any)}
                className={`flex items-center gap-1.5 px-2.5 py-1 border ${
                  active
                    ? 'border-teal-500/60 bg-teal-500/15 text-teal-300 font-semibold'
                    : 'border-[#162231] bg-[#04070c] text-slate-400 hover:text-slate-200'
                }`}
              >
                <Icon className="w-3 h-3" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-3 text-[10px] text-slate-400">
          <span>ACCOUNT: <strong className="text-slate-200">{userEmail ?? 'Signed In'}</strong></span>
          <span>ACTIVE NSE: <strong className="text-amber-300">{symbol}</strong></span>
        </div>
      </div>

      {bannerError && (
        <div className="bg-red-950/60 border border-red-800/70 px-3 py-1.5 flex items-center justify-between text-xs font-mono text-red-200">
          <span>{bannerError}</span>
          <button onClick={() => setBannerError(null)} className="text-red-300 hover:text-white">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {bannerSuccess && (
        <div className="bg-emerald-950/50 border border-emerald-800/70 px-3 py-1.5 flex items-center justify-between text-xs font-mono text-emerald-200">
          <span>{bannerSuccess}</span>
          <button onClick={() => setBannerSuccess(null)} className="text-emerald-300 hover:text-white">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {!accessToken && activeTab !== 'cloud' && (
        <div className="bg-slate-900/80 border border-slate-800 rounded-lg p-5 flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-slate-100">Google Workspace Not Connected</h3>
            <p className="text-xs text-slate-400">
              You are signed in with your Syantex account. Connect Google Workspace OAuth to access Docs, Tasks, and Gmail, or use Personal Research Notes immediately.
            </p>
          </div>
          <div className="flex items-center gap-2">
            {onConnectGoogle && (
              <button
                onClick={onConnectGoogle}
                className="px-4 py-2 bg-teal-600 hover:bg-teal-500 text-white text-xs font-medium rounded-md whitespace-nowrap"
              >
                Connect Google Workspace
              </button>
            )}
            <button
              onClick={() => setActiveTab('cloud')}
              className="px-4 py-2 border border-slate-700 hover:border-slate-500 text-slate-200 text-xs font-medium rounded-md whitespace-nowrap"
            >
              Open Research Notes
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: GOOGLE DOCS & DRIVE */}
      {activeTab === 'docs' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-1.5">
          <TerminalPanel
            className="lg:col-span-4"
            title="Google Docs Library"
            rightControls={
              <button
                onClick={() => loadDocs()}
                className="text-slate-400 hover:text-teal-300 p-0.5"
                title="Refresh Docs"
              >
                <RefreshCw className={`w-3 h-3 ${docsLoading ? 'animate-spin' : ''}`} />
              </button>
            }
          >
            <div className="space-y-2 text-xs font-mono">
              <div className="flex gap-1">
                <input
                  type="text"
                  value={docsQuery}
                  onChange={(e) => setDocsQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && loadDocs(docsQuery)}
                  placeholder="Filter Google Docs..."
                  className="flex-1 bg-[#04070c] border border-[#162231] px-2 py-1 text-[11px] text-slate-200 focus:outline-none"
                />
                <button
                  onClick={() => loadDocs(docsQuery)}
                  className="px-2 py-1 bg-[#0e1a28] border border-[#1d344d] text-slate-200 hover:border-teal-400"
                >
                  <Search className="w-3 h-3" />
                </button>
              </div>

              <div className="max-h-[420px] overflow-y-auto divide-y divide-[#111b27] border border-[#162231]">
                {docsLoading ? (
                  <div className="p-3 space-y-2">
                    <div className="h-4 bg-[#111b27] animate-pulse" />
                    <div className="h-4 bg-[#111b27] animate-pulse w-3/4" />
                    <div className="h-4 bg-[#111b27] animate-pulse w-5/6" />
                  </div>
                ) : docsList.length === 0 ? (
                  <div className="p-4 text-center text-slate-500 text-[11px]">
                    No Google Docs found matching your filter.
                  </div>
                ) : (
                  docsList.map((f) => (
                    <div
                      key={f.id}
                      className={`p-2 flex items-center justify-between gap-2 cursor-pointer ${
                        selectedDoc?.documentId === f.id ? 'bg-[#0e1c2c]' : 'hover:bg-[#0d141f]'
                      }`}
                      onClick={() => openDoc(f)}
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-slate-100 truncate">{f.name}</div>
                        <div className="text-[10px] text-slate-500">
                          {f.modifiedTime ? f.modifiedTime.slice(0, 10) : 'Google Doc'}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleBookmarkWorkspaceItem('doc', f.id, f.name);
                          }}
                          title={`Link to ${symbol}`}
                          className="p-1 text-slate-500 hover:text-amber-300"
                        >
                          <Bookmark className="w-3 h-3" />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            requestTrashDoc(f);
                          }}
                          title="Move to Trash"
                          className="p-1 text-slate-500 hover:text-red-400"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </TerminalPanel>

          <TerminalPanel
            className="lg:col-span-4"
            title={selectedDoc ? `Document · ${selectedDoc.title}` : 'Document Reader & Editor'}
            rightControls={
              isSafeHttpsUrl(selectedDoc?.webViewLink) ? (
                <a
                  href={selectedDoc.webViewLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-1 text-[10px] text-sky-400 hover:underline font-mono"
                >
                  Open <ExternalLink className="w-2.5 h-2.5" />
                </a>
              ) : null
            }
          >
            {docLoading ? (
              <div className="p-4 space-y-2">
                <div className="h-4 bg-[#111b27] animate-pulse" />
                <div className="h-4 bg-[#111b27] animate-pulse w-5/6" />
                <div className="h-4 bg-[#111b27] animate-pulse w-2/3" />
              </div>
            ) : !selectedDoc ? (
              <div className="p-6 text-center text-xs font-mono text-slate-500">
                Select a Google Doc from the list to read or append quantitative findings.
              </div>
            ) : (
              <div className="space-y-2 text-xs font-mono">
                <pre className="bg-[#04070c] border border-[#162231] p-2.5 h-[280px] overflow-y-auto whitespace-pre-wrap text-[11px] text-slate-200 font-sans leading-relaxed">
                  {selectedDoc.plainText || '(Empty document)'}
                </pre>

                <div className="space-y-1.5 border-t border-[#162231] pt-2">
                  <div className="flex items-center justify-between text-[10px] text-slate-400">
                    <span>APPEND TEXT TO DOC</span>
                    <button
                      type="button"
                      onClick={() => setAppendText(buildBriefText(stockSnap))}
                      className="text-teal-400 hover:underline"
                    >
                      Insert {symbol} Brief
                    </button>
                  </div>
                  <textarea
                    rows={3}
                    value={appendText}
                    onChange={(e) => setAppendText(e.target.value)}
                    placeholder="Text to append to this Google Doc..."
                    className="w-full bg-[#04070c] border border-[#162231] p-2 text-[11px] text-slate-200 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={!appendText.trim()}
                    onClick={requestAppendDoc}
                    className="w-full py-1.5 bg-sky-600/80 hover:bg-sky-500 text-white font-semibold disabled:opacity-40"
                  >
                    Append to Google Doc
                  </button>
                </div>
              </div>
            )}
          </TerminalPanel>

          <TerminalPanel
            className="lg:col-span-4"
            title="Create New Research Memo Doc"
            rightControls={<FilePlus className="w-3 h-3 text-teal-400" />}
          >
            <form onSubmit={handleCreateDoc} className="space-y-2 text-xs font-mono">
              <div className="flex justify-between items-center text-[10px] text-slate-400">
                <span>NEW GOOGLE DOC</span>
                <button
                  type="button"
                  onClick={() => {
                    setNewDocTitle(`${symbol} Liquidity & Volatility Memo`);
                    setNewDocBody(buildBriefText(stockSnap));
                  }}
                  className="text-amber-300 hover:underline"
                >
                  Pre-fill {symbol} Telemetry
                </button>
              </div>
              <input
                type="text"
                value={newDocTitle}
                onChange={(e) => setNewDocTitle(e.target.value)}
                placeholder="Document title (e.g. RELIANCE Liquidity Memo)"
                className="w-full bg-[#04070c] border border-[#162231] px-2 py-1.5 text-[11px] text-slate-100 focus:outline-none"
                required
              />
              <textarea
                rows={12}
                value={newDocBody}
                onChange={(e) => setNewDocBody(e.target.value)}
                placeholder="Write or insert live NSE quantitative telemetry..."
                className="w-full bg-[#04070c] border border-[#162231] p-2 text-[11px] text-slate-200 focus:outline-none font-sans"
              />
              <button
                type="submit"
                className="w-full py-1.5 bg-teal-600/80 hover:bg-teal-500 text-white font-semibold"
              >
                Create Google Doc
              </button>
            </form>
          </TerminalPanel>
        </div>
      )}

      {/* TAB 2: GOOGLE TASKS */}
      {activeTab === 'tasks' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-1.5">
          <TerminalPanel
            className="lg:col-span-8"
            title="Google Tasks Checklist"
            rightControls={
              <div className="flex items-center gap-2">
                <select
                  value={selectedTaskListId}
                  onChange={(e) => {
                    setSelectedTaskListId(e.target.value);
                    loadTasksForList(e.target.value);
                  }}
                  className="bg-[#04070c] border border-[#162231] px-1.5 py-0.5 text-[10px] font-mono text-slate-200"
                >
                  {taskLists.map((tl) => (
                    <option key={tl.id} value={tl.id}>
                      {tl.title}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() => loadTaskListsAndItems()}
                  className="text-slate-400 hover:text-teal-300"
                >
                  <RefreshCw className={`w-3 h-3 ${tasksLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
            }
          >
            <div className="max-h-[450px] overflow-y-auto divide-y divide-[#111b27] font-mono text-xs">
              {tasksLoading ? (
                <div className="p-4 space-y-2">
                  <div className="h-5 bg-[#111b27] animate-pulse" />
                  <div className="h-5 bg-[#111b27] animate-pulse w-4/5" />
                </div>
              ) : tasks.length === 0 ? (
                <div className="p-6 text-center text-slate-500 text-[11px]">
                  No tasks in this Google Task list yet.
                </div>
              ) : (
                tasks.map((t) => (
                  <div key={t.id} className="py-2 px-2 flex items-start justify-between gap-2 hover:bg-[#0d141f]">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <button
                        onClick={() => requestToggleTask(t)}
                        className={`mt-0.5 w-4 h-4 border flex items-center justify-center shrink-0 ${
                          t.status === 'completed'
                            ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300'
                            : 'border-slate-600 text-transparent hover:border-teal-400'
                        }`}
                        title="Toggle completion"
                      >
                        <Check className="w-3 h-3" />
                      </button>
                      <div className="min-w-0">
                        <div
                          className={`text-[11px] font-semibold ${
                            t.status === 'completed' ? 'line-through text-slate-500' : 'text-slate-100'
                          }`}
                        >
                          {t.title}
                        </div>
                        {t.notes && (
                          <div className="text-[10px] text-slate-400 font-sans mt-0.5 whitespace-pre-wrap">
                            {t.notes}
                          </div>
                        )}
                        {t.due && (
                          <div className="text-[10px] text-amber-400 mt-0.5">Due: {t.due.slice(0, 10)}</div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={() => handleBookmarkWorkspaceItem('task', t.id, t.title)}
                        title={`Link to ${symbol}`}
                        className="p-1 text-slate-500 hover:text-amber-300"
                      >
                        <Bookmark className="w-3 h-3" />
                      </button>
                      <button
                        onClick={() => requestDeleteTask(t)}
                        title="Delete task"
                        className="p-1 text-slate-500 hover:text-red-400"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </TerminalPanel>

          <TerminalPanel
            className="lg:col-span-4"
            title="Create Research Follow-Up Task"
            rightControls={<Plus className="w-3 h-3 text-teal-400" />}
          >
            <form onSubmit={handleCreateTask} className="space-y-2 text-xs font-mono">
              <div className="flex justify-between text-[10px] text-slate-400">
                <span>NEW GOOGLE TASK</span>
                <button
                  type="button"
                  onClick={() => {
                    setNewTaskTitle(`Review ${symbol} liquidity & GARCH stress alert`);
                    setNewTaskNotes(buildBriefText(stockSnap));
                  }}
                  className="text-amber-300 hover:underline"
                >
                  Pre-fill {symbol} Check
                </button>
              </div>
              <input
                type="text"
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                placeholder="Task title..."
                className="w-full bg-[#04070c] border border-[#162231] px-2 py-1.5 text-[11px] text-slate-100 focus:outline-none"
                required
              />
              <label className="block">
                <span className="text-[10px] text-slate-400">Due Date (Optional)</span>
                <input
                  type="date"
                  value={newTaskDue}
                  onChange={(e) => setNewTaskDue(e.target.value)}
                  className="w-full mt-0.5 bg-[#04070c] border border-[#162231] px-2 py-1 text-[11px] text-slate-200"
                />
              </label>
              <textarea
                rows={7}
                value={newTaskNotes}
                onChange={(e) => setNewTaskNotes(e.target.value)}
                placeholder="Notes or thresholds to check..."
                className="w-full bg-[#04070c] border border-[#162231] p-2 text-[11px] text-slate-200 focus:outline-none font-sans"
              />
              <button
                type="submit"
                disabled={!selectedTaskListId}
                className="w-full py-1.5 bg-teal-600/80 hover:bg-teal-500 text-white font-semibold disabled:opacity-40"
              >
                Add to Google Tasks
              </button>
            </form>
          </TerminalPanel>
        </div>
      )}

      {/* TAB 3: GMAIL */}
      {activeTab === 'gmail' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-1.5">
          <TerminalPanel
            className="lg:col-span-4"
            title="Gmail Inbox & Search"
            rightControls={
              <button onClick={() => loadGmail()} className="text-slate-400 hover:text-teal-300">
                <RefreshCw className={`w-3 h-3 ${gmailLoading ? 'animate-spin' : ''}`} />
              </button>
            }
          >
            <div className="space-y-2 text-xs font-mono">
              <div className="flex gap-1">
                <input
                  type="text"
                  value={gmailQuery}
                  onChange={(e) => setGmailQuery(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && loadGmail(gmailQuery)}
                  placeholder="Search Gmail (e.g. NIFTY, RELIANCE)..."
                  className="flex-1 bg-[#04070c] border border-[#162231] px-2 py-1 text-[11px] text-slate-200 focus:outline-none"
                />
                <button
                  onClick={() => loadGmail(gmailQuery)}
                  className="px-2 py-1 bg-[#0e1a28] border border-[#1d344d] text-slate-200 hover:border-teal-400"
                >
                  <Search className="w-3 h-3" />
                </button>
              </div>

              <div className="max-h-[420px] overflow-y-auto divide-y divide-[#111b27] border border-[#162231]">
                {gmailLoading ? (
                  <div className="p-3 space-y-2">
                    <div className="h-5 bg-[#111b27] animate-pulse" />
                    <div className="h-5 bg-[#111b27] animate-pulse w-4/5" />
                  </div>
                ) : messages.length === 0 ? (
                  <div className="p-4 text-center text-slate-500 text-[11px]">
                    No Gmail messages matched your query.
                  </div>
                ) : (
                  messages.map((m) => (
                    <div
                      key={m.id}
                      onClick={() => setSelectedMsg(m)}
                      className={`p-2 cursor-pointer ${
                        selectedMsg?.id === m.id ? 'bg-[#0e1c2c]' : 'hover:bg-[#0d141f]'
                      }`}
                    >
                      <div className="flex justify-between gap-2 items-start">
                        <div className="text-[11px] font-semibold text-slate-100 truncate">{m.subject}</div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              handleBookmarkWorkspaceItem('email', m.id, m.subject);
                            }}
                            title={`Link to ${symbol}`}
                            className="text-slate-500 hover:text-amber-300"
                          >
                            <Bookmark className="w-3 h-3" />
                          </button>
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              requestTrashEmail(m);
                            }}
                            title="Move to Trash"
                            className="text-slate-500 hover:text-red-400"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                      <div className="text-[10px] text-teal-400/90 truncate">{m.from}</div>
                      <div className="text-[10px] text-slate-400 font-sans truncate mt-0.5">{m.snippet}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </TerminalPanel>

          <TerminalPanel className="lg:col-span-4" title="Message Reader">
            {!selectedMsg ? (
              <div className="p-6 text-center text-xs font-mono text-slate-500">
                Select an email message from the list to inspect its contents.
              </div>
            ) : (
              <div className="space-y-2 text-xs font-mono">
                <div className="border-b border-[#162231] pb-2 space-y-1">
                  <div className="text-slate-100 font-semibold">{selectedMsg.subject}</div>
                  <div className="text-[10px] text-slate-400">From: {selectedMsg.from}</div>
                  <div className="text-[10px] text-slate-500">Date: {selectedMsg.date}</div>
                </div>
                <pre className="bg-[#04070c] border border-[#162231] p-2.5 h-[360px] overflow-y-auto whitespace-pre-wrap text-[11px] text-slate-200 font-sans leading-relaxed">
                  {selectedMsg.bodyText}
                </pre>
              </div>
            )}
          </TerminalPanel>

          <TerminalPanel
            className="lg:col-span-4"
            title="Compose & Send Research Brief"
            rightControls={<Send className="w-3 h-3 text-teal-400" />}
          >
            <form onSubmit={requestSendEmail} className="space-y-2 text-xs font-mono">
              <div className="flex justify-between text-[10px] text-slate-400">
                <span>SEND VIA GMAIL</span>
                <button
                  type="button"
                  onClick={() => {
                    if (userEmail && !composeTo) setComposeTo(userEmail);
                    setComposeSubject(`[SLIT Quant] ${symbol} Liquidity & Stress Brief`);
                    setComposeBody(buildBriefText(stockSnap));
                  }}
                  className="text-amber-300 hover:underline"
                >
                  Insert {symbol} Brief
                </button>
              </div>
              <input
                type="email"
                value={composeTo}
                onChange={(e) => setComposeTo(e.target.value)}
                placeholder="Recipient email (e.g. desk@firm.com)"
                className="w-full bg-[#04070c] border border-[#162231] px-2 py-1.5 text-[11px] text-slate-100 focus:outline-none"
                required
              />
              <input
                type="text"
                value={composeSubject}
                onChange={(e) => setComposeSubject(e.target.value)}
                placeholder="Subject..."
                className="w-full bg-[#04070c] border border-[#162231] px-2 py-1.5 text-[11px] text-slate-100 focus:outline-none"
                required
              />
              <textarea
                rows={10}
                value={composeBody}
                onChange={(e) => setComposeBody(e.target.value)}
                placeholder="Email message body..."
                className="w-full bg-[#04070c] border border-[#162231] p-2 text-[11px] text-slate-200 focus:outline-none font-sans"
                required
              />
              <button
                type="submit"
                className="w-full py-1.5 bg-teal-600/80 hover:bg-teal-500 text-white font-semibold"
              >
                Review &amp; Send Email
              </button>
            </form>
          </TerminalPanel>
        </div>
      )}

      {/* TAB 4: CLOUD SQL RESEARCH NOTES & BOOKMARKS */}
      {activeTab === 'cloud' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-1.5">
          <TerminalPanel
            className="lg:col-span-5"
            title={editingNoteId ? `Edit Cloud Note #${editingNoteId}` : `Save Research Note (${symbol})`}
          >
            <form onSubmit={handleSaveCloudNote} className="space-y-2 text-xs font-mono">
              <div className="flex justify-between items-center text-[10px] text-slate-400">
                <span>PERSISTENT CLOUD SQL RESEARCH MEMO</span>
                <button
                  type="button"
                  onClick={() => {
                    setNoteTitle(`${symbol} Desk Memo`);
                    setNoteContent(buildBriefText(stockSnap));
                  }}
                  className="text-amber-300 hover:underline"
                >
                  Insert {symbol} Telemetry
                </button>
              </div>
              <input
                type="text"
                value={noteTitle}
                onChange={(e) => setNoteTitle(e.target.value)}
                placeholder="Memo title..."
                className="w-full bg-[#04070c] border border-[#162231] px-2 py-1.5 text-[11px] text-slate-100 focus:outline-none"
                required
              />
              <textarea
                rows={10}
                value={noteContent}
                onChange={(e) => setNoteContent(e.target.value)}
                placeholder="Save quantitative observations, GARCH findings, or trade notes..."
                className="w-full bg-[#04070c] border border-[#162231] p-2 text-[11px] text-slate-200 focus:outline-none font-sans"
                required
              />
              <div className="flex gap-1.5">
                <button
                  type="submit"
                  className="flex-1 py-1.5 bg-teal-600/80 hover:bg-teal-500 text-white font-semibold"
                >
                  {editingNoteId ? 'Update Cloud Note' : 'Save to Cloud SQL'}
                </button>
                {editingNoteId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingNoteId(null);
                      setNoteTitle('');
                      setNoteContent('');
                    }}
                    className="px-3 py-1.5 border border-[#162231] text-slate-300"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </form>
          </TerminalPanel>

          <TerminalPanel
            className="lg:col-span-4"
            title="Saved Cloud SQL Notes"
            rightControls={
              <button onClick={() => loadCloudWorkspace()} className="text-slate-400 hover:text-teal-300">
                <RefreshCw className={`w-3 h-3 ${cloudLoading ? 'animate-spin' : ''}`} />
              </button>
            }
          >
            <div className="max-h-[420px] overflow-y-auto divide-y divide-[#111b27] font-mono text-xs">
              {cloudLoading ? (
                <div className="p-3 space-y-2">
                  <div className="h-5 bg-[#111b27] animate-pulse" />
                  <div className="h-5 bg-[#111b27] animate-pulse w-3/4" />
                </div>
              ) : cloudNotes.length === 0 ? (
                <div className="p-6 text-center text-slate-500 text-[11px]">
                  No research notes saved yet.
                </div>
              ) : (
                cloudNotes.map((n) => (
                  <div key={n.id} className="py-2 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <span className="text-amber-300 font-semibold mr-1.5">[{n.symbol}]</span>
                        <span className="text-slate-100 font-semibold">{n.title}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0 text-[10px]">
                        <button
                          onClick={() => {
                            setEditingNoteId(n.id);
                            setNoteTitle(n.title);
                            setNoteContent(n.content);
                          }}
                          className="text-sky-400 hover:underline"
                        >
                          Edit
                        </button>
                        <button
                          onClick={() => requestDeleteCloudNote(n)}
                          className="text-slate-500 hover:text-red-400"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    <p className="text-[11px] text-slate-300 font-sans whitespace-pre-wrap line-clamp-4">
                      {n.content}
                    </p>
                  </div>
                ))
              )}
            </div>
          </TerminalPanel>

          <TerminalPanel className="lg:col-span-3" title="Linked Workspace Items">
            <div className="max-h-[420px] overflow-y-auto divide-y divide-[#111b27] font-mono text-xs">
              {cloudBookmarks.length === 0 ? (
                <div className="p-6 text-center text-slate-500 text-[11px]">
                  Bookmark any Google Doc, Task, or Gmail message to link it to an NSE ticker.
                </div>
              ) : (
                cloudBookmarks.map((b) => (
                  <div key={b.id} className="py-2 flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[10px] text-teal-400 uppercase">
                        {b.itemType} {b.symbol ? `· ${b.symbol}` : ''}
                      </div>
                      <div className="text-[11px] text-slate-200 truncate">{b.title}</div>
                    </div>
                    <button
                      onClick={() => requestDeleteBookmark(b)}
                      className="text-slate-500 hover:text-red-400 shrink-0 p-0.5"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </TerminalPanel>
        </div>
      )}

      {/* Mandatory User Confirmation Dialog for Any Workspace/Cloud Mutation */}
      {pendingConfirm && (
        <div className="fixed inset-0 bg-black/80 z-50 flex items-center justify-center p-4">
          <div className="bg-[#080c12] border border-[#253a54] max-w-md w-full p-4 space-y-3 font-mono text-xs shadow-2xl">
            <div className="flex items-center justify-between border-b border-[#162231] pb-2">
              <h3 className="text-xs font-semibold text-amber-300 uppercase">{pendingConfirm.title}</h3>
              <button
                onClick={() => !confirmBusy && setPendingConfirm(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-slate-300 font-sans text-xs leading-relaxed">
              {pendingConfirm.description}
            </p>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#162231]">
              <button
                type="button"
                disabled={confirmBusy}
                onClick={() => setPendingConfirm(null)}
                className="px-3 py-1.5 border border-[#1d2d40] text-slate-300 hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={confirmBusy}
                onClick={executeConfirmed}
                className={`px-3 py-1.5 font-semibold text-white disabled:opacity-50 ${
                  pendingConfirm.destructive
                    ? 'bg-red-600/80 hover:bg-red-500'
                    : 'bg-teal-600/80 hover:bg-teal-500'
                }`}
              >
                {confirmBusy ? 'Applying...' : pendingConfirm.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
