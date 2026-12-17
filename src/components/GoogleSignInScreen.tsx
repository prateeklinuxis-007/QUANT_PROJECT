import { ArrowRight, BarChart3, Globe2, KeyRound, ShieldCheck, UserPlus } from 'lucide-react';
import React, { useState } from 'react';
import {
  getCustomDomainDiagnostics,
  loginWithEmail,
  registerWithEmail,
  type PublicUser,
} from '../lib/firebase';

interface SignInPortalProps {
  onGoogleSignIn: () => Promise<void>;
  onAuthSuccess: (user: PublicUser, sessionToken: string | null) => void;
  isGoogleSigningIn: boolean;
  notice: string | null;
}

export const GoogleSignInScreen: React.FC<SignInPortalProps> = ({
  onGoogleSignIn,
  onAuthSuccess,
  isGoogleSigningIn,
  notice,
}) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [age, setAge] = useState('');
  const [country, setCountry] = useState('India');
  const [preferredMarket, setPreferredMarket] = useState('ALL');
  const [preferredCurrency, setPreferredCurrency] = useState('INR');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [showDomainHelp, setShowDomainHelp] = useState(false);

  const diag = getCustomDomainDiagnostics();
  const displayNotice = formError || notice;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSubmitting(true);
    try {
      if (mode === 'login') {
        const res = await loginWithEmail(email, password);
        onAuthSuccess(res.user, res.token);
      } else {
        const parsedAge = age.trim() ? Number(age) : null;
        const res = await registerWithEmail({
          email,
          password,
          fullName,
          age: parsedAge,
          country,
          preferredMarket,
          preferredCurrency,
        });
        onAuthSuccess(res.user, res.token);
      }
    } catch (err: any) {
      setFormError(err?.message ?? 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#090d16] text-slate-100 flex flex-col">
      {/* Clean Official Top Header */}
      <header className="border-b border-slate-800/80 bg-[#0b101b]">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between gap-8">
          <span className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0">
            Syantex Markets
          </span>
          <nav className="hidden md:flex items-center gap-6 text-sm text-slate-400">
            <span className="whitespace-nowrap">Indian &amp; Global Equities</span>
            <span className="whitespace-nowrap">Live Broker Sync</span>
            <span className="whitespace-nowrap">Quantitative Models</span>
          </nav>
          <button
            type="button"
            onClick={() => setMode(mode === 'login' ? 'register' : 'login')}
            className="px-4 py-2 text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-100 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {mode === 'login' ? 'Create Account' : 'Sign In'}
          </button>
        </div>
      </header>

      {/* Main Split-Column Portal */}
      <main className="flex-1 flex items-center justify-center px-6 py-10">
        <div className="max-w-5xl w-full grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          {/* Left Editorial Overview */}
          <div className="lg:col-span-6 space-y-6">
            <div className="text-xs font-medium text-teal-400 tracking-wide">
              Institutional Equity &amp; Liquidity Analytics
            </div>
            <h1 className="font-display text-3xl sm:text-4xl font-bold text-white leading-tight">
              Live market intelligence, stochastic risk, and direct broker portfolios.
            </h1>
            <p className="text-sm sm:text-base text-slate-300 leading-relaxed">
              Analyze NSE, BSE, and US equities with GARCH volatility, Hidden Markov regime tracking, and Monte Carlo simulations — or connect your own Zerodha Kite, Upstox, Dhan, or Groww API credentials for real-time portfolio valuation.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-800/80">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                  <KeyRound className="w-4 h-4 text-teal-400 shrink-0" />
                  <span>Direct Broker APIs</span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Zerodha Kite, Upstox v2, Dhan HQ, and Groww credentials are encrypted per user with AES-256-GCM.
                </p>
              </div>
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                  <BarChart3 className="w-4 h-4 text-sky-400 shrink-0" />
                  <span>Transparent Econometrics</span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Walk-forward stress forecasts, Amihud illiquidity scores, and calibrated SDE simulations with zero dummy figures.
                </p>
              </div>
            </div>
          </div>

          {/* Right Sign-In / Sign-Up Card */}
          <div className="lg:col-span-6 bg-[#0f1623] border border-slate-800 rounded-xl p-6 sm:p-8 shadow-xl space-y-5">
            <div className="flex items-center gap-1 p-1 bg-[#090d16] border border-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setFormError(null);
                }}
                className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors ${
                  mode === 'login'
                    ? 'bg-teal-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setFormError(null);
                }}
                className={`flex-1 py-2 text-xs font-medium rounded-md transition-colors flex items-center justify-center gap-1.5 ${
                  mode === 'register'
                    ? 'bg-teal-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                <UserPlus className="w-3.5 h-3.5" />
                Create Free Account
              </button>
            </div>

            {displayNotice && (
              <div className="border border-red-800/60 bg-red-950/35 rounded-lg px-3.5 py-2.5 text-xs text-red-200 leading-relaxed">
                {displayNotice}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-3.5">
              {mode === 'register' && (
                <>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="block sm:col-span-2">
                      <span className="text-xs font-medium text-slate-300">Full Name</span>
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        placeholder="Aarav Sharma"
                        className="mt-1 w-full bg-[#090d16] border border-slate-700/80 focus:border-teal-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="text-xs font-medium text-slate-300">Age</span>
                      <input
                        type="number"
                        min={13}
                        max={120}
                        value={age}
                        onChange={(e) => setAge(e.target.value)}
                        placeholder="28"
                        className="mt-1 w-full bg-[#090d16] border border-slate-700/80 focus:border-teal-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none tabular-nums"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <label className="block">
                      <span className="text-xs font-medium text-slate-300">Country</span>
                      <input
                        type="text"
                        value={country}
                        onChange={(e) => setCountry(e.target.value)}
                        placeholder="India"
                        className="mt-1 w-full bg-[#090d16] border border-slate-700/80 focus:border-teal-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
                      />
                    </label>
                    <label className="block">
                      <span className="text-xs font-medium text-slate-300">Primary Market</span>
                      <select
                        value={preferredMarket}
                        onChange={(e) => setPreferredMarket(e.target.value)}
                        className="mt-1 w-full bg-[#090d16] border border-slate-700/80 focus:border-teal-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
                      >
                        <option value="ALL">India &amp; Global</option>
                        <option value="INDIA">India (NSE / BSE)</option>
                        <option value="GLOBAL">US &amp; Global</option>
                      </select>
                    </label>
                    <label className="block">
                      <span className="text-xs font-medium text-slate-300">Currency</span>
                      <select
                        value={preferredCurrency}
                        onChange={(e) => setPreferredCurrency(e.target.value)}
                        className="mt-1 w-full bg-[#090d16] border border-slate-700/80 focus:border-teal-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
                      >
                        <option value="INR">INR (₹)</option>
                        <option value="USD">USD ($)</option>
                      </select>
                    </label>
                  </div>
                </>
              )}

              <label className="block">
                <span className="text-xs font-medium text-slate-300">Email Address</span>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="mt-1 w-full bg-[#090d16] border border-slate-700/80 focus:border-teal-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="text-xs font-medium text-slate-300">
                  Password {mode === 'register' && <span className="text-slate-400 font-normal">(min. 8 characters)</span>}
                </span>
                <input
                  type="password"
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="mt-1 w-full bg-[#090d16] border border-slate-700/80 focus:border-teal-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
                />
              </label>

              <button
                type="submit"
                disabled={submitting || isGoogleSigningIn}
                className="w-full py-2.5 px-4 bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2"
              >
                <span>
                  {submitting
                    ? mode === 'login'
                      ? 'Signing in...'
                      : 'Creating account...'
                    : mode === 'login'
                    ? 'Sign In'
                    : 'Create Account & Continue'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            <div className="relative flex py-1 items-center">
              <div className="flex-grow border-t border-slate-800" />
              <span className="shrink mx-3 text-xs text-slate-500">or</span>
              <div className="flex-grow border-t border-slate-800" />
            </div>

            <button
              type="button"
              onClick={onGoogleSignIn}
              disabled={isGoogleSigningIn || submitting}
              className="gsi-material-button"
              aria-label="Continue with Google"
            >
              <div className="gsi-material-button-content-wrapper">
                <div className="gsi-material-button-icon">
                  <svg viewBox="0 0 48 48" style={{ display: 'block' }}>
                    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                    <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                  </svg>
                </div>
                <span>{isGoogleSigningIn ? 'Connecting Google...' : 'Continue with Google'}</span>
              </div>
            </button>

            <div className="flex items-center justify-between pt-2 text-[11px] text-slate-500">
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-teal-400" />
                Encrypted session &amp; private portfolios
              </span>
              <button
                type="button"
                onClick={() => setShowDomainHelp((v) => !v)}
                className="flex items-center gap-1 text-slate-400 hover:text-slate-200 underline"
              >
                <Globe2 className="w-3 h-3" />
                {showDomainHelp ? 'Hide OAuth Info' : 'Domain Help'}
              </button>
            </div>

            {showDomainHelp && (
              <div className="border border-slate-800 bg-[#090d16] rounded-lg p-3 text-xs text-slate-400 space-y-1.5">
                <p>
                  Email and password registration works immediately for unlimited users on any domain, including{' '}
                  <span className="text-slate-200 font-mono">{diag.hostname || 'syantex.com'}</span>.
                </p>
                <p>
                  If Google OAuth blocks an external Gmail address in Google Cloud Testing mode, switch the Google Auth Platform Audience to <strong className="text-slate-200">In Production</strong> or use Email &amp; Password sign-in above.
                </p>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
};
