import { getApp, getApps, initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export interface PublicUser {
  id: number;
  uid: string;
  email: string;
  role: 'admin' | 'user';
  authProvider: string;
  fullName: string | null;
  displayName: string | null;
  age: number | null;
  country: string | null;
  bio: string | null;
  preferredMarket: string;
  preferredCurrency: string;
  isActive: boolean;
  hasPassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export const SCOPES = [
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/documents.readonly',
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/tasks.readonly',
  'https://mail.google.com/',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.send',
];

const resolvedFirebaseConfig = {
  ...firebaseConfig,
  apiKey: (import.meta.env.VITE_FIREBASE_API_KEY as string | undefined)?.trim() || firebaseConfig.apiKey,
  projectId:
    (import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined)?.trim() || firebaseConfig.projectId,
  appId: (import.meta.env.VITE_FIREBASE_APP_ID as string | undefined)?.trim() || firebaseConfig.appId,
  authDomain:
    (import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined)?.trim() ||
    ((import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined)?.trim()
      ? `${(import.meta.env.VITE_FIREBASE_PROJECT_ID as string).trim()}.firebaseapp.com`
      : firebaseConfig.authDomain),
};

const app = getApps().length ? getApp() : initializeApp(resolvedFirebaseConfig);
export const auth = getAuth(app);

export function getCustomDomainDiagnostics() {
  const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const isDefaultAiStudioHost =
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname.endsWith('.run.app') ||
    hostname.endsWith('.web.app') ||
    hostname.endsWith('.firebaseapp.com');
  return {
    hostname,
    origin,
    isCustomDomain: Boolean(hostname) && !isDefaultAiStudioHost,
    firebaseProjectId: resolvedFirebaseConfig.projectId,
    authDomain: resolvedFirebaseConfig.authDomain,
    oAuthClientId: firebaseConfig.oAuthClientId,
  };
}

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

const workspaceGoogleProvider = new GoogleAuthProvider();
for (const scope of SCOPES) {
  workspaceGoogleProvider.addScope(scope);
}
workspaceGoogleProvider.setCustomParameters({ prompt: 'consent select_account' });

// Memory-only tokens (never stored in localStorage/sessionStorage)
let cachedWorkspaceAccessToken: string | null = null;
let cachedSessionToken: string | null = null;

export const setCustomSessionToken = (token: string | null): void => {
  cachedSessionToken = token;
};

export const getCustomSessionToken = (): string | null => cachedSessionToken;

export const getAccessToken = (): string | null => cachedWorkspaceAccessToken;

export const clearAccessToken = (): void => {
  cachedWorkspaceAccessToken = null;
  cachedSessionToken = null;
};

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  if (cachedSessionToken) {
    headers.set('Authorization', `Bearer ${cachedSessionToken}`);
  } else {
    await auth.authStateReady();
    const user = auth.currentUser;
    if (user) {
      try {
        const idToken = await user.getIdToken();
        headers.set('Authorization', `Bearer ${idToken}`);
      } catch {
        // Fall through to HttpOnly session cookie
      }
    }
  }

  return fetch(input, {
    ...init,
    headers,
    credentials: 'include',
  });
}

export const googleSignIn = async (): Promise<{
  firebaseUser: User;
  accessToken: string | null;
  user: PublicUser;
}> => {
  const result = await signInWithPopup(auth, googleProvider);
  cachedWorkspaceAccessToken = null;
  cachedSessionToken = null;

  const idToken = await result.user.getIdToken();
  const meRes = await fetch('/api/auth/me', {
    headers: { Authorization: `Bearer ${idToken}` },
    credentials: 'include',
  });
  const meData = await meRes.json().catch(() => ({}));
  if (!meRes.ok || !meData.user) {
    throw new Error(meData.error || 'Failed to verify signed-in account with server.');
  }
  return {
    firebaseUser: result.user,
    accessToken: null,
    user: meData.user as PublicUser,
  };
};

export const connectGoogleWorkspace = async (): Promise<{
  firebaseUser: User;
  accessToken: string | null;
  user: PublicUser;
}> => {
  const result = await signInWithPopup(auth, workspaceGoogleProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  cachedWorkspaceAccessToken = credential?.accessToken ?? null;
  cachedSessionToken = null;

  const idToken = await result.user.getIdToken();
  const meRes = await fetch('/api/auth/me', {
    headers: { Authorization: `Bearer ${idToken}` },
    credentials: 'include',
  });
  const meData = await meRes.json().catch(() => ({}));
  if (!meRes.ok || !meData.user) {
    throw new Error(meData.error || 'Failed to verify Google Workspace connection.');
  }
  return {
    firebaseUser: result.user,
    accessToken: cachedWorkspaceAccessToken,
    user: meData.user as PublicUser,
  };
};

export const loginWithEmail = async (
  email: string,
  password: string
): Promise<{ token: string; user: PublicUser }> => {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.user) {
    throw new Error(data.error || 'Sign in failed.');
  }
  cachedSessionToken = data.token ?? null;
  cachedWorkspaceAccessToken = null;
  return { token: data.token, user: data.user as PublicUser };
};

export const registerWithEmail = async (payload: {
  email: string;
  password: string;
  fullName: string;
  age?: number | null;
  country?: string | null;
  preferredMarket?: string;
  preferredCurrency?: string;
}): Promise<{ token: string; user: PublicUser }> => {
  const res = await fetch('/api/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.user) {
    throw new Error(data.error || 'Registration failed.');
  }
  cachedSessionToken = data.token ?? null;
  cachedWorkspaceAccessToken = null;
  return { token: data.token, user: data.user as PublicUser };
};

export const fetchCurrentUser = async (): Promise<PublicUser | null> => {
  await auth.authStateReady();
  const res = await authFetch('/api/auth/me');
  if (!res.ok) return null;
  const data = await res.json().catch(() => ({}));
  return (data.user as PublicUser) ?? null;
};

export const logout = async (): Promise<void> => {
  cachedWorkspaceAccessToken = null;
  cachedSessionToken = null;
  await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'include',
  }).catch(() => {});
  await signOut(auth).catch(() => {});
};
