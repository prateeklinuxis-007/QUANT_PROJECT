import { CheckCircle2, KeyRound, Shield, UserCheck } from 'lucide-react';
import React, { useState } from 'react';
import { apiPost, apiPut } from '../api';
import { TerminalPanel } from '../components/TerminalPanel';
import type { PublicUser } from '../lib/firebase';

interface AccountSettingsViewProps {
  user: PublicUser;
  onUserUpdated: (updated: PublicUser) => void;
}

export const AccountSettingsView: React.FC<AccountSettingsViewProps> = ({
  user,
  onUserUpdated,
}) => {
  const [fullName, setFullName] = useState(user.fullName || user.displayName || '');
  const [age, setAge] = useState(user.age != null ? String(user.age) : '');
  const [country, setCountry] = useState(user.country || '');
  const [preferredMarket, setPreferredMarket] = useState(user.preferredMarket || 'ALL');
  const [preferredCurrency, setPreferredCurrency] = useState(user.preferredCurrency || 'INR');
  const [bio, setBio] = useState(user.bio || '');

  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMsg, setProfileMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileMsg(null);
    try {
      const res = await apiPut<{ user: PublicUser }>('/api/account/profile', {
        fullName,
        age: age.trim() === '' ? null : Number(age),
        country: country.trim() || null,
        bio: bio.trim() || null,
        preferredMarket,
        preferredCurrency,
      });
      onUserUpdated(res.user);
      setProfileMsg({ type: 'ok', text: 'Your profile and preferences have been saved.' });
    } catch (err: any) {
      setProfileMsg({ type: 'err', text: err?.message ?? 'Failed to update profile.' });
    } finally {
      setSavingProfile(false);
    }
  };

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setPasswordMsg(null);
    if (newPassword.length < 8) {
      setPasswordMsg({ type: 'err', text: 'New password must be at least 8 characters long.' });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordMsg({ type: 'err', text: 'New password confirmation does not match.' });
      return;
    }
    setSavingPassword(true);
    try {
      const res = await apiPost<{ ok: boolean; user: PublicUser }>('/api/account/password', {
        currentPassword: user.hasPassword ? currentPassword : '',
        newPassword,
      });
      onUserUpdated(res.user);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setPasswordMsg({
        type: 'ok',
        text: user.hasPassword
          ? 'Password updated successfully.'
          : 'Password set. You can now sign in with either email/password or Google.',
      });
    } catch (err: any) {
      setPasswordMsg({ type: 'err', text: err?.message ?? 'Failed to update password.' });
    } finally {
      setSavingPassword(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-5xl mx-auto space-y-6">
      {/* Account Summary Strip */}
      <div className="bg-[#0f1623] border border-slate-800 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-full bg-teal-600/20 border border-teal-500/40 flex items-center justify-center text-teal-300 font-display font-bold text-lg">
            {(user.fullName || user.displayName || user.email).charAt(0).toUpperCase()}
          </div>
          <div>
            <h2 className="text-base font-display font-semibold text-white">
              {user.fullName || user.displayName || user.email}
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 mt-0.5">
              <span>{user.email}</span>
              <span aria-hidden="true">·</span>
              <span className={user.role === 'admin' ? 'text-amber-300 font-medium' : 'text-teal-300 font-medium'}>
                {user.role === 'admin' ? 'System Administrator' : 'Standard Investor Account'}
              </span>
              <span aria-hidden="true">·</span>
              <span>Sign-in: {user.authProvider === 'google' ? 'Google' : 'Email & Password'}</span>
            </div>
          </div>
        </div>

        <div className="text-xs text-slate-400 text-right tabular-nums">
          <div>Member since {new Date(user.createdAt).toLocaleDateString()}</div>
          {user.lastLoginAt && (
            <div className="text-slate-500 mt-0.5">
              Last sign-in: {new Date(user.lastLoginAt).toLocaleString()}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Profile Form */}
        <TerminalPanel
          className="lg:col-span-7"
          title="Personal Profile & Market Preferences"
          subtitle="Manage your name, age, location, and default trading region"
          rightControls={<UserCheck className="w-4 h-4 text-teal-400" />}
        >
          <form onSubmit={handleSaveProfile} className="space-y-4">
            {profileMsg && (
              <div
                className={`px-3.5 py-2.5 rounded-lg border text-xs flex items-center gap-2 ${
                  profileMsg.type === 'ok'
                    ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
                    : 'bg-red-950/40 border-red-700/60 text-red-200'
                }`}
              >
                {profileMsg.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
                <span>{profileMsg.text}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <label className="block sm:col-span-2">
                <span className="text-xs font-medium text-slate-300">Full Name</span>
                <input
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="mt-1.5 w-full bg-[#090d16] border border-slate-700/80 focus:border-teal-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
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
                  placeholder="Optional"
                  className="mt-1.5 w-full bg-[#090d16] border border-slate-700/80 focus:border-teal-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none tabular-nums"
                />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <label className="block">
                <span className="text-xs font-medium text-slate-300">Country</span>
                <input
                  type="text"
                  value={country}
                  onChange={(e) => setCountry(e.target.value)}
                  placeholder="India"
                  className="mt-1.5 w-full bg-[#090d16] border border-slate-700/80 focus:border-teal-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
                />
              </label>

              <label className="block">
                <span className="text-xs font-medium text-slate-300">Preferred Market</span>
                <select
                  value={preferredMarket}
                  onChange={(e) => setPreferredMarket(e.target.value)}
                  className="mt-1.5 w-full bg-[#090d16] border border-slate-700/80 focus:border-teal-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
                >
                  <option value="ALL">India &amp; Global</option>
                  <option value="INDIA">India (NSE / BSE)</option>
                  <option value="GLOBAL">US &amp; Global</option>
                </select>
              </label>

              <label className="block">
                <span className="text-xs font-medium text-slate-300">Display Currency</span>
                <select
                  value={preferredCurrency}
                  onChange={(e) => setPreferredCurrency(e.target.value)}
                  className="mt-1.5 w-full bg-[#090d16] border border-slate-700/80 focus:border-teal-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
                >
                  <option value="INR">INR (₹)</option>
                  <option value="USD">USD ($)</option>
                </select>
              </label>
            </div>

            <label className="block">
              <span className="text-xs font-medium text-slate-300">Bio / Trading Focus</span>
              <textarea
                rows={3}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Describe your research focus, asset classes, or investment horizon..."
                className="mt-1.5 w-full bg-[#090d16] border border-slate-700/80 focus:border-teal-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
              />
            </label>

            <div className="pt-1 flex justify-end">
              <button
                type="submit"
                disabled={savingProfile}
                className="px-5 py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
              >
                {savingProfile ? 'Saving Changes...' : 'Save Account Profile'}
              </button>
            </div>
          </form>
        </TerminalPanel>

        {/* Password & Access Security */}
        <TerminalPanel
          className="lg:col-span-5"
          title="Password & Sign-In Security"
          subtitle={user.hasPassword ? 'Update your account password' : 'Set a password for direct email login'}
          rightControls={<KeyRound className="w-4 h-4 text-sky-400" />}
        >
          <form onSubmit={handlePasswordSubmit} className="space-y-4">
            {passwordMsg && (
              <div
                className={`px-3.5 py-2.5 rounded-lg border text-xs ${
                  passwordMsg.type === 'ok'
                    ? 'bg-emerald-950/40 border-emerald-700/60 text-emerald-200'
                    : 'bg-red-950/40 border-red-700/60 text-red-200'
                }`}
              >
                {passwordMsg.text}
              </div>
            )}

            {user.hasPassword && (
              <label className="block">
                <span className="text-xs font-medium text-slate-300">Current Password</span>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="mt-1.5 w-full bg-[#090d16] border border-slate-700/80 focus:border-teal-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
                />
              </label>
            )}

            <label className="block">
              <span className="text-xs font-medium text-slate-300">New Password (min. 8 chars)</span>
              <input
                type="password"
                required
                minLength={8}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="mt-1.5 w-full bg-[#090d16] border border-slate-700/80 focus:border-teal-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
              />
            </label>

            <label className="block">
              <span className="text-xs font-medium text-slate-300">Confirm New Password</span>
              <input
                type="password"
                required
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="mt-1.5 w-full bg-[#090d16] border border-slate-700/80 focus:border-teal-500 rounded-lg px-3 py-2 text-sm text-white focus:outline-none"
              />
            </label>

            <div className="pt-1 flex items-center justify-between gap-3">
              <span className="text-[11px] text-slate-500 flex items-center gap-1.5">
                <Shield className="w-3.5 h-3.5 text-teal-400" />
                Salted scrypt hashing
              </span>
              <button
                type="submit"
                disabled={savingPassword}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 disabled:opacity-50 text-white text-xs font-semibold rounded-lg transition-colors"
              >
                {savingPassword
                  ? 'Updating...'
                  : user.hasPassword
                  ? 'Update Password'
                  : 'Set Password'}
              </button>
            </div>
          </form>
        </TerminalPanel>
      </div>
    </div>
  );
};
