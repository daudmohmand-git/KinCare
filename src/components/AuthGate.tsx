import React, { useState } from 'react';
import type { User } from 'firebase/auth';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  HeartHandshake,
  KeyRound,
  Link2,
  Lock,
  Mail,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  UserPlus,
} from 'lucide-react';
import { doc, collection, serverTimestamp, writeBatch } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  FIELD_LIMITS,
  formatPhoneDisplay,
  trimTo,
  type CircleInvite,
} from '../types/care';
import { PWAInstallButton } from './PWAControls';

interface AuthScreenProps {
  onSignIn: () => Promise<void>;
  signingIn: boolean;
  authError: string | null;
  authNotice: string | null;
  onClearMessages: () => void;
  onEmailPasswordSignIn: (email: string, password: string) => Promise<void>;
  onEmailPasswordSignUp: (email: string, password: string, displayName: string) => Promise<void>;
  onSendPasswordReset: (email: string) => Promise<void>;
  passwordSubmitting: boolean;
  onSendEmailLink: (email: string) => Promise<boolean>;
  sendingEmailLink: boolean;
  emailLinkSentTo: string | null;
  onResetEmailLink: () => void;
  onCompletePastedEmailLink: (email: string, pastedUrl: string) => Promise<void>;
  needsEmailForLink: boolean;
  onCompleteEmailLink: (email: string) => Promise<void>;
  onCancelEmailLink: () => void;
  onSendPhoneCode: (rawPhone: string) => Promise<boolean>;
  sendingPhoneCode: boolean;
  phoneCodeSentTo: string | null;
  onVerifyPhoneCode: (code: string) => Promise<void>;
  verifyingPhoneCode: boolean;
  onResetPhoneCode: () => void;
}

export const AuthScreen: React.FC<AuthScreenProps> = ({
  onSignIn,
  signingIn,
  authError,
  authNotice,
  onClearMessages,
  onEmailPasswordSignIn,
  onEmailPasswordSignUp,
  onSendPasswordReset,
  passwordSubmitting,
  onSendEmailLink,
  sendingEmailLink,
  emailLinkSentTo,
  onResetEmailLink,
  onCompletePastedEmailLink,
  needsEmailForLink,
  onCompleteEmailLink,
  onCancelEmailLink,
  onSendPhoneCode,
  sendingPhoneCode,
  phoneCodeSentTo,
  onVerifyPhoneCode,
  verifyingPhoneCode,
  onResetPhoneCode,
}) => {
  const [imgError, setImgError] = useState(false);
  const [authMethod, setAuthMethod] = useState<'password' | 'phone' | 'link'>('password');
  const [passwordMode, setPasswordMode] = useState<'signin' | 'signup'>('signin');
  const [displayNameInput, setDisplayNameInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [phoneInput, setPhoneInput] = useState('');
  const [smsCodeInput, setSmsCodeInput] = useState('');
  const [pastedLinkInput, setPastedLinkInput] = useState('');
  const [confirmEmailInput, setConfirmEmailInput] = useState('');

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passwordMode === 'signin') {
      await onEmailPasswordSignIn(emailInput, passwordInput);
    } else {
      await onEmailPasswordSignUp(emailInput, passwordInput, displayNameInput);
    }
  };

  const handleForgotPassword = async () => {
    await onSendPasswordReset(emailInput);
  };

  const handleEmailLinkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSendEmailLink(emailInput);
  };

  const handlePastedLinkSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetEmail = emailLinkSentTo || emailInput;
    await onCompletePastedEmailLink(targetEmail, pastedLinkInput);
  };

  const handleConfirmEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onCompleteEmailLink(confirmEmailInput);
  };

  const handleSendPhoneSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const sent = await onSendPhoneCode(phoneInput);
    if (sent) setSmsCodeInput('');
  };

  const handleVerifyPhoneSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onVerifyPhoneCode(smsCodeInput);
  };

  const switchAuthMethod = (next: 'password' | 'phone' | 'link') => {
    setAuthMethod(next);
    if (next !== 'phone') {
      setSmsCodeInput('');
    }
    onClearMessages();
  };

  const switchPasswordMode = (next: 'signin' | 'signup') => {
    setPasswordMode(next);
    onClearMessages();
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col overflow-x-clip">
      <header className="w-full border-b border-slate-200 bg-white">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-8">
          <span className="text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            KinCare
          </span>
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
            <a href="#features" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Medications
            </a>
            <a href="#features" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Bottle Scan
            </a>
            <a href="#features" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Medical History
            </a>
            <a href="#security" className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0">
              Family Security
            </a>
          </nav>
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <div className="hidden sm:block">
              <PWAInstallButton compact />
            </div>
            <button
              type="button"
              onClick={onSignIn}
              disabled={signingIn}
              className="rounded-xl bg-teal-700 px-3.5 sm:px-4 py-2 text-xs sm:text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 min-h-[40px] sm:min-h-[44px]"
            >
              {signingIn ? 'Signing in...' : 'Sign in with Google'}
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-6xl w-full mx-auto px-4 sm:px-6 py-10 sm:py-16 space-y-16">
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
          <div className="lg:col-span-6 min-w-0 flex flex-col justify-center space-y-6">
            <p className="text-sm font-medium text-teal-800">
              Private family caregiving hub
            </p>
            <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-slate-900 leading-[1.1]">
              Keep Mom&apos;s care organized, safe, and shared with family.
            </h1>
            <p className="text-base text-slate-600 leading-relaxed max-w-xl">
              Scan prescription bottles straight into an organized medication list, track refill
              alerts, keep allergies and surgeries ready for any doctor visit, and receive phone
              reminders before appointments.
            </p>

            {authError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                {authError}
              </div>
            )}

            {authNotice && (
              <div className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-900">
                {authNotice}
              </div>
            )}

            {needsEmailForLink ? (
              <form
                onSubmit={handleConfirmEmailSubmit}
                className="w-full max-w-md min-w-0 rounded-2xl border border-teal-200 bg-white p-4 sm:p-5 space-y-3"
              >
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-900">
                    Confirm your email to finish signing in
                  </p>
                  <p className="text-xs text-slate-600">
                    You opened this sign-in link in a different browser or app. Enter the email
                    address that received the link.
                  </p>
                </div>
                <input
                  type="email"
                  required
                  value={confirmEmailInput}
                  onChange={(e) => setConfirmEmailInput(e.target.value)}
                  placeholder="you@example.com"
                  autoComplete="email"
                  className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                />
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="submit"
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 transition-colors min-h-[44px]"
                  >
                    <Mail className="w-4 h-4 shrink-0" />
                    Finish signing in
                  </button>
                  <button
                    type="button"
                    onClick={onCancelEmailLink}
                    className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
                  >
                    Cancel
                  </button>
                </div>
              </form>
            ) : (
              <div className="w-full max-w-md min-w-0 space-y-4">
                <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3 pt-1">
                  <button
                    type="button"
                    onClick={onSignIn}
                    disabled={
                      signingIn ||
                      sendingEmailLink ||
                      passwordSubmitting ||
                      sendingPhoneCode ||
                      verifyingPhoneCode
                    }
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2.5 rounded-xl bg-teal-700 px-5 py-3 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 transition-colors min-h-[48px]"
                  >
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    {signingIn ? 'Connecting Google Account...' : 'Sign in with Google'}
                  </button>
                  <PWAInstallButton />
                </div>

                <div className="flex items-center gap-3 text-xs text-slate-400">
                  <div className="h-px flex-1 bg-slate-200" />
                  <span>or sign in with password, text, or email</span>
                  <div className="h-px flex-1 bg-slate-200" />
                </div>

                <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 space-y-3.5">
                  {/* Method switcher */}
                  <div className="grid grid-cols-3 gap-1 rounded-xl bg-slate-100 p-1">
                    <button
                      type="button"
                      onClick={() => switchAuthMethod('password')}
                      className={`inline-flex items-center justify-center gap-1 rounded-lg px-1.5 sm:px-2.5 py-2 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap min-h-[38px] ${
                        authMethod === 'password'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <KeyRound className="w-3.5 h-3.5 shrink-0" />
                      <span>Password</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => switchAuthMethod('phone')}
                      className={`inline-flex items-center justify-center gap-1 rounded-lg px-1.5 sm:px-2.5 py-2 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap min-h-[38px] ${
                        authMethod === 'phone'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Smartphone className="w-3.5 h-3.5 shrink-0" />
                      <span>SMS Code</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => switchAuthMethod('link')}
                      className={`inline-flex items-center justify-center gap-1 rounded-lg px-1.5 sm:px-2.5 py-2 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap min-h-[38px] ${
                        authMethod === 'link'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Mail className="w-3.5 h-3.5 shrink-0" />
                      <span>Email Link</span>
                    </button>
                  </div>

                  {authMethod === 'password' ? (
                    <form onSubmit={handlePasswordSubmit} className="space-y-3">
                      {passwordMode === 'signup' && (
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Your name (optional)
                          </label>
                          <input
                            type="text"
                            maxLength={FIELD_LIMITS.displayName}
                            value={displayNameInput}
                            onChange={(e) => setDisplayNameInput(e.target.value)}
                            placeholder="First and last name"
                            autoComplete="name"
                            className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                          />
                        </div>
                      )}

                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Email address
                        </label>
                        <input
                          type="email"
                          required
                          value={emailInput}
                          onChange={(e) => setEmailInput(e.target.value)}
                          placeholder="name@example.com"
                          autoComplete="email"
                          aria-label="Email address"
                          className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <label className="block text-xs font-medium text-slate-700">
                            Password
                          </label>
                          {passwordMode === 'signin' && (
                            <button
                              type="button"
                              onClick={handleForgotPassword}
                              disabled={passwordSubmitting}
                              className="text-xs font-medium text-teal-800 hover:text-teal-900 underline underline-offset-2 disabled:opacity-60"
                            >
                              Forgot or set password?
                            </button>
                          )}
                        </div>
                        <div className="relative">
                          <input
                            type={showPassword ? 'text' : 'password'}
                            required
                            minLength={passwordMode === 'signup' ? 8 : undefined}
                            value={passwordInput}
                            onChange={(e) => setPasswordInput(e.target.value)}
                            placeholder={
                              passwordMode === 'signup'
                                ? 'At least 8 characters'
                                : 'Enter your password'
                            }
                            autoComplete={
                              passwordMode === 'signup' ? 'new-password' : 'current-password'
                            }
                            className="w-full min-w-0 rounded-xl border border-slate-300 bg-white pl-3.5 pr-11 py-2.5 text-base sm:text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((prev) => !prev)}
                            aria-label={showPassword ? 'Hide password' : 'Show password'}
                            className="absolute inset-y-0 right-0 flex items-center justify-center w-11 text-slate-500 hover:text-slate-700"
                          >
                            {showPassword ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      <button
                        type="submit"
                        disabled={passwordSubmitting || signingIn}
                        className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors min-h-[44px]"
                      >
                        {passwordSubmitting
                          ? passwordMode === 'signup'
                            ? 'Creating account...'
                            : 'Signing in...'
                          : passwordMode === 'signup'
                            ? 'Create account'
                            : 'Sign in'}
                      </button>

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-xs text-slate-600">
                        {passwordMode === 'signin' ? (
                          <button
                            type="button"
                            onClick={() => switchPasswordMode('signup')}
                            className="font-medium text-teal-800 hover:text-teal-900 underline underline-offset-2"
                          >
                            New here? Create an account
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => switchPasswordMode('signin')}
                            className="font-medium text-teal-800 hover:text-teal-900 underline underline-offset-2"
                          >
                            Already have an account? Sign in
                          </button>
                        )}
                        <span className="text-slate-500">Works with Face ID &amp; Keychain</span>
                      </div>
                    </form>
                  ) : authMethod === 'phone' ? (
                    phoneCodeSentTo ? (
                      <div className="space-y-3.5">
                        <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-3.5 space-y-2">
                          <div className="flex items-start gap-2.5">
                            <CheckCircle2 className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
                            <div className="space-y-1 text-sm">
                              <p className="font-semibold text-slate-900">Enter your 6-digit code</p>
                              <p className="text-slate-700 text-xs leading-relaxed">
                                We texted a one-time code to{' '}
                                <span className="font-semibold">
                                  {formatPhoneDisplay(phoneCodeSentTo)}
                                </span>
                                .
                              </p>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-3 pl-7">
                            <button
                              type="button"
                              onClick={() => {
                                setSmsCodeInput('');
                                onSendPhoneCode(phoneCodeSentTo);
                              }}
                              disabled={sendingPhoneCode || verifyingPhoneCode}
                              className="text-xs font-semibold text-teal-800 hover:text-teal-900 underline underline-offset-2 disabled:opacity-60 min-h-[32px]"
                            >
                              {sendingPhoneCode ? 'Resending...' : 'Resend code'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setSmsCodeInput('');
                                onResetPhoneCode();
                              }}
                              className="text-xs font-medium text-slate-600 hover:text-slate-900 min-h-[32px]"
                            >
                              Use a different number
                            </button>
                          </div>
                        </div>

                        <form onSubmit={handleVerifyPhoneSubmit} className="space-y-3">
                          <div>
                            <label className="block text-xs font-medium text-slate-700 mb-1">
                              6-digit verification code
                            </label>
                            <input
                              type="text"
                              inputMode="numeric"
                              autoComplete="one-time-code"
                              maxLength={6}
                              required
                              value={smsCodeInput}
                              onChange={(e) =>
                                setSmsCodeInput(e.target.value.replace(/\D/g, '').slice(0, 6))
                              }
                              placeholder="123456"
                              aria-label="6-digit verification code"
                              className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-center text-lg font-semibold tracking-[0.35em] text-slate-900 focus:border-teal-600 focus:outline-none min-h-[46px]"
                            />
                          </div>
                          <button
                            type="submit"
                            disabled={verifyingPhoneCode || smsCodeInput.length !== 6}
                            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 transition-colors min-h-[44px]"
                          >
                            {verifyingPhoneCode ? 'Verifying...' : 'Verify & sign in'}
                          </button>
                        </form>
                      </div>
                    ) : (
                      <form onSubmit={handleSendPhoneSubmit} className="space-y-3">
                        <p className="text-xs text-slate-600 leading-relaxed">
                          We&apos;ll text a 6-digit one-time code to verify your US mobile number.
                          Standard message rates may apply.
                        </p>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1">
                            Mobile phone number
                          </label>
                          <input
                            type="tel"
                            inputMode="tel"
                            autoComplete="tel"
                            required
                            maxLength={FIELD_LIMITS.phoneNumber}
                            value={phoneInput}
                            onChange={(e) => setPhoneInput(e.target.value)}
                            placeholder="(714) 555-1234"
                            aria-label="Mobile phone number"
                            className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={sendingPhoneCode || signingIn}
                          className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors min-h-[44px]"
                        >
                          <Smartphone className="w-4 h-4 shrink-0" />
                          {sendingPhoneCode ? 'Sending code...' : 'Send 6-digit code'}
                        </button>
                      </form>
                    )
                  ) : emailLinkSentTo ? (
                    <div className="space-y-3.5">
                      <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-3.5 space-y-2">
                        <div className="flex items-start gap-2.5">
                          <CheckCircle2 className="w-5 h-5 text-teal-700 shrink-0 mt-0.5" />
                          <div className="space-y-1 text-sm">
                            <p className="font-semibold text-slate-900">Check your inbox</p>
                            <p className="text-slate-700 text-xs leading-relaxed">
                              We sent a one-time sign-in link to{' '}
                              <span className="font-semibold">{emailLinkSentTo}</span>. Check
                              spam/junk if you don&apos;t see it within a minute.
                            </p>
                            <p className="text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2 text-[11px] leading-relaxed mt-1.5">
                              KinCare is invite-only for family members. Ask a family admin to
                              approve or invite your email or phone number first.
                            </p>
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 pl-7">
                          <button
                            type="button"
                            onClick={() => onSendEmailLink(emailLinkSentTo)}
                            disabled={sendingEmailLink}
                            className="text-xs font-semibold text-teal-800 hover:text-teal-900 underline underline-offset-2 disabled:opacity-60 min-h-[32px]"
                          >
                            {sendingEmailLink ? 'Resending...' : 'Resend link'}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPastedLinkInput('');
                              onResetEmailLink();
                            }}
                            className="text-xs font-medium text-slate-600 hover:text-slate-900 min-h-[32px]"
                          >
                            Use a different email
                          </button>
                        </div>
                      </div>

                      <form
                        onSubmit={handlePastedLinkSubmit}
                        className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2.5"
                      >
                        <div className="flex items-start gap-2">
                          <Link2 className="w-4 h-4 text-teal-700 shrink-0 mt-0.5" />
                          <p className="text-xs text-slate-700 leading-relaxed">
                            <span className="font-semibold text-slate-900">
                              Using the Home Screen app?
                            </span>{' '}
                            Long-press the link in your email, tap <span className="font-semibold">Copy</span>, and paste it below so you stay signed in right here.
                          </p>
                        </div>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="url"
                            required
                            value={pastedLinkInput}
                            onChange={(e) => setPastedLinkInput(e.target.value)}
                            placeholder="Paste sign-in link here"
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="none"
                            spellCheck={false}
                            aria-label="Paste sign-in link"
                            className="w-full min-w-0 sm:flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-base sm:text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[42px]"
                          />
                          <button
                            type="submit"
                            className="w-full sm:w-auto rounded-xl bg-teal-700 px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-teal-800 transition-colors whitespace-nowrap min-h-[42px]"
                          >
                            Sign in here
                          </button>
                        </div>
                      </form>
                    </div>
                  ) : (
                    <form onSubmit={handleEmailLinkSubmit} className="space-y-3">
                      <p className="text-xs text-slate-600 leading-relaxed">
                        We&apos;ll email a one-time sign-in link. On iPhone Home Screen apps,
                        use <span className="font-medium text-slate-800">Password</span> for
                        one-tap Face ID sign-in, or copy and paste the link right back here.
                      </p>
                      <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2 leading-relaxed">
                        KinCare is invite-only for family members. Ask a family admin to approve or
                        invite your email or phone number first.
                      </p>
                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <input
                          type="email"
                          required
                          value={emailInput}
                          onChange={(e) => setEmailInput(e.target.value)}
                          placeholder="name@example.com"
                          autoComplete="email"
                          aria-label="Email address for sign-in link"
                          className="w-full min-w-0 sm:flex-1 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                        />
                        <button
                          type="submit"
                          disabled={sendingEmailLink || signingIn}
                          className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60 transition-colors whitespace-nowrap min-h-[44px]"
                        >
                          <Mail className="w-4 h-4 text-teal-700 shrink-0" />
                          {sendingEmailLink ? 'Sending...' : 'Send link'}
                        </button>
                      </div>
                    </form>
                  )}
                </div>
              </div>
            )}

            {/* Stable container for Firebase invisible reCAPTCHA */}
            <div id="kincare-recaptcha-container" />

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-500 pt-2">
              <span className="inline-flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-teal-700" />
                Invite-only access
              </span>
              <span aria-hidden="true">·</span>
              <span>Role-based family permissions</span>
              <span aria-hidden="true">·</span>
              <span>Works across phone &amp; desktop</span>
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="h-full min-h-[280px] rounded-2xl overflow-hidden border border-slate-200 bg-white">
              {!imgError ? (
                <img
                  src="/src/assets/images/welcome_family_care_1797482450468.jpg"
                  alt="Adult daughter and elderly mother reviewing weekly medication bottles together at a bright table"
                  referrerPolicy="no-referrer"
                  onError={() => setImgError(true)}
                  className="w-full h-full object-cover min-h-[280px] lg:max-h-[460px]"
                />
              ) : (
                <div className="w-full h-full min-h-[300px] bg-gradient-to-br from-teal-50 to-slate-100 flex flex-col items-center justify-center p-8 text-center">
                  <HeartHandshake className="w-12 h-12 text-teal-700 mb-3" />
                  <p className="text-base font-semibold text-slate-900">
                    KinCare Family Circle
                  </p>
                  <p className="text-sm text-slate-600 mt-1">
                    Medications, vitals, medical history, and appointment alerts in one secure place.
                  </p>
                </div>
              )}
            </div>
          </div>
        </section>

        <section id="features" className="grid grid-cols-1 md:grid-cols-3 gap-6">
          <div className="rounded-2xl bg-white border border-slate-200 p-6 space-y-2.5">
            <p className="text-sm font-semibold text-slate-900">
              Bottle Scan &amp; Refill Alerts
            </p>
            <p className="text-sm text-slate-600 leading-relaxed">
              Snap a photo of any prescription bottle to auto-fill dosage, prescriber, Rx number,
              pill count, and clinical purpose—plus low-pill alerts before refills run out.
            </p>
          </div>
          <div className="rounded-2xl bg-white border border-slate-200 p-6 space-y-2.5">
            <p className="text-sm font-semibold text-slate-900">
              Emergency Card &amp; Medical History
            </p>
            <p className="text-sm text-slate-600 leading-relaxed">
              Keep severe allergies, past surgeries, chronic conditions, vitals, care contacts, and
              insurance summary printable and one tap away in urgent moments.
            </p>
          </div>
          <div id="security" className="rounded-2xl bg-white border border-slate-200 p-6 space-y-2.5">
            <p className="text-sm font-semibold text-slate-900">
              Appointment Alerts &amp; Family Security
            </p>
            <p className="text-sm text-slate-600 leading-relaxed">
              Schedule visits with pop-up phone reminders, calendar exports, and post-visit doctor
              notes—protected by verified email, phone, or Google accounts and invite-only family roles.
            </p>
          </div>
        </section>
      </main>
    </div>
  );
};

interface CircleOnboardingProps {
  user: User;
  pendingInvites: CircleInvite[];
  canCreateCircle?: boolean;
  onBackToApp?: () => void;
  onSignOut: () => Promise<void>;
  onCircleReady: (circleId: string) => void;
}

export const CircleOnboarding: React.FC<CircleOnboardingProps> = ({
  user,
  pendingInvites,
  canCreateCircle = false,
  onBackToApp,
  onSignOut,
  onCircleReady,
}) => {
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [circleName, setCircleName] = useState('');
  const [patientName, setPatientName] = useState('');
  const [primaryPhysician, setPrimaryPhysician] = useState('');
  const [preferredPharmacy, setPreferredPharmacy] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleCreateCircle = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCircle = trimTo(circleName, FIELD_LIMITS.circleName);
    const cleanPatient = trimTo(patientName, FIELD_LIMITS.patientName);
    if (!cleanCircle || !cleanPatient) {
      setError('Please enter both a care circle name and patient name.');
      return;
    }

    setSubmitting(true);
    setError(null);
    const circleId = doc(collection(db, 'careCircles')).id;
    const displayName = trimTo(
      user.displayName ||
        user.email?.split('@')[0] ||
        formatPhoneDisplay(user.phoneNumber || '') ||
        'Family Caregiver',
      FIELD_LIMITS.displayName
    );

    try {
      const batch = writeBatch(db);
      const circlePayload: Record<string, unknown> = {
        name: cleanCircle,
        patientName: cleanPatient,
        ownerId: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (primaryPhysician.trim()) {
        circlePayload.primaryPhysician = trimTo(primaryPhysician, FIELD_LIMITS.physician);
      }
      if (preferredPharmacy.trim()) {
        circlePayload.preferredPharmacy = trimTo(preferredPharmacy, FIELD_LIMITS.pharmacy);
      }

      batch.set(doc(db, 'careCircles', circleId), circlePayload);
      batch.set(doc(db, 'careCircles', circleId, 'members', user.uid), {
        uid: user.uid,
        displayName,
        role: 'admin',
        addedBy: user.uid,
        joinedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'users', user.uid, 'memberships', circleId), {
        circleId,
        circleName: cleanCircle,
        patientName: cleanPatient,
        role: 'admin',
        joinedAt: serverTimestamp(),
      });

      await batch.commit();
      onCircleReady(circleId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create Care Circle.');
      handleFirestoreError(err, OperationType.WRITE, `careCircles/${circleId}`);
    } finally {
      setSubmitting(false);
    }
  };

  const handleAcceptInvite = async (invite: CircleInvite) => {
    setAcceptingId(invite.id);
    setError(null);
    const displayName = trimTo(
      user.displayName ||
        user.email?.split('@')[0] ||
        formatPhoneDisplay(user.phoneNumber || '') ||
        'Family Member',
      FIELD_LIMITS.displayName
    );

    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'invites', invite.id), {
        status: 'accepted',
        acceptedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'careCircles', invite.circleId, 'members', user.uid), {
        uid: user.uid,
        displayName,
        role: invite.role,
        addedBy: invite.createdBy,
        inviteId: invite.id,
        joinedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'users', user.uid, 'memberships', invite.circleId), {
        circleId: invite.circleId,
        circleName: invite.circleName,
        patientName: invite.patientName,
        role: invite.role,
        joinedAt: serverTimestamp(),
      });

      await batch.commit();
      onCircleReady(invite.circleId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not accept invitation.');
      handleFirestoreError(err, OperationType.WRITE, `invites/${invite.id}`);
    } finally {
      setAcceptingId(null);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col overflow-x-clip">
      <header className="w-full border-b border-slate-200 bg-white">
        <div className="max-w-4xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <span className="text-xl font-bold tracking-tight text-slate-900">KinCare</span>
          <div className="flex items-center gap-3 text-sm">
            <span className="text-slate-600 hidden sm:inline truncate max-w-[220px]">
              {user.email || formatPhoneDisplay(user.phoneNumber || '')}
            </span>
            <button
              type="button"
              onClick={onSignOut}
              className="rounded-xl border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[44px]"
            >
              Sign out
            </button>
          </div>
        </div>
      </header>

      <main className="flex-1 max-w-3xl w-full mx-auto px-4 sm:px-6 py-10 space-y-8">
        <div className="space-y-2">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Welcome, {user.displayName?.split(' ')[0] || 'there'}
          </h1>
          <p className="text-sm text-slate-600">
            {pendingInvites.length > 0
              ? 'Accept a family invitation below, or start your own empty Care Circle.'
              : "You aren't part of a Care Circle yet. When you're ready, create an empty Care Circle or ask a family admin to invite your email address or phone number."}
          </p>
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
            {error}
          </div>
        )}

        {pendingInvites.length > 0 && (
          <section className="rounded-2xl bg-white border border-teal-200 p-6 space-y-4">
            <div className="flex items-center gap-2 text-teal-800">
              <UserPlus className="w-5 h-5" />
              <h2 className="text-base font-semibold text-slate-900">
                Pending Family Invitations
              </h2>
            </div>
            <div className="divide-y divide-slate-100">
              {pendingInvites.map((invite) => (
                <div
                  key={invite.id}
                  className="py-3 first:pt-0 last:pb-0 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div>
                    <p className="text-sm font-semibold text-slate-900">
                      {invite.circleName}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Patient: {invite.patientName} · Access role:{' '}
                      <span className="capitalize font-medium text-slate-700">{invite.role}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleAcceptInvite(invite)}
                    disabled={acceptingId === invite.id}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-60 min-h-[44px]"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {acceptingId === invite.id ? 'Joining...' : 'Join Care Circle'}
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {onBackToApp && (
          <div>
            <button
              type="button"
              onClick={onBackToApp}
              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 min-h-[40px]"
            >
              ← Back to Care Circle
            </button>
          </div>
        )}

        {!canCreateCircle ? (
          <section className="rounded-2xl bg-white border border-slate-200 p-6 sm:p-8 text-center space-y-3">
            <div className="mx-auto w-11 h-11 rounded-2xl bg-slate-100 flex items-center justify-center text-slate-600">
              <Lock className="w-5 h-5" />
            </div>
            <p className="text-sm text-slate-600 max-w-md mx-auto">
              Accept your invitation above to join the family Care Circle. Creating a separate Care
              Circle is limited to approved family accounts.
            </p>
          </section>
        ) : !showCreateForm ? (
          <section className="rounded-2xl bg-white border border-slate-200 p-6 sm:p-8 text-center space-y-4">
            <div className="mx-auto w-12 h-12 rounded-2xl bg-teal-50 flex items-center justify-center text-teal-700">
              <HeartHandshake className="w-6 h-6" />
            </div>
            <div className="space-y-1 max-w-md mx-auto">
              <h2 className="text-lg font-semibold text-slate-900">
                No Care Circle Yet
              </h2>
              <p className="text-sm text-slate-600">
                Your workspace starts completely empty—nothing is created or loaded until you
                choose to set one up.
              </p>
            </div>
            <div className="pt-1">
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setShowCreateForm(true);
                }}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 transition-colors min-h-[44px]"
              >
                <Plus className="w-4 h-4" />
                Create a Care Circle
              </button>
            </div>
          </section>
        ) : (
          <section className="rounded-2xl bg-white border border-slate-200 p-6 sm:p-8 space-y-6">
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-slate-900">
                Create an Empty Care Circle
              </h2>
              <p className="text-sm text-slate-600">
                You will be the primary Admin and can invite family members or load sample data
                later from inside the app if you want to try it out.
              </p>
            </div>

            <form onSubmit={handleCreateCircle} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Care Circle Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.circleName}
                    value={circleName}
                    onChange={(e) => setCircleName(e.target.value)}
                    placeholder="Enter a circle name"
                    className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Patient / Loved One Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={FIELD_LIMITS.patientName}
                    value={patientName}
                    onChange={(e) => setPatientName(e.target.value)}
                    placeholder="Enter patient name"
                    className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Primary Physician (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.physician}
                    value={primaryPhysician}
                    onChange={(e) => setPrimaryPhysician(e.target.value)}
                    placeholder="Doctor name"
                    className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
                <div className="min-w-0">
                  <label className="block text-xs font-medium text-slate-700 mb-1.5">
                    Preferred Pharmacy (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={FIELD_LIMITS.pharmacy}
                    value={preferredPharmacy}
                    onChange={(e) => setPreferredPharmacy(e.target.value)}
                    placeholder="Pharmacy name"
                    className="w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-base sm:text-sm text-slate-900 focus:border-teal-600 focus:outline-none min-h-[44px]"
                  />
                </div>
              </div>

              <div className="pt-2 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-center gap-2 text-xs text-slate-500">
                  <Smartphone className="w-4 h-4 text-teal-700" />
                  <span>Syncs live across all invited family devices</span>
                </div>
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setError(null);
                      setShowCreateForm(false);
                    }}
                    disabled={submitting}
                    className="rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 min-h-[44px]"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 transition-colors min-h-[44px]"
                  >
                    <Plus className="w-4 h-4" />
                    {submitting ? 'Creating Circle...' : 'Create Care Circle'}
                  </button>
                </div>
              </div>
            </form>
          </section>
        )}
      </main>
    </div>
  );
};

interface VerifyEmailScreenProps {
  email: string;
  checking: boolean;
  resending: boolean;
  error: string | null;
  notice: string | null;
  onCheckVerified: () => Promise<void>;
  onResendVerification: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export const VerifyEmailScreen: React.FC<VerifyEmailScreenProps> = ({
  email,
  checking,
  resending,
  error,
  notice,
  onCheckVerified,
  onResendVerification,
  onSignOut,
}) => (
  <div className="min-h-screen bg-slate-50 flex flex-col">
    <header className="w-full border-b border-slate-200 bg-white">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        <span className="text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          KinCare
        </span>
        <button
          type="button"
          onClick={onSignOut}
          className="text-sm font-medium text-slate-600 hover:text-slate-900 min-h-[40px] px-2"
        >
          Sign out
        </button>
      </div>
    </header>

    <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 sm:p-7 space-y-5 shadow-xs">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-teal-50 p-2.5 text-teal-700 shrink-0">
            <Mail className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <h1 className="text-lg font-bold text-slate-900">Verify your email once</h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              We sent a verification link to{' '}
              <span className="font-semibold text-slate-900 break-all">{email}</span>.
            </p>
          </div>
        </div>

        <p className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-3 text-xs text-slate-600 leading-relaxed">
          Tap the link in your email (check spam/junk if needed). It&apos;s totally fine if the
          link opens in Safari—that still verifies your account. Come right back here and tap the
          button below.
        </p>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-800">
            {error}
          </div>
        )}

        {notice && (
          <div className="rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs text-teal-900">
            {notice}
          </div>
        )}

        <div className="space-y-2.5">
          <button
            type="button"
            onClick={onCheckVerified}
            disabled={checking || resending}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 transition-colors min-h-[46px]"
          >
            <RefreshCw className={`w-4 h-4 shrink-0 ${checking ? 'animate-spin' : ''}`} />
            {checking ? 'Checking...' : "I've verified my email"}
          </button>

          <button
            type="button"
            onClick={onResendVerification}
            disabled={resending || checking}
            className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60 transition-colors min-h-[44px]"
          >
            {resending ? 'Sending email...' : 'Resend verification email'}
          </button>
        </div>
      </div>
    </main>
  </div>
);

interface AccessRestrictedScreenProps {
  identityLabel: string;
  checking: boolean;
  onRecheck: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export const AccessRestrictedScreen: React.FC<AccessRestrictedScreenProps> = ({
  identityLabel,
  checking,
  onRecheck,
  onSignOut,
}) => (
  <div className="min-h-screen bg-slate-50 flex flex-col">
    <header className="w-full border-b border-slate-200 bg-white">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
        <span className="text-xl font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          KinCare
        </span>
        <button
          type="button"
          onClick={onSignOut}
          className="text-sm font-medium text-slate-600 hover:text-slate-900 min-h-[40px] px-2"
        >
          Sign out
        </button>
      </div>
    </header>

    <main className="flex-1 flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 sm:p-7 space-y-5 shadow-xs">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-amber-50 p-2.5 text-amber-700 shrink-0">
            <Lock className="w-5 h-5" />
          </div>
          <div className="space-y-1 min-w-0">
            <h1 className="text-lg font-bold text-slate-900">Invite-only family app</h1>
            <p className="text-sm text-slate-600 leading-relaxed">
              This account (<span className="font-semibold text-slate-900 break-all">{identityLabel}</span>)
              isn&apos;t on the approved family list yet.
            </p>
          </div>
        </div>

        <p className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-3 text-xs text-slate-600 leading-relaxed">
          KinCare is kept private for family use only. Ask the app owner (
          <span className="font-semibold text-slate-800">daud@mohmand.com</span>) to approve your
          email address or phone number, then tap the button below.
        </p>

        <div className="space-y-2.5">
          <button
            type="button"
            onClick={onRecheck}
            disabled={checking}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 px-4 py-3 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 transition-colors min-h-[46px]"
          >
            <RefreshCw className={`w-4 h-4 shrink-0 ${checking ? 'animate-spin' : ''}`} />
            {checking ? 'Checking access...' : 'Check access again'}
          </button>

          <button
            type="button"
            onClick={onSignOut}
            className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors min-h-[44px]"
          >
            Sign out
          </button>
        </div>
      </div>
    </main>
  </div>
);
