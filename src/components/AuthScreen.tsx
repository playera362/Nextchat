import { useState, type FormEvent } from 'react';
import {
  Eye,
  EyeOff,
  Lock,
  Mail,
  MessageSquare,
  User,
  ArrowRight,
  CheckCircle2,
  AlertCircle,
  X,
  WifiOff,
} from 'lucide-react';
import {
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile,
} from 'firebase/auth';
import { auth, googleProvider } from '../firebase';
import { ensureUserProfile, setPendingSignupName } from '../services/firebaseChatService';
import type { AuthUser } from '../types';
import { cacheOnlineAccount } from '../utils/offlineStore';

interface AuthScreenProps {
  onAuthenticated: (user: AuthUser) => void;
  onCancel?: () => void;
  isAddingAccount?: boolean;
}

function mapFirebaseAuthError(err: unknown): string {
  const code = (err as { code?: string })?.code || '';
  switch (code) {
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not yet enabled in your Firebase Console (Authentication → Sign-in method → Email/Password → Enable), or use "Continue with Google" below.';
    case 'auth/email-already-in-use':
      return 'An account with this email already exists. Switch to Sign In instead.';
    case 'auth/invalid-email':
      return 'Please enter a valid email address.';
    case 'auth/weak-password':
      return 'Password must be at least 6 characters long.';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Please check your credentials and try again.';
    case 'auth/popup-closed-by-user':
      return 'Google Sign-In window was closed before completing login.';
    case 'auth/popup-blocked':
      return 'Popup was blocked by your browser. Allow popups or sign in with Email & Password.';
    case 'auth/unauthorized-domain':
      return 'This domain is not yet authorized in Firebase Console → Authentication → Settings → Authorized domains.';
    case 'auth/network-request-failed':
      return 'Network error while reaching Firebase. Check your internet or Wi-Fi connection.';
    default:
      return err instanceof Error ? err.message : 'Authentication failed. Please try again.';
  }
}

export function AuthScreen({ onAuthenticated, onCancel, isAddingAccount = false }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>(isAddingAccount ? 'login' : 'register');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const passwordsMatch = password.length > 0 && password === confirmPassword;

  async function handleGoogleSignIn() {
    setError(null);
    setGoogleLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const profile = await ensureUserProfile(cred.user);
      await cacheOnlineAccount(profile);
      onAuthenticated(profile);
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setGoogleLoading(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    if (mode === 'register') {
      if (name.trim().length < 2) {
        setError('Please enter your full name (at least 2 characters).');
        return;
      }
      if (password.length < 6) {
        setError('Password must be at least 6 characters long.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Password and Re-password do not match.');
        return;
      }
    }

    setLoading(true);
    try {
      if (mode === 'register') {
        setPendingSignupName(email.trim(), name.trim());
        const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
        await updateProfile(cred.user, { displayName: name.trim() }).catch(() => {});
        const profile = await ensureUserProfile(cred.user, name.trim());
        await cacheOnlineAccount(profile, password);
        onAuthenticated(profile);
      } else {
        const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
        const profile = await ensureUserProfile(cred.user);
        await cacheOnlineAccount(profile, password);
        onAuthenticated(profile);
      }
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="h-dvh w-full bg-[#F0F2F5] dark:bg-[#0B141A] overflow-y-auto touch-pan-y overscroll-y-contain p-4 lg:p-8">
      <div className="min-h-full flex items-center justify-center">
        <div className="w-full max-w-5xl bg-white dark:bg-[#111B21] rounded-2xl border border-black/8 dark:border-white/10 shadow-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12">
          {/* Left Showcase Column */}
          <div className="lg:col-span-6 relative flex flex-col justify-between bg-[#F8F9FA] dark:bg-[#182229] p-6 sm:p-8 lg:p-10 border-b lg:border-b-0 lg:border-r border-black/8 dark:border-white/10">
            <div>
              <div className="flex items-center gap-3 mb-6">
                <div className="w-10 h-10 rounded-xl bg-[#008069] flex items-center justify-center text-white shadow-sm">
                  <MessageSquare className="w-5 h-5" />
                </div>
                <span className="text-xl font-bold tracking-tight text-[#111B21] dark:text-[#E9EDEF]">
                  NexChat
                </span>
              </div>

              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[#111B21] dark:text-[#E9EDEF] mb-3 text-balance">
                {isAddingAccount
                  ? 'Switch to another Firebase account'
                  : 'Real-time cloud messaging, audio & video calls, and unlimited files'}
              </h1>
              <p className="text-sm sm:text-base text-[#54656F] dark:text-[#8696A0] leading-relaxed mb-6">
                Sign up with Name, Email &amp; Password or Google to get a permanent NexChat UID.
                Your account, contacts, and chats stay synced anywhere across Wi-Fi and mobile data.
              </p>
            </div>

            <div className="relative rounded-xl overflow-hidden border border-black/8 dark:border-white/10 aspect-video bg-[#EFEAE2] dark:bg-[#202C33]">
              <img
                src="/src/assets/images/welcome_chat_hero_1796455665435.jpg"
                alt="Modern emerald architectural glass wave visual"
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            </div>

            <div className="mt-6 grid grid-cols-1 sm:grid-cols-3 gap-4 pt-5 border-t border-black/8 dark:border-white/10">
              <div>
                <p className="text-xs font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                  Cloud Account &amp; UID
                </p>
                <p className="text-xs text-[#667781] dark:text-[#8696A0] mt-0.5">
                  Reinstall anytime and log right back into your chats
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                  Voice &amp; Video Calls
                </p>
                <p className="text-xs text-[#667781] dark:text-[#8696A0] mt-0.5">
                  Crystal clear WebRTC calls over internet and Wi-Fi
                </p>
              </div>
              <div>
                <p className="text-xs font-semibold text-[#111B21] dark:text-[#E9EDEF]">
                  Any File Size + Vault
                </p>
                <p className="text-xs text-[#667781] dark:text-[#8696A0] mt-0.5">
                  Send MB/GB files &amp; save directly to device folders
                </p>
              </div>
            </div>
          </div>

          {/* Right Form Column */}
          <div className="lg:col-span-6 p-6 sm:p-8 lg:p-10 flex flex-col justify-center relative">
            {onCancel && (
              <button
                type="button"
                onClick={onCancel}
                aria-label="Close"
                className="absolute top-4 right-4 min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-[#54656F] dark:text-[#8696A0] hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            )}

            {/* Google Quick Sign-In */}
            <button
              type="button"
              onClick={() => void handleGoogleSignIn()}
              disabled={googleLoading || loading}
              className="w-full h-11 mb-5 rounded-xl bg-white dark:bg-[#202C33] hover:bg-[#F8F9FA] dark:hover:bg-[#2A3942] border border-black/12 dark:border-white/12 text-[#111B21] dark:text-[#E9EDEF] font-semibold text-sm flex items-center justify-center gap-2.5 transition-all cursor-pointer shadow-xs disabled:opacity-60"
            >
              <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="#4285F4"
                  d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                />
                <path
                  fill="#34A853"
                  d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                />
                <path
                  fill="#EA4335"
                  d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                />
              </svg>
              <span>{googleLoading ? 'Connecting with Google...' : 'Continue with Google'}</span>
            </button>

            <div className="relative flex items-center justify-center mb-5">
              <div className="w-full border-t border-black/10 dark:border-white/10" />
              <span className="px-3 bg-white dark:bg-[#111B21] text-[11px] font-medium uppercase tracking-wider text-[#667781] dark:text-[#8696A0]">
                or email
              </span>
              <div className="w-full border-t border-black/10 dark:border-white/10" />
            </div>

            {/* Segmented Switch */}
            <div className="grid grid-cols-2 gap-1 p-1 bg-[#F0F2F5] dark:bg-[#202C33] rounded-xl mb-5">
              <button
                type="button"
                onClick={() => {
                  setMode('register');
                  setError(null);
                }}
                className={`py-2.5 px-3 text-sm font-semibold rounded-lg transition-all whitespace-nowrap ${
                  mode === 'register'
                    ? 'bg-white dark:bg-[#111B21] text-[#111B21] dark:text-[#E9EDEF] shadow-sm'
                    : 'text-[#54656F] dark:text-[#8696A0] hover:text-[#111B21] dark:hover:text-[#E9EDEF]'
                }`}
              >
                Create Account
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError(null);
                }}
                className={`py-2.5 px-3 text-sm font-semibold rounded-lg transition-all whitespace-nowrap ${
                  mode === 'login'
                    ? 'bg-white dark:bg-[#111B21] text-[#111B21] dark:text-[#E9EDEF] shadow-sm'
                    : 'text-[#54656F] dark:text-[#8696A0] hover:text-[#111B21] dark:hover:text-[#E9EDEF]'
                }`}
              >
                Sign In
              </button>
            </div>

            <div className="mb-4">
              <h2 className="text-xl font-bold text-[#111B21] dark:text-[#E9EDEF]">
                {mode === 'register' ? 'Create New Account' : 'Sign In to Existing Account'}
              </h2>
              <p className="text-sm text-[#667781] dark:text-[#8696A0] mt-1">
                {mode === 'register'
                  ? 'Fill in your details below to generate your unique NexChat UID.'
                  : 'Enter your email and password to restore your chats and contacts.'}
              </p>
              {typeof navigator !== 'undefined' && !navigator.onLine && (
                <p className="mt-2 inline-flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                  <WifiOff className="w-3.5 h-3.5" />
                  <span>No internet connection — connect to Wi-Fi or Mobile Data to sign in</span>
                </p>
              )}
            </div>

            {error && (
              <div
                role="alert"
                className="mb-4 flex items-start gap-2.5 p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 text-sm"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'register' && (
                <div>
                  <label
                    htmlFor="auth-name"
                    className="block text-xs font-semibold text-[#54656F] dark:text-[#8696A0] mb-1.5"
                  >
                    Full Name
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-[#667781] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="auth-name"
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Ahsaan Feroz"
                      className="w-full h-11 pl-10 pr-4 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] text-sm text-[#111B21] dark:text-[#E9EDEF] placeholder:text-[#667781] border border-transparent focus:border-[#00A884] focus:bg-white dark:focus:bg-[#111B21] focus:outline-none transition-colors"
                    />
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="auth-email"
                  className="block text-xs font-semibold text-[#54656F] dark:text-[#8696A0] mb-1.5"
                >
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-[#667781] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full h-11 pl-10 pr-4 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] text-sm text-[#111B21] dark:text-[#E9EDEF] placeholder:text-[#667781] border border-transparent focus:border-[#00A884] focus:bg-white dark:focus:bg-[#111B21] focus:outline-none transition-colors"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="auth-password"
                  className="block text-xs font-semibold text-[#54656F] dark:text-[#8696A0] mb-1.5"
                >
                  Password
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-[#667781] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="At least 6 characters"
                    className="w-full h-11 pl-10 pr-11 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] text-sm text-[#111B21] dark:text-[#E9EDEF] placeholder:text-[#667781] border border-transparent focus:border-[#00A884] focus:bg-white dark:focus:bg-[#111B21] focus:outline-none transition-colors"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-lg text-[#667781] hover:text-[#111B21] dark:hover:text-[#E9EDEF]"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {mode === 'register' && (
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label
                      htmlFor="auth-confirm-password"
                      className="block text-xs font-semibold text-[#54656F] dark:text-[#8696A0]"
                    >
                      Re-password (Confirm Password)
                    </label>
                    {confirmPassword.length > 0 && (
                      <span
                        className={`text-xs font-medium flex items-center gap-1 ${
                          passwordsMatch
                            ? 'text-[#008069] dark:text-[#00A884]'
                            : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {passwordsMatch ? (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" /> Matches
                          </>
                        ) : (
                          'Does not match'
                        )}
                      </span>
                    )}
                  </div>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#667781] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="auth-confirm-password"
                      type={showConfirm ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                      placeholder="Re-enter your password"
                      className="w-full h-11 pl-10 pr-11 rounded-xl bg-[#F0F2F5] dark:bg-[#202C33] text-sm text-[#111B21] dark:text-[#E9EDEF] placeholder:text-[#667781] border border-transparent focus:border-[#00A884] focus:bg-white dark:focus:bg-[#111B21] focus:outline-none transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowConfirm((v) => !v)}
                      aria-label={showConfirm ? 'Hide re-password' : 'Show re-password'}
                      className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 flex items-center justify-center rounded-lg text-[#667781] hover:text-[#111B21] dark:hover:text-[#E9EDEF]"
                    >
                      {showConfirm ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={loading || googleLoading}
                className="w-full h-11 mt-2 rounded-xl bg-[#008069] hover:bg-[#016B57] active:scale-[0.99] disabled:opacity-60 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer shadow-sm"
              >
                <span>
                  {loading
                    ? mode === 'register'
                      ? 'Creating Account...'
                      : 'Signing In...'
                    : mode === 'register'
                      ? 'Create Account & Get UID'
                      : 'Sign In to Account'}
                </span>
                {!loading && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
