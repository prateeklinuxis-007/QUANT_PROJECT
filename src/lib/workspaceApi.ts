export class WorkspaceAuthError extends Error {
  constructor(message = 'Google Workspace session expired. Please sign in again.') {
    super(message);
    this.name = 'WorkspaceAuthError';
  }
}

async function workspaceFetch(url: string, accessToken: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${accessToken}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    throw new WorkspaceAuthError();
  }
  if (!res.ok) {
    const errText = await res.text();
    let msg = `Google Workspace request failed (${res.status})`;
    try {
      const parsed = JSON.parse(errText);
      msg = parsed?.error?.message ?? msg;
    } catch {}
    throw new Error(msg);
  }
  if (res.status === 204) return null;
  return res.json();
}

// ---------- Google Docs & Drive ----------
export interface DriveDocFile {
  id: string;
  name: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export async function listGoogleDocs(accessToken: string, queryText = ''): Promise<DriveDocFile[]> {
  const qParts = ["mimeType='application/vnd.google-apps.document'", 'trashed=false'];
  const clean = queryText.replace(/['\\]/g, '').trim();
  if (clean) {
    qParts.push(`name contains '${clean}'`);
  }
  const params = new URLSearchParams({
    q: qParts.join(' and '),
    pageSize: '20',
    orderBy: 'modifiedTime desc',
    fields: 'files(id,name,modifiedTime,webViewLink)',
  });
  const data = await workspaceFetch(`https://www.googleapis.com/drive/v3/files?${params}`, accessToken);
  return data?.files ?? [];
}

export async function getGoogleDocContent(
  accessToken: string,
  documentId: string
): Promise<{ documentId: string; title: string; plainText: string; endIndex: number }> {
  const doc = await workspaceFetch(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}`,
    accessToken
  );
  const content: any[] = doc?.body?.content ?? [];
  const chunks: string[] = [];
  let maxEndIndex = 1;

  for (const el of content) {
    if (typeof el.endIndex === 'number' && el.endIndex > maxEndIndex) {
      maxEndIndex = el.endIndex;
    }
    if (el.paragraph?.elements) {
      let line = '';
      for (const pe of el.paragraph.elements) {
        if (pe.textRun?.content) {
          line += pe.textRun.content;
        }
      }
      chunks.push(line);
    }
  }

  return {
    documentId: doc.documentId,
    title: doc.title ?? 'Untitled Document',
    plainText: chunks.join(''),
    endIndex: Math.max(1, maxEndIndex - 1),
  };
}

export async function createGoogleDoc(
  accessToken: string,
  title: string,
  initialBodyText: string
): Promise<{ documentId: string; title: string }> {
  const created = await workspaceFetch('https://docs.googleapis.com/v1/documents', accessToken, {
    method: 'POST',
    body: JSON.stringify({ title }),
  });
  if (initialBodyText.trim()) {
    await workspaceFetch(
      `https://docs.googleapis.com/v1/documents/${encodeURIComponent(created.documentId)}:batchUpdate`,
      accessToken,
      {
        method: 'POST',
        body: JSON.stringify({
          requests: [
            {
              insertText: {
                location: { index: 1 },
                text: initialBodyText,
              },
            },
          ],
        }),
      }
    );
  }
  return { documentId: created.documentId, title: created.title };
}

export async function appendToGoogleDoc(
  accessToken: string,
  documentId: string,
  textToAppend: string,
  insertIndex: number
): Promise<void> {
  await workspaceFetch(
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}:batchUpdate`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            insertText: {
              location: { index: Math.max(1, insertIndex) },
              text: `\n${textToAppend}\n`,
            },
          },
        ],
      }),
    }
  );
}

export async function trashGoogleDoc(accessToken: string, fileId: string): Promise<void> {
  await workspaceFetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    accessToken,
    {
      method: 'PATCH',
      body: JSON.stringify({ trashed: true }),
    }
  );
}

// ---------- Google Tasks ----------
export interface GoogleTaskList {
  id: string;
  title: string;
}

export interface GoogleTaskItem {
  id: string;
  title: string;
  notes?: string;
  status: 'needsAction' | 'completed';
  due?: string;
  updated?: string;
}

export async function listTaskLists(accessToken: string): Promise<GoogleTaskList[]> {
  const data = await workspaceFetch(
    'https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=20',
    accessToken
  );
  return data?.items ?? [];
}

export async function listTasks(accessToken: string, taskListId: string): Promise<GoogleTaskItem[]> {
  const data = await workspaceFetch(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks?showCompleted=true&showHidden=true&maxResults=40`,
    accessToken
  );
  return data?.items ?? [];
}

export async function createTask(
  accessToken: string,
  taskListId: string,
  input: { title: string; notes?: string; dueDate?: string }
): Promise<GoogleTaskItem> {
  const payload: Record<string, string> = { title: input.title };
  if (input.notes?.trim()) payload.notes = input.notes.trim();
  if (input.dueDate?.trim()) payload.due = `${input.dueDate.trim()}T09:00:00.000Z`;
  return workspaceFetch(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks`,
    accessToken,
    {
      method: 'POST',
      body: JSON.stringify(payload),
    }
  );
}

export async function updateTask(
  accessToken: string,
  taskListId: string,
  taskId: string,
  patch: Partial<Pick<GoogleTaskItem, 'title' | 'notes' | 'status'>>
): Promise<GoogleTaskItem> {
  return workspaceFetch(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks/${encodeURIComponent(taskId)}`,
    accessToken,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }
  );
}

export async function deleteTask(
  accessToken: string,
  taskListId: string,
  taskId: string
): Promise<void> {
  await workspaceFetch(
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks/${encodeURIComponent(taskId)}`,
    accessToken,
    { method: 'DELETE' }
  );
}

// ---------- Gmail ----------
export interface GmailMessageSummary {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  date: string;
  snippet: string;
  bodyText: string;
}

function decodeBase64Url(b64u: string): string {
  try {
    const padded = b64u.replace(/-/g, '+').replace(/_/g, '/');
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return '';
  }
}

function encodeBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function extractPlainTextBody(payload: any): string {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }
  if (Array.isArray(payload.parts)) {
    for (const part of payload.parts) {
      const text = extractPlainTextBody(part);
      if (text) return text;
    }
  }
  if (payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }
  return '';
}

export async function listGmailMessages(
  accessToken: string,
  queryText = '',
  maxResults = 12
): Promise<GmailMessageSummary[]> {
  const params = new URLSearchParams({ maxResults: String(maxResults) });
  if (queryText.trim()) params.set('q', queryText.trim());
  const listRes = await workspaceFetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params}`,
    accessToken
  );
  const refs: Array<{ id: string }> = listRes?.messages ?? [];
  if (refs.length === 0) return [];

  const details = await Promise.all(
    refs.slice(0, maxResults).map((r) =>
      workspaceFetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(r.id)}?format=full`,
        accessToken
      )
    )
  );

  return details.map((msg: any) => {
    const headers: Array<{ name: string; value: string }> = msg?.payload?.headers ?? [];
    const headerVal = (k: string) =>
      headers.find((h) => h.name.toLowerCase() === k.toLowerCase())?.value ?? '';
    return {
      id: msg.id,
      threadId: msg.threadId,
      subject: headerVal('Subject') || '(No Subject)',
      from: headerVal('From') || 'Unknown Sender',
      date: headerVal('Date') || '',
      snippet: msg.snippet ?? '',
      bodyText: extractPlainTextBody(msg.payload) || msg.snippet || '',
    };
  });
}

export async function sendGmailMessage(
  accessToken: string,
  input: { to: string; subject: string; body: string }
): Promise<{ id: string }> {
  const cleanTo = input.to.replace(/[\r\n]/g, '').trim();
  const cleanSubject = input.subject.replace(/[\r\n]/g, '').trim();
  if (!cleanTo || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanTo)) {
    throw new Error('Please enter a valid recipient email address.');
  }
  const rawMime = [
    `To: ${cleanTo}`,
    `Subject: ${cleanSubject || 'NSE Quantitative Research Brief'}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'MIME-Version: 1.0',
    '',
    input.body,
  ].join('\r\n');

  return workspaceFetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', accessToken, {
    method: 'POST',
    body: JSON.stringify({ raw: encodeBase64Url(rawMime) }),
  });
}

export async function trashGmailMessage(accessToken: string, messageId: string): Promise<void> {
  await workspaceFetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/trash`,
    accessToken,
    { method: 'POST' }
  );
}
