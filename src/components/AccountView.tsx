import { useEffect, useState } from 'react';
import { sendPasswordResetEmail, type User } from 'firebase/auth';
import { Check, KeyRound, Loader2, LogOut } from 'lucide-react';
import { auth } from '../lib/firebase';
import { OUTPUT_LANGUAGES, type OutputLanguage } from '../types';

interface AccountViewProps {
  user: User;
  displayName: string;
  preferredOutputLanguage: OutputLanguage;
  meetingCount: number;
  onSavePreferences: (patch: {
    displayName: string;
    preferredOutputLanguage: OutputLanguage;
  }) => Promise<void>;
  onSignOut: () => Promise<void>;
}

export function AccountView({
  user,
  displayName,
  preferredOutputLanguage,
  meetingCount,
  onSavePreferences,
  onSignOut,
}: AccountViewProps) {
  const [nameDraft, setNameDraft] = useState(displayName);
  const [langDraft, setLangDraft] = useState<OutputLanguage>(preferredOutputLanguage);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [error, setError] = useState('');
  const [resetSending, setResetSending] = useState(false);
  const [resetNotice, setResetNotice] = useState('');
  const [resetError, setResetError] = useState('');

  const hasPasswordProvider = user.providerData.some((p) => p.providerId === 'password');
  const hasGoogleProvider = user.providerData.some((p) => p.providerId === 'google.com');

  useEffect(() => {
    setNameDraft(displayName);
    setLangDraft(preferredOutputLanguage);
  }, [displayName, preferredOutputLanguage]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = nameDraft.trim();
    if (!trimmed) {
      setError('Display name cannot be empty.');
      return;
    }
    setSaving(true);
    setError('');
    setSavedNotice(false);
    try {
      await onSavePreferences({
        displayName: trimmed.slice(0, 120),
        preferredOutputLanguage: langDraft,
      });
      setSavedNotice(true);
      window.setTimeout(() => setSavedNotice(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update preferences.');
    } finally {
      setSaving(false);
    }
  };

  const handleSendPasswordReset = async () => {
    if (!user.email) return;
    setResetSending(true);
    setResetError('');
    setResetNotice('');
    try {
      await sendPasswordResetEmail(auth, user.email);
      setResetNotice(`Password reset link sent to ${user.email}.`);
    } catch (err) {
      setResetError(
        err instanceof Error ? err.message : 'Could not send password reset email.',
      );
    } finally {
      setResetSending(false);
    }
  };

  const initials = (displayName || user.email || 'M')
    .trim()
    .slice(0, 1)
    .toUpperCase();

  const accountLabel = hasGoogleProvider
    ? user.emailVerified
      ? 'Verified Google account'
      : 'Google account'
    : user.emailVerified
      ? 'Verified email account'
      : 'Email verification pending';

  return (
    <div className="space-y-6 max-w-2xl">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold text-[#0F172A] tracking-tight">
          Account &amp; Preferences
        </h1>
        <p className="text-sm text-[#64748B]">
          Manage your profile details, default summary language, and sign-in session.
        </p>
      </div>

      {/* Identity Overview */}
      <div className="bg-white border border-[#E2E8F0] rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-4 min-w-0">
          {user.photoURL ? (
            <img
              src={user.photoURL}
              alt={displayName || 'User avatar'}
              referrerPolicy="no-referrer"
              className="w-12 h-12 rounded-full object-cover border border-[#E2E8F0] shrink-0"
            />
          ) : (
            <div className="w-12 h-12 rounded-full bg-[#1E3A8A] text-white flex items-center justify-center text-lg font-semibold shrink-0">
              {initials}
            </div>
          )}
          <div className="min-w-0">
            <p className="text-base font-semibold text-[#0F172A] truncate">
              {displayName || 'MinuteWise User'}
            </p>
            <p className="text-sm text-[#64748B] truncate">{user.email}</p>
            <p className="text-xs text-[#64748B] mt-0.5 tabular-nums">
              {accountLabel} · {meetingCount} saved {meetingCount === 1 ? 'meeting' : 'meetings'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void onSignOut()}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg border border-[#CBD5E1] text-[#334155] bg-white hover:bg-[#F8FAFC] transition-colors shrink-0 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sign out
        </button>
      </div>

      {/* Preferences Form */}
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-5"
      >
        <h2 className="text-base font-semibold text-[#0F172A]">Workspace Preferences</h2>

        {error && (
          <div className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-4 py-3">
            {error}
          </div>
        )}

        {savedNotice && (
          <div className="inline-flex items-center gap-2 text-sm text-[#1E3A8A] bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg px-4 py-2.5">
            <Check className="w-4 h-4" />
            Preferences saved to your account.
          </div>
        )}

        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-[#334155]">Display Name</span>
          <input
            type="text"
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            maxLength={120}
            className="w-full px-3.5 py-2 text-sm rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
          />
        </label>

        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-[#334155]">Default Summary Language</span>
          <select
            value={langDraft}
            onChange={(e) => setLangDraft(e.target.value as OutputLanguage)}
            className="w-full px-3.5 py-2 text-sm rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
          >
            {OUTPUT_LANGUAGES.map((lang) => (
              <option key={lang} value={lang}>
                {lang}
              </option>
            ))}
          </select>
        </label>

        <div className="pt-1 flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors cursor-pointer disabled:opacity-60"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            Save preferences
          </button>
        </div>
      </form>

      {hasPasswordProvider && user.email && (
        <div className="bg-white border border-[#E2E8F0] rounded-xl p-6 space-y-4">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              <h2 className="text-base font-semibold text-[#0F172A]">Password &amp; Security</h2>
              <p className="text-sm text-[#64748B]">
                Send a password reset link to <strong className="text-[#334155]">{user.email}</strong>.
              </p>
            </div>
            <KeyRound className="w-5 h-5 text-[#64748B] shrink-0 mt-0.5" />
          </div>

          {resetError && (
            <div className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-4 py-2.5">
              {resetError}
            </div>
          )}

          {resetNotice && (
            <div className="inline-flex items-center gap-2 text-sm text-[#1E3A8A] bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg px-4 py-2.5">
              <Check className="w-4 h-4 shrink-0" />
              {resetNotice}
            </div>
          )}

          <div>
            <button
              type="button"
              disabled={resetSending}
              onClick={() => void handleSendPasswordReset()}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg border border-[#CBD5E1] text-[#1E3A8A] bg-white hover:bg-[#EFF6FF] transition-colors cursor-pointer disabled:opacity-60"
            >
              {resetSending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Send password reset email
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
