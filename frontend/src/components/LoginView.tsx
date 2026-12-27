import { useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import { Eye, EyeOff, Loader2, Lock, User } from 'lucide-react';
import { apiRequest, setAuthToken } from '../api/client';
import type { AuthUser } from '../shared/types';
import {
  PhysicsLoginBackground,
  type ParticleBurstEvent,
} from './PhysicsLoginBackground';

interface LoginViewProps {
  theme?: 'dark' | 'light';
  onAuthenticated: (user: AuthUser) => void;
}

export function LoginView({
  onAuthenticated,
  theme = 'dark',
}: LoginViewProps) {
  const [userCode, setUserCode] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [adminStatus, setAdminStatus] = useState<{
    claimed: boolean;
    envConfigured: boolean;
    adminExists: boolean;
  } | null>(null);
  const [adminName, setAdminName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [adminSetupKey, setAdminSetupKey] = useState('');
  const [adminPassword, setAdminPassword] = useState('');

  // First-login forced password change state (shown only after DOB sign-in)
  const [pendingUser, setPendingUser] = useState<AuthUser | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmNewPassword, setShowConfirmNewPassword] = useState(false);

  // Interactive lighting, focus glow, button ripple & canvas particle burst state
  const [cardHovered, setCardHovered] = useState(false);
  const [focusedField, setFocusedField] = useState<'user' | 'password' | null>(null);
  const [cardGlowPos, setCardGlowPos] = useState<{ x: number; y: number }>({ x: 50, y: 50 });
  const [burstEvent, setBurstEvent] = useState<ParticleBurstEvent | null>(null);
  const [buttonRipple, setButtonRipple] = useState<{
    id: number;
    x: number;
    y: number;
  } | null>(null);

  const loginBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastRippleAtRef = useRef(0);

  useEffect(() => {
    let active = true;
    apiRequest<{ claimed: boolean; envConfigured: boolean; adminExists: boolean }>('/api/auth/admin-status')
      .then((status) => {
        if (active) setAdminStatus(status);
      })
      .catch((statusError: unknown) => {
        if (active) setError(statusError instanceof Error ? statusError.message : 'Unable to check administrator setup.');
      });
    return () => {
      active = false;
    };
  }, []);

  const triggerLoginEnergyEffect = (clientX?: number, clientY?: number) => {
    const now = Date.now();
    if (now - lastRippleAtRef.current < 120) return;
    lastRippleAtRef.current = now;

    const btn = loginBtnRef.current;
    if (btn) {
      const rect = btn.getBoundingClientRect();
      const vx = typeof clientX === 'number' && clientX > 0 ? clientX : rect.left + rect.width / 2;
      const vy = typeof clientY === 'number' && clientY > 0 ? clientY : rect.top + rect.height / 2;

      setButtonRipple({
        id: now,
        x: vx - rect.left,
        y: vy - rect.top,
      });
      setBurstEvent({ id: now, x: vx, y: vy });
    } else {
      setBurstEvent({
        id: now,
        x: window.innerWidth / 2,
        y: window.innerHeight / 2 + 80,
      });
    }
  };

  const handleCardMouseMove = (e: MouseEvent<HTMLElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / Math.max(rect.width, 1)) * 100;
    const y = ((e.clientY - rect.top) / Math.max(rect.height, 1)) * 100;
    setCardGlowPos({ x, y });
  };

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    triggerLoginEnergyEffect();
    setError('');

    const trimmedCode = userCode.trim();
    if (!trimmedCode || !password) {
      setError('Please enter your User ID and Password.');
      return;
    }

    setLoading(true);
    try {
      const data = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          userCode: trimmedCode,
          password,
        }),
      });
      setAuthToken(data.token);
      if (data.user.mustChangePassword) {
        setPendingUser(data.user);
      } else {
        onAuthenticated(data.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in');
    } finally {
      setLoading(false);
    }
  };

  const handleAdminSetup = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (adminPassword.length < 8) {
      setError('Administrator password must be at least 8 characters.');
      return;
    }
    setLoading(true);
    try {
      const data = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/claim-admin', {
        method: 'POST',
        body: JSON.stringify({
          userCode: 'ADMIN001',
          name: adminName,
          email: adminEmail,
          setupKey: adminSetupKey,
          password: adminPassword,
        }),
      });
      setAuthToken(data.token);
      onAuthenticated(data.user);
    } catch (setupError) {
      setError(setupError instanceof Error ? setupError.message : 'Unable to initialize administrator.');
    } finally {
      setLoading(false);
    }
  };

  const handleForceChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (newPassword.length < 8) {
      setError('New password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmNewPassword) {
      setError('New passwords do not match.');
      return;
    }
    setLoading(true);
    try {
      const res = await apiRequest<{ ok: boolean; user: AuthUser }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ newPassword }),
      });
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update password');
    } finally {
      setLoading(false);
    }
  };

  const isCardActive = cardHovered || focusedField !== null;

  return (
    <div className={`${theme === 'dark' ? 'dark' : 'theme-light'} arena-login relative min-h-dvh w-full overflow-hidden bg-[#09090F] text-slate-100 flex items-center justify-center px-4 py-8`}>
      <PhysicsLoginBackground
        cardHovered={cardHovered}
        cardFocused={focusedField !== null}
        burstEvent={burstEvent}
      />

      <main className="arena-page-enter relative z-10 grid w-full place-items-center pt-12 lg:max-w-6xl lg:pt-0">
        <section
          aria-label="PHYSICS ARENA Login"
          onMouseEnter={() => setCardHovered(true)}
          onMouseLeave={() => setCardHovered(false)}
          onMouseMove={handleCardMouseMove}
          className={`relative w-[90%] max-w-[450px] rounded-[20px] border backdrop-blur-md transition-all duration-300 overflow-hidden sm:w-[85%] lg:w-[450px] ${
            isCardActive
              ? 'border-cyan-400/50 bg-[#171421]/92 shadow-[0_0_55px_rgba(0,229,255,0.16),0_20px_50px_rgba(9,9,15,0.95)]'
              : 'border-violet-500/25 bg-[#171421]/88 shadow-[0_0_32px_rgba(151,71,255,0.14),0_20px_45px_rgba(9,9,15,0.9)]'
          }`}
        >
          {/* Reactive holographic surface glow following pointer */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 transition-opacity duration-300"
            style={{
              opacity: isCardActive ? 1 : 0.45,
              background: `radial-gradient(320px circle at ${cardGlowPos.x}% ${cardGlowPos.y}%, rgba(34, 211, 238, 0.14), rgba(59, 130, 246, 0.06) 45%, transparent 72%)`,
            }}
          />

          {/* Subtle top specular rim */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-8 top-0 h-px bg-gradient-to-r from-transparent via-cyan-300/70 to-transparent"
          />

          <div className="relative p-6 sm:p-8 lg:flex lg:min-h-[390px] lg:flex-col lg:justify-center lg:p-[38px]">
            {pendingUser ? (
              <div className="space-y-6">
                <h1 className="font-display text-center text-2xl sm:text-[1.75rem] font-bold tracking-[0.14em] text-white drop-shadow-[0_0_16px_rgba(34,211,238,0.35)]">
                  PHYSICS ARENA
                </h1>

                {error && (
                  <div
                    role="alert"
                    className="p-3 rounded-lg bg-rose-500/15 border border-rose-400/40 text-sm text-rose-200"
                  >
                    {error}
                  </div>
                )}

                <form onSubmit={handleForceChangePassword} className="space-y-4">
                  <div>
                    <label
                      htmlFor="new-pass"
                      className="block text-xs font-medium tracking-wide text-slate-300 mb-1.5"
                    >
                      New Password (minimum 8 characters)
                    </label>
                    <div className="relative">
                      <input
                        id="new-pass"
                        type={showNewPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        required
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder="Enter new personal password"
                        className="w-full h-11 px-3.5 pr-11 rounded-xl border border-slate-700/80 bg-[#040916]/85 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/80 focus:ring-2 focus:ring-cyan-400/30 focus:shadow-[0_0_22px_rgba(34,211,238,0.22)] transition-all duration-200"
                      />
                      <button
                        type="button"
                        aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                        onClick={() => setShowNewPassword((visible) => !visible)}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center rounded-lg text-slate-400 hover:text-cyan-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/50 transition-colors cursor-pointer"
                      >
                        {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label
                      htmlFor="confirm-pass"
                      className="block text-xs font-medium tracking-wide text-slate-300 mb-1.5"
                    >
                      Confirm New Password
                    </label>
                    <div className="relative">
                      <input
                        id="confirm-pass"
                        type={showConfirmNewPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        required
                        value={confirmNewPassword}
                        onChange={(e) => setConfirmNewPassword(e.target.value)}
                        placeholder="Re-enter new password"
                        className="w-full h-11 px-3.5 pr-11 rounded-xl border border-slate-700/80 bg-[#040916]/85 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/80 focus:ring-2 focus:ring-cyan-400/30 focus:shadow-[0_0_22px_rgba(34,211,238,0.22)] transition-all duration-200"
                      />
                      <button
                        type="button"
                        aria-label={
                          showConfirmNewPassword ? 'Hide confirmation password' : 'Show confirmation password'
                        }
                        onClick={() => setShowConfirmNewPassword((visible) => !visible)}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 flex items-center justify-center rounded-lg text-slate-400 hover:text-cyan-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/50 transition-colors cursor-pointer"
                      >
                        {showConfirmNewPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="physics-btn-electric relative w-full h-11 rounded-xl bg-gradient-to-r from-blue-600 via-cyan-500 to-blue-600 text-white font-semibold text-sm tracking-wide shadow-[0_0_24px_rgba(34,211,238,0.28)] hover:shadow-[0_0_32px_rgba(34,211,238,0.45)] transition-all duration-200 disabled:opacity-60 overflow-hidden cursor-pointer"
                  >
                    {loading ? 'Updating...' : 'Save Password'}
                  </button>
                </form>
              </div>
            ) : adminStatus && !adminStatus.claimed ? (
              <form onSubmit={handleAdminSetup} className="space-y-4">
                <h1 className="font-display text-center text-2xl font-bold tracking-[0.12em] text-white">
                  Administrator Setup
                </h1>
                <p className="text-center text-xs text-slate-400">
                  {adminStatus.adminExists
                    ? 'Set the administrator password to activate this account.'
                    : 'Create the first administrator account for this empty database.'}
                </p>
                {error && (
                  <div role="alert" className="rounded-xl border border-rose-400/40 bg-rose-500/15 p-3 text-center text-xs text-rose-200">
                    {error}
                  </div>
                )}
                {!adminStatus.adminExists && !adminStatus.envConfigured ? (
                  <p role="alert" className="rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 text-xs text-amber-200">
                    Configure ADMIN_DEFAULT_PASSCODE in the backend environment, then restart the server to securely initialize the first administrator.
                  </p>
                ) : (
                  <>
                    {!adminStatus.adminExists && (
                      <>
                        <input
                          required
                          value={adminName}
                          onChange={(event) => setAdminName(event.target.value)}
                          placeholder="Administrator name"
                          aria-label="Administrator name"
                          className="w-full h-11 px-3.5 rounded-xl border border-slate-700/80 bg-[#040916]/85 text-sm text-white placeholder:text-slate-500"
                        />
                        <input
                          required
                          type="email"
                          value={adminEmail}
                          onChange={(event) => setAdminEmail(event.target.value)}
                          placeholder="Administrator email"
                          aria-label="Administrator email"
                          className="w-full h-11 px-3.5 rounded-xl border border-slate-700/80 bg-[#040916]/85 text-sm text-white placeholder:text-slate-500"
                        />
                        <input
                          required
                          type="password"
                          value={adminSetupKey}
                          onChange={(event) => setAdminSetupKey(event.target.value)}
                          placeholder="Administrator setup passcode"
                          aria-label="Administrator setup passcode"
                          autoComplete="off"
                          className="w-full h-11 px-3.5 rounded-xl border border-slate-700/80 bg-[#040916]/85 text-sm text-white placeholder:text-slate-500"
                        />
                      </>
                    )}
                    <input
                      required
                      type="password"
                      minLength={8}
                      value={adminPassword}
                      onChange={(event) => setAdminPassword(event.target.value)}
                      placeholder="Choose administrator password (8+ characters)"
                      aria-label="Choose administrator password"
                      autoComplete="new-password"
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-700/80 bg-[#040916]/85 text-sm text-white placeholder:text-slate-500"
                    />
                    <button
                      type="submit"
                      disabled={loading}
                      className="physics-btn-electric w-full h-11 rounded-xl bg-gradient-to-r from-blue-600 via-cyan-500 to-indigo-600 text-white font-semibold text-sm disabled:opacity-60"
                    >
                      {loading ? 'Setting up...' : 'Create Administrator'}
                    </button>
                  </>
                )}
              </form>
            ) : (
              <form onSubmit={handleLoginSubmit} noValidate className="space-y-7">
                <h1
                  className="font-display mb-7 text-center text-[30px] font-extrabold tracking-[3px] text-white"
                  style={{
                    textShadow:
                      '0 0 22px rgba(34, 211, 238, 0.42), 0 0 8px rgba(59, 130, 246, 0.35)',
                  }}
                >
                  PHYSICS ARENA
                </h1>

                {error && (
                  <div
                    role="alert"
                    className="p-3 rounded-xl bg-rose-500/15 border border-rose-400/40 text-xs sm:text-sm text-rose-200 text-center"
                  >
                    {error}
                  </div>
                )}

                <div className="space-y-5">
                  <div>
                    <label
                      htmlFor="login-user-code"
                      className="mb-2 block text-xs font-medium tracking-wide text-slate-300"
                    >
                      User ID
                    </label>
                    <div className="relative">
                      <User
                        aria-hidden="true"
                        className={`absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 transition-colors duration-200 ${
                          focusedField === 'user' ? 'text-cyan-300' : 'text-slate-400'
                        }`}
                      />
                      <input
                        id="login-user-code"
                        type="text"
                        autoComplete="username"
                        required
                        value={userCode}
                        onFocus={() => setFocusedField('user')}
                        onBlur={() => setFocusedField((prev) => (prev === 'user' ? null : prev))}
                        onChange={(e) => setUserCode(e.target.value.toUpperCase())}
                        placeholder="Enter User ID"
                        className="h-12 w-full rounded-xl border border-slate-700/80 bg-[#040916]/85 pl-12 pr-4 text-[15px] text-white placeholder:text-slate-500 placeholder:font-sans focus:outline-none focus:border-cyan-400/85 focus:ring-2 focus:ring-cyan-400/35 focus:shadow-[0_0_24px_rgba(34,211,238,0.24)] transition-all duration-200"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="login-password"
                      className="mb-2 block text-xs font-medium tracking-wide text-slate-300"
                    >
                      Password
                    </label>
                    <div className="relative">
                      <Lock
                        aria-hidden="true"
                        className={`absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 transition-colors duration-200 ${
                          focusedField === 'password' ? 'text-cyan-300' : 'text-slate-400'
                        }`}
                      />
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        required
                        value={password}
                        onFocus={() => setFocusedField('password')}
                        onBlur={() =>
                          setFocusedField((prev) => (prev === 'password' ? null : prev))
                        }
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Enter Password"
                        className="h-12 w-full rounded-xl border border-slate-700/80 bg-[#040916]/85 pl-12 pr-12 text-[15px] text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400/85 focus:ring-2 focus:ring-cyan-400/35 focus:shadow-[0_0_24px_rgba(34,211,238,0.24)] transition-all duration-200"
                      />
                      <button
                        type="button"
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        onClick={() => setShowPassword((v) => !v)}
                        className="absolute right-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-lg text-slate-400 hover:text-cyan-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/50 transition-colors cursor-pointer"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                </div>

                <button
                  ref={loginBtnRef}
                  type="submit"
                  disabled={loading}
                  onClick={(e) => triggerLoginEnergyEffect(e.clientX, e.clientY)}
                  className="physics-btn-electric relative flex h-[54px] w-full items-center justify-center gap-2 overflow-hidden rounded-xl bg-gradient-to-r from-blue-600 via-cyan-500 to-indigo-600 text-[17px] font-bold tracking-wider text-white shadow-[0_0_22px_rgba(34,211,238,0.28)] hover:-translate-y-0.5 hover:shadow-[0_0_34px_rgba(34,211,238,0.52)] hover:brightness-110 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 transition-all duration-200 disabled:opacity-75 cursor-pointer"
                >
                  {buttonRipple && (
                    <span
                      key={buttonRipple.id}
                      aria-hidden="true"
                      className="physics-ripple-ring pointer-events-none absolute w-24 h-24 rounded-full border-2 border-cyan-200/85 bg-cyan-300/25"
                      style={{
                        left: `${buttonRipple.x}px`,
                        top: `${buttonRipple.y}px`,
                      }}
                    />
                  )}
                  {loading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-cyan-100" />
                      <span>Signing in...</span>
                    </>
                  ) : (
                    <span>Login</span>
                  )}
                </button>
              </form>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
