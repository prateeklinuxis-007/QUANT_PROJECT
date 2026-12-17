import { CheckSquare, Database, FileText, Globe, Mail, ShieldCheck } from 'lucide-react';
import React, { useState } from 'react';
import { getCustomDomainDiagnostics } from '../lib/firebase';

interface GoogleSignInScreenProps {
  onSignIn: () => void;
  isSigningIn: boolean;
  notice: string | null;
}

export const GoogleSignInScreen: React.FC<GoogleSignInScreenProps> = ({
  onSignIn,
  isSigningIn,
  notice,
}) => {
  const diag = getCustomDomainDiagnostics();
  const [showDomainHelp, setShowDomainHelp] = useState(
    () => Boolean(diag.isCustomDomain || (notice && notice.includes('unauthorized')))
  );
  return (
    <div className="min-h-screen bg-[#04070c] text-slate-200 flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-[#080c12] border border-[#162231] shadow-2xl">
        <div className="px-4 py-2 border-b border-[#162231] bg-[#060a0f] flex items-center justify-between font-mono text-[11px]">
          <div className="flex items-center gap-2">
            <span className="text-amber-500">::</span>
            <span className="font-bold tracking-widest text-amber-400">SLIT // NSE QUANT WORKSTATION</span>
          </div>
          <span className="text-slate-500">AUTH REQUIRED</span>
        </div>

        <div className="p-6 space-y-5">
          <div className="space-y-2">
            <h1 className="text-lg font-semibold text-slate-100 tracking-tight">
              Connect Google Account &amp; Workspace
            </h1>
            <p className="text-xs text-slate-400 leading-relaxed">
              Sign in with Google to access the NSE Stochastic Liquidity Intelligence Terminal, persist personal equity research notes in Cloud SQL, and connect your Google Docs, Google Tasks, and Gmail workflows.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs font-mono">
            <div className="border border-[#162231] bg-[#05090e] p-3 flex items-start gap-2.5">
              <FileText className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
              <div>
                <div className="text-slate-200 font-semibold">Google Docs &amp; Drive</div>
                <div className="text-[11px] text-slate-400 font-sans mt-0.5">
                  Browse, read, create, and update NSE research memos with permission.
                </div>
              </div>
            </div>

            <div className="border border-[#162231] bg-[#05090e] p-3 flex items-start gap-2.5">
              <CheckSquare className="w-4 h-4 text-teal-400 shrink-0 mt-0.5" />
              <div>
                <div className="text-slate-200 font-semibold">Google Tasks</div>
                <div className="text-[11px] text-slate-400 font-sans mt-0.5">
                  Create and manage research follow-ups and liquidity alert checklists.
                </div>
              </div>
            </div>

            <div className="border border-[#162231] bg-[#05090e] p-3 flex items-start gap-2.5">
              <Mail className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <div className="text-slate-200 font-semibold">Gmail</div>
                <div className="text-[11px] text-slate-400 font-sans mt-0.5">
                  Search inbox research briefs and send reports after explicit review.
                </div>
              </div>
            </div>

            <div className="border border-[#162231] bg-[#05090e] p-3 flex items-start gap-2.5">
              <Database className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <div className="text-slate-200 font-semibold">Cloud Research Sync</div>
                <div className="text-[11px] text-slate-400 font-sans mt-0.5">
                  Save stock memos and linked Workspace items under your signed-in account.
                </div>
              </div>
            </div>
          </div>

          {notice && (
            <div className="border border-amber-700/60 bg-amber-950/30 px-3 py-2 text-xs font-mono text-amber-300">
              {notice}
            </div>
          )}

          <div className="pt-1 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-t border-[#162231]">
            <button
              type="button"
              onClick={onSignIn}
              disabled={isSigningIn}
              className="gsi-material-button"
              aria-label="Sign in with Google"
            >
              <div className="gsi-material-button-state" />
              <div className="gsi-material-button-content-wrapper">
                <div className="gsi-material-button-icon">
                  <svg
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 48 48"
                    style={{ display: 'block' }}
                  >
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                    <path fill="none" d="M0 0h48v48H0z" />
                  </svg>
                </div>
                <span className="gsi-material-button-contents">
                  {isSigningIn ? 'Connecting...' : 'Sign in with Google'}
                </span>
              </div>
            </button>

            <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-500">
              <button
                type="button"
                onClick={() => setShowDomainHelp((v) => !v)}
                className="flex items-center gap-1 text-sky-400 hover:text-sky-300 underline"
              >
                <Globe className="w-3.5 h-3.5" />
                {showDomainHelp ? 'Hide Custom Domain Guide' : 'Custom Domain Setup'}
              </button>
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-teal-400" />
                <span>Workspace tokens remain in session memory only</span>
              </span>
            </div>
          </div>

          {showDomainHelp && (
            <div className="border border-[#1d344d] bg-[#05090e] p-3 text-[11px] font-mono text-slate-300 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-amber-300 font-semibold">
                <span>Custom Domain Connection Checklist</span>
                <span className="text-[10px] text-slate-400">
                  Active Host:{' '}
                  <strong className={diag.isCustomDomain ? 'text-teal-300' : 'text-emerald-400'}>
                    {diag.hostname || 'unknown'}
                  </strong>
                  {!diag.isCustomDomain && ' (Default Platform Host)'}
                </span>
              </div>
              {!diag.isCustomDomain && (
                <p className="text-[11px] font-sans text-emerald-300/90 bg-emerald-950/25 border border-emerald-800/40 px-2.5 py-1.5">
                  You are on the built-in preview/Cloud Run URL — no DNS CNAME mapping is needed. Only follow the steps below when connecting your own external domain (e.g. <code>quant.yourdomain.com</code>), or if Sign-In reports an unauthorized-domain error for this host.
                </p>
              )}
              <ol className="list-decimal pl-4 space-y-1 text-slate-400 font-sans">
                <li>
                  <strong>External Custom Domain Only:</strong> Map your domain DNS (<code>CNAME</code> / <code>A</code>) to the published Cloud Run service (via Cloud Run Domain Mappings or Cloudflare SSL Full/Strict).
                </li>
                <li>
                  Add <code className="text-sky-300 font-mono">{diag.isCustomDomain ? diag.hostname : 'quant.yourdomain.com'}</code> (or this host if blocked) to{' '}
                  <strong>Firebase Console → Project ({diag.firebaseProjectId}) → Authentication → Settings → Authorized domains</strong>.
                </li>
                <li>
                  Add <code className="text-sky-300 font-mono">{diag.isCustomDomain ? diag.origin : 'https://quant.yourdomain.com'}</code> to{' '}
                  <strong>Google Cloud Console → Credentials → OAuth 2.0 Client ({diag.oAuthClientId}) → Authorized JavaScript origins</strong> for Google Docs/Tasks/Gmail sign-in.
                </li>
              </ol>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
