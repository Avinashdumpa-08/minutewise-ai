import { useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
  type User,
} from 'firebase/auth';
import { ArrowLeft, CheckCircle2, Eye, EyeOff, Loader2, MailCheck } from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';

type AuthMode = 'signin' | 'signup' | 'forgot';

interface AuthScreenProps {
  onSignedIn: (user: User) => void;
}

function getAuthErrorCode(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'code' in err) {
    return String((err as { code: unknown }).code);
  }
  return '';
}

function isTransientAuthTimeout(err: unknown): boolean {
  const code = getAuthErrorCode(err);
  const message = err instanceof Error ? err.message : String(err);
  return (
    code === 'auth/internal-error' &&
    /DB_TIMEOUT|TIMEOUT|DEADLINE_EXCEEDED/i.test(message)
  );
}

async function sendVerificationWithRetry(user: User): Promise<void> {
  try {
    await sendEmailVerification(user);
  } catch (err) {
    if (!isTransientAuthTimeout(err)) {
      throw err;
    }
    await new Promise((resolve) => window.setTimeout(resolve, 1500));
    await sendEmailVerification(user);
  }
}

function formatAuthError(err: unknown, mode: AuthMode): string {
  const code = getAuthErrorCode(err);
  switch (code) {
    case 'auth/internal-error':
      if (isTransientAuthTimeout(err)) {
        return 'Firebase email service timed out briefly (DB_TIMEOUT). Please wait 15–30 seconds and try again, or sign out and use Continue with Google for instant verified access.';
      }
      return 'Authentication service hit a temporary error. Please wait a moment and try again.';
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not enabled in Firebase Authentication yet. Enable it in Firebase Console → Authentication → Sign-in method, or use Continue with Google below.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return mode === 'forgot'
        ? 'If an account exists for that email, a password reset link has been sent.'
        : 'Invalid email or password. Please check your details or reset your password.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/email-already-in-use':
      return 'An account already exists with this email address. Try signing in or using Forgot password.';
    case 'auth/account-exists-with-different-credential':
      return 'An account already exists with this email using a different sign-in method. Try signing in with your original method.';
    case 'auth/weak-password':
      return 'Please choose a stronger password (at least 6 characters).';
    case 'auth/too-many-requests':
      return 'Too many attempts. Please wait a few minutes before trying again.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in popup was closed before completing.';
    case 'auth/popup-blocked':
      return 'Your browser blocked the sign-in popup. Please allow popups for this site and try again.';
    case 'auth/network-request-failed':
      return 'Network error. Please check your internet connection and try again.';
    case 'auth/user-disabled':
      return 'This account has been disabled. Please contact your administrator.';
    default:
      return err instanceof Error
        ? err.message
        : 'Authentication failed. Please try again.';
  }
}

export function AuthScreen({ onSignedIn }: AuthScreenProps) {
  const [mode, setMode] = useState<AuthMode>('signin');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  const [error, setError] = useState('');
  const [resetSentTo, setResetSentTo] = useState('');

  const switchMode = (nextMode: AuthMode) => {
    setMode(nextMode);
    setError('');
    setResetSentTo('');
    setShowPassword(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setResetSentTo('');

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    if (mode === 'forgot') {
      setSubmitting(true);
      try {
        await sendPasswordResetEmail(auth, trimmedEmail);
        setResetSentTo(trimmedEmail);
      } catch (err) {
        const code = getAuthErrorCode(err);
        if (code === 'auth/user-not-found') {
          setResetSentTo(trimmedEmail);
        } else {
          setError(formatAuthError(err, 'forgot'));
        }
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (!password) {
      setError('Please enter your password.');
      return;
    }

    if (mode === 'signup') {
      const trimmedName = fullName.trim();
      if (!trimmedName) {
        setError('Please enter your full name.');
        return;
      }
      if (password.length < 6) {
        setError('Password must be at least 6 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.');
        return;
      }

      setSubmitting(true);
      try {
        const cred = await createUserWithEmailAndPassword(auth, trimmedEmail, password);
        await updateProfile(cred.user, { displayName: trimmedName.slice(0, 120) });
        try {
          await sendVerificationWithRetry(cred.user);
        } catch {
          // Non-fatal: the verify screen provides a resend button.
        }
        onSignedIn(cred.user);
      } catch (err) {
        setError(formatAuthError(err, 'signup'));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Sign in
    setSubmitting(true);
    try {
      const cred = await signInWithEmailAndPassword(auth, trimmedEmail, password);
      onSignedIn(cred.user);
    } catch (err) {
      setError(formatAuthError(err, 'signin'));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setGoogleBusy(true);
    setError('');
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      onSignedIn(cred.user);
    } catch (err) {
      setError(formatAuthError(err, 'signin'));
    } finally {
      setGoogleBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      <header className="h-16 bg-white border-b border-[#E2E8F0] px-6 lg:px-10 flex items-center justify-between gap-6">
        <span className="text-lg font-bold tracking-tight text-[#1E3A8A] whitespace-nowrap shrink-0">
          MINUTEWISE AI
        </span>
        <div className="flex items-center gap-3 text-sm">
          {mode !== 'signin' ? (
            <button
              type="button"
              onClick={() => switchMode('signin')}
              className="px-4 py-2 font-medium rounded-lg text-[#1E3A8A] hover:bg-[#EFF6FF] transition-colors whitespace-nowrap cursor-pointer"
            >
              Sign in
            </button>
          ) : (
            <button
              type="button"
              onClick={() => switchMode('signup')}
              className="px-4 py-2 font-medium rounded-lg border border-[#CBD5E1] text-[#334155] bg-white hover:bg-[#F8FAFC] transition-colors whitespace-nowrap cursor-pointer"
            >
              Create account
            </button>
          )}
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-10 lg:py-14">
        <div className="max-w-5xl w-full grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
          {/* Left overview column */}
          <div className="lg:col-span-6 space-y-6 order-2 lg:order-1">
            <div className="space-y-3">
              <h1 className="text-3xl lg:text-4xl font-bold text-[#0F172A] tracking-tight leading-tight text-balance">
                Clear transcripts, summaries, and action items from every meeting
              </h1>
              <p className="text-sm lg:text-base text-[#475569] leading-relaxed max-w-lg">
                Sign in with your email and password or Google account to access your dashboard,
                transcribe audio, summarize meeting notes, and export polished reports.
              </p>
            </div>

            <div className="bg-white border border-[#E2E8F0] rounded-xl divide-y divide-[#E2E8F0]">
              <div className="p-4">
                <h2 className="text-sm font-semibold text-[#1E3A8A]">Audio Transcription</h2>
                <p className="text-xs lg:text-sm text-[#475569] mt-0.5">
                  MP3, WAV, M4A, MP4, and WEBM up to 20 MB plus live microphone recording.
                </p>
              </div>
              <div className="p-4">
                <h2 className="text-sm font-semibold text-[#1E3A8A]">Text Summarization</h2>
                <p className="text-xs lg:text-sm text-[#475569] mt-0.5">
                  Paste notes or import .txt / .md files to extract decisions and action items.
                </p>
              </div>
              <div className="p-4">
                <h2 className="text-sm font-semibold text-[#1E3A8A]">Dashboard &amp; History</h2>
                <p className="text-xs lg:text-sm text-[#475569] mt-0.5">
                  Track open tasks, language metrics, recaps, grounded Q&amp;A, and exports.
                </p>
              </div>
            </div>
          </div>

          {/* Right auth card */}
          <div className="lg:col-span-6 order-1 lg:order-2">
            <div className="bg-white border border-[#E2E8F0] rounded-2xl shadow-sm p-6 sm:p-8 max-w-md w-full mx-auto space-y-6">
              {mode === 'forgot' ? (
                <div className="space-y-2">
                  <button
                    type="button"
                    onClick={() => switchMode('signin')}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] cursor-pointer"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    Back to sign in
                  </button>
                  <h2 className="text-xl font-semibold text-[#0F172A] tracking-tight">
                    Reset your password
                  </h2>
                  <p className="text-sm text-[#64748B]">
                    Enter the email address for your account and we&apos;ll send you a reset link.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <h2 className="text-xl font-semibold text-[#0F172A] tracking-tight">
                      {mode === 'signin' ? 'Sign in to MinuteWise AI' : 'Create your account'}
                    </h2>
                    <p className="text-sm text-[#64748B]">
                      {mode === 'signin'
                        ? 'Enter your email and password to open your dashboard.'
                        : 'Set up your profile to start summarizing meetings.'}
                    </p>
                  </div>

                  <div className="grid grid-cols-2 p-1 bg-[#F1F5F9] rounded-lg">
                    <button
                      type="button"
                      onClick={() => switchMode('signin')}
                      className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                        mode === 'signin'
                          ? 'bg-white text-[#1E3A8A] shadow-sm'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      Sign in
                    </button>
                    <button
                      type="button"
                      onClick={() => switchMode('signup')}
                      className={`py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                        mode === 'signup'
                          ? 'bg-white text-[#1E3A8A] shadow-sm'
                          : 'text-[#475569] hover:text-[#0F172A]'
                      }`}
                    >
                      Create account
                    </button>
                  </div>
                </div>
              )}

              {error && (
                <div className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-4 py-3 leading-relaxed">
                  {error}
                </div>
              )}

              {resetSentTo && mode === 'forgot' && (
                <div className="flex items-start gap-2.5 text-sm text-[#1E3A8A] bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg px-4 py-3 leading-relaxed">
                  <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-[#1D4ED8]" />
                  <span>
                    If an account exists for <strong>{resetSentTo}</strong>, a password reset link
                    has been sent. Check your inbox and spam folder.
                  </span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                {mode === 'signup' && (
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-[#334155]">Full name</span>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      autoComplete="name"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Alex Rivera"
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                    />
                  </label>
                )}

                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-[#334155]">Email address</span>
                  <input
                    type="email"
                    required
                    maxLength={254}
                    autoComplete="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                  />
                </label>

                {mode !== 'forgot' && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="auth-password" className="text-xs font-medium text-[#334155]">
                        Password
                      </label>
                      {mode === 'signin' && (
                        <button
                          type="button"
                          onClick={() => switchMode('forgot')}
                          className="text-xs font-medium text-[#1D4ED8] hover:text-[#1E40AF] cursor-pointer"
                        >
                          Forgot password?
                        </button>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        id="auth-password"
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={mode === 'signup' ? 6 : undefined}
                        autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={
                          mode === 'signin' ? 'Enter your password' : 'At least 6 characters'
                        }
                        className="w-full pl-3.5 pr-10 py-2.5 text-sm rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                      />
                      <button
                        type="button"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        onClick={() => setShowPassword((prev) => !prev)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-[#334155] p-1 cursor-pointer"
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                )}

                {mode === 'signup' && (
                  <label className="block space-y-1.5">
                    <span className="text-xs font-medium text-[#334155]">Confirm password</span>
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      autoComplete="new-password"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter your password"
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] focus:outline-none focus:ring-2 focus:ring-[#1D4ED8]"
                    />
                  </label>
                )}

                <button
                  type="submit"
                  disabled={submitting || googleBusy}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors cursor-pointer disabled:opacity-60"
                >
                  {submitting && <Loader2 className="w-4 h-4 animate-spin" />}
                  {mode === 'signin'
                    ? 'Sign in'
                    : mode === 'signup'
                      ? 'Create account'
                      : 'Send reset link'}
                </button>
              </form>

              {mode !== 'forgot' && (
                <>
                  <div className="relative flex items-center py-0.5">
                    <div className="flex-grow border-t border-[#E2E8F0]" />
                    <span className="mx-3 text-xs text-[#64748B] shrink-0">or</span>
                    <div className="flex-grow border-t border-[#E2E8F0]" />
                  </div>

                  <button
                    type="button"
                    disabled={googleBusy || submitting}
                    onClick={() => void handleGoogleSignIn()}
                    className="w-full inline-flex items-center justify-center gap-2.5 px-4 py-2.5 text-sm font-medium rounded-lg border border-[#CBD5E1] bg-white text-[#0F172A] hover:bg-[#F8FAFC] transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {googleBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin text-[#1D4ED8]" />
                    ) : (
                      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                        <path
                          fill="#4285F4"
                          d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                        />
                        <path
                          fill="#34A853"
                          d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                        />
                        <path
                          fill="#FBBC05"
                          d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"
                        />
                        <path
                          fill="#EA4335"
                          d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                        />
                      </svg>
                    )}
                    Continue with Google
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

interface VerifyEmailScreenProps {
  user: User;
  onRefreshVerified: () => Promise<boolean>;
  onSignOut: () => Promise<void>;
}

export function VerifyEmailScreen({
  user,
  onRefreshVerified,
  onSignOut,
}: VerifyEmailScreenProps) {
  const [checking, setChecking] = useState(false);
  const [sending, setSending] = useState(false);
  const [cooldown, setCooldown] = useState(0);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setInterval(() => {
      setCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldown]);

  const handleCheck = async () => {
    setChecking(true);
    setError('');
    setNotice('');
    try {
      const verified = await onRefreshVerified();
      if (!verified) {
        setNotice(
          'Your email is not verified yet. Open the verification link sent to your inbox (and Spam folder), then try again.',
        );
      }
    } catch (err) {
      setError(formatAuthError(err, 'signin'));
    } finally {
      setChecking(false);
    }
  };

  const handleResend = async () => {
    if (cooldown > 0) return;
    setSending(true);
    setError('');
    setNotice('');
    try {
      await sendVerificationWithRetry(user);
      setCooldown(30);
      setNotice(`Verification email sent to ${user.email}. Check your inbox and spam folder.`);
    } catch (err) {
      setError(formatAuthError(err, 'signin'));
      setCooldown(10);
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] flex flex-col">
      <header className="h-16 bg-white border-b border-[#E2E8F0] px-6 lg:px-10 flex items-center justify-between">
        <span className="text-lg font-bold tracking-tight text-[#1E3A8A]">MINUTEWISE AI</span>
        <button
          type="button"
          onClick={() => void onSignOut()}
          className="px-4 py-2 text-xs font-medium rounded-lg border border-[#CBD5E1] text-[#334155] bg-white hover:bg-[#F8FAFC] cursor-pointer"
        >
          Sign out
        </button>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="bg-white border border-[#E2E8F0] rounded-2xl shadow-sm p-8 max-w-md w-full space-y-5 text-center">
          <div className="w-12 h-12 rounded-full bg-[#EFF6FF] text-[#1D4ED8] flex items-center justify-center mx-auto">
            <MailCheck className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-xl font-semibold text-[#0F172A]">Verify your email</h1>
            <p className="text-sm text-[#64748B] leading-relaxed">
              We sent a verification link to <strong className="text-[#0F172A]">{user.email}</strong>.
              Please verify your email address before opening your workspace.
            </p>
          </div>

          {error && (
            <div className="text-sm text-[#B91C1C] bg-[#FEF2F2] border border-[#FECACA] rounded-lg px-4 py-2.5 text-left">
              {error}
            </div>
          )}

          {notice && (
            <div className="text-sm text-[#1E3A8A] bg-[#EFF6FF] border border-[#BFDBFE] rounded-lg px-4 py-2.5 text-left">
              {notice}
            </div>
          )}

          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              disabled={checking}
              onClick={() => void handleCheck()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-lg bg-[#1D4ED8] text-white hover:bg-[#1E40AF] transition-colors cursor-pointer disabled:opacity-60"
            >
              {checking && <Loader2 className="w-4 h-4 animate-spin" />}
              I&apos;ve verified my email
            </button>
            <button
              type="button"
              disabled={sending || cooldown > 0}
              onClick={() => void handleResend()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg border border-[#CBD5E1] text-[#334155] bg-white hover:bg-[#F8FAFC] transition-colors cursor-pointer disabled:opacity-60"
            >
              {sending && <Loader2 className="w-4 h-4 animate-spin" />}
              {sending
                ? 'Sending...'
                : cooldown > 0
                  ? `Resend available in ${cooldown}s`
                  : 'Resend verification email'}
            </button>
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="w-full py-2 text-xs font-medium text-[#1D4ED8] hover:underline cursor-pointer"
            >
              Use another account or Continue with Google
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
