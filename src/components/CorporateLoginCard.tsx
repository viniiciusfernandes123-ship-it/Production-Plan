import { useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  KeyRound,
  LogIn,
  LogOut,
  Mail,
  MailCheck,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { isValidEmailAddress, normalizeEmail } from '../utils/accessControlLogic';

type EmailAuthMode = 'signin' | 'signup';

interface CorporateLoginCardProps {
  signingIn: boolean;
  onGoogleSignIn: () => Promise<void>;
  onCorporateSignIn: (email: string, password: string) => Promise<void>;
  onCorporateSignUp: (email: string, password: string) => Promise<void>;
  onResetPassword: (email: string) => Promise<void>;
}

export function CorporateLoginCard({
  signingIn,
  onGoogleSignIn,
  onCorporateSignIn,
  onCorporateSignUp,
  onResetPassword,
}: CorporateLoginCardProps) {
  const [mode, setMode] = useState<EmailAuthMode>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [localError, setLocalError] = useState('');
  const [localSuccess, setLocalSuccess] = useState('');
  const [resetting, setResetting] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLocalError('');
    setLocalSuccess('');

    const normalized = normalizeEmail(email);
    if (!isValidEmailAddress(normalized)) {
      setLocalError('Informe um endereço de e-mail corporativo válido.');
      return;
    }
    if (password.length < 6) {
      setLocalError('A senha deve ter pelo menos 6 caracteres.');
      return;
    }

    if (mode === 'signup') {
      if (password !== confirmPassword) {
        setLocalError('As senhas digitadas não coincidem.');
        return;
      }
      await onCorporateSignUp(normalized, password);
    } else {
      await onCorporateSignIn(normalized, password);
    }
  };

  const handleForgotPassword = async () => {
    setLocalError('');
    setLocalSuccess('');
    const normalized = normalizeEmail(email);
    if (!isValidEmailAddress(normalized)) {
      setLocalError('Digite seu e-mail corporativo no campo acima para receber o link de redefinição.');
      return;
    }
    setResetting(true);
    try {
      await onResetPassword(normalized);
      setLocalSuccess(
        `Link de redefinição de senha enviado para ${normalized}. Verifique sua caixa de entrada e spam.`,
      );
    } catch {
      // Error banner is handled by parent
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
      <div className="px-6 py-4 bg-[#0d2137] text-white">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="w-5 h-5 text-sky-300 shrink-0" />
          <h2 className="font-display text-base font-bold tracking-tight">
            Acesso restrito ao painel
          </h2>
        </div>
        <p className="mt-1 text-xs text-slate-300 leading-relaxed">
          Entre com seu e-mail corporativo ou conta Google autorizada para acessar o Gestão do Plano de Produção.
        </p>
      </div>

      <div className="p-6 space-y-4">
        {/* Mode switcher */}
        <div
          role="tablist"
          aria-label="Modo de acesso por e-mail"
          className="grid grid-cols-2 p-0.5 bg-slate-100 border border-slate-200 rounded-md text-xs font-medium"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signin'}
            onClick={() => {
              setMode('signin');
              setLocalError('');
              setLocalSuccess('');
            }}
            className={`py-1.5 rounded transition-colors cursor-pointer ${
              mode === 'signin'
                ? 'bg-white text-[#0d2137] shadow-xs font-semibold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Já tenho senha
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === 'signup'}
            onClick={() => {
              setMode('signup');
              setLocalError('');
              setLocalSuccess('');
            }}
            className={`py-1.5 rounded transition-colors cursor-pointer ${
              mode === 'signup'
                ? 'bg-white text-[#0d2137] shadow-xs font-semibold'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Primeiro acesso
          </button>
        </div>

        {localError && (
          <div
            role="alert"
            className="px-3 py-2 bg-rose-50 border border-rose-200 rounded text-xs text-rose-800 leading-relaxed"
          >
            {localError}
          </div>
        )}

        {localSuccess && (
          <div
            role="status"
            className="px-3 py-2 bg-emerald-50 border border-emerald-200 rounded text-xs text-emerald-800 flex items-start gap-2 leading-relaxed"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
            <span>{localSuccess}</span>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-3" data-testid="corporate-login-form">
          <div>
            <label htmlFor="login-email" className="block text-[11px] font-semibold text-slate-700 mb-1">
              E-mail corporativo
            </label>
            <div className="relative">
              <Mail className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="login-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nome@corteva.com"
                className="w-full h-9 pl-9 pr-3 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0d2137]"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="login-password" className="block text-[11px] font-semibold text-slate-700">
                {mode === 'signup' ? 'Criar senha (mín. 6 caracteres)' : 'Senha'}
              </label>
              {mode === 'signin' && (
                <button
                  type="button"
                  disabled={resetting || signingIn}
                  onClick={() => void handleForgotPassword()}
                  className="text-[11px] font-medium text-[#0d2137] hover:underline disabled:opacity-50 cursor-pointer"
                >
                  {resetting ? 'Enviando...' : 'Esqueci minha senha'}
                </button>
              )}
            </div>
            <div className="relative">
              <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="login-password"
                type="password"
                required
                minLength={6}
                autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full h-9 pl-9 pr-3 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0d2137]"
              />
            </div>
          </div>

          {mode === 'signup' && (
            <div>
              <label htmlFor="login-confirm-password" className="block text-[11px] font-semibold text-slate-700 mb-1">
                Confirmar senha
              </label>
              <div className="relative">
                <KeyRound className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="login-confirm-password"
                  type="password"
                  required
                  minLength={6}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Repita a senha"
                  className="w-full h-9 pl-9 pr-3 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-[#0d2137]"
                />
              </div>
              <p className="mt-1 text-[11px] text-slate-500 leading-relaxed">
                Enviaremos um link de confirmação para o seu e-mail corporativo antes de liberar o acesso.
              </p>
            </div>
          )}

          <button
            type="submit"
            disabled={signingIn}
            data-testid="login-email-submit"
            className="w-full h-10 inline-flex items-center justify-center gap-2 px-4 text-sm font-semibold text-white bg-[#0d2137] hover:bg-[#163252] disabled:opacity-60 rounded-md transition-colors cursor-pointer"
          >
            <LogIn className="w-4 h-4" />
            {signingIn
              ? 'Conectando...'
              : mode === 'signup'
                ? 'Criar senha e verificar e-mail'
                : 'Entrar com e-mail'}
          </button>
        </form>

        <div className="relative flex items-center py-0.5">
          <div className="flex-grow border-t border-slate-200" />
          <span className="px-3 text-[11px] text-slate-400 uppercase tracking-wider">ou</span>
          <div className="flex-grow border-t border-slate-200" />
        </div>

        <button
          type="button"
          disabled={signingIn}
          onClick={() => void onGoogleSignIn()}
          data-testid="login-google-button"
          className="w-full h-9 inline-flex items-center justify-center gap-2 px-4 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-md transition-colors cursor-pointer"
        >
          <LogIn className="w-3.5 h-3.5 text-[#0d2137]" />
          {signingIn ? 'Conectando...' : 'Entrar com conta Google'}
        </button>

        <p className="text-[11px] text-slate-400 text-center leading-relaxed">
          Apenas e-mails previamente autorizados pelo administrador podem visualizar o plano.
        </p>
      </div>
    </div>
  );
}

interface EmailVerificationCardProps {
  email: string;
  checking: boolean;
  resending: boolean;
  statusMessage: string;
  onCheckVerified: () => Promise<void>;
  onResendEmail: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

export function EmailVerificationCard({
  email,
  checking,
  resending,
  statusMessage,
  onCheckVerified,
  onResendEmail,
  onSignOut,
}: EmailVerificationCardProps) {
  return (
    <div className="w-full max-w-md bg-white border border-slate-200 rounded-lg shadow-sm overflow-hidden">
      <div className="px-6 py-4 bg-[#0d2137] text-white flex items-center gap-2.5">
        <MailCheck className="w-5 h-5 text-sky-300 shrink-0" />
        <h2 className="font-display text-sm font-bold tracking-tight">
          Confirme seu e-mail corporativo
        </h2>
      </div>
      <div className="p-6 space-y-4">
        <p className="text-xs text-slate-700 leading-relaxed">
          Para proteger os dados do plano de produção, é necessário confirmar que você tem acesso a este e-mail corporativo antes de entrar:
        </p>
        <div className="px-3 py-2 bg-slate-50 border border-slate-200 rounded text-xs">
          <span className="text-slate-500 block text-[11px]">E-mail aguardando confirmação</span>
          <span className="font-mono text-slate-900 break-all">{email}</span>
        </div>
        <p className="text-xs text-slate-600 leading-relaxed">
          Abra o link de verificação enviado para sua caixa de entrada (verifique também o Lixo Eletrônico/Spam) e clique em{' '}
          <strong className="text-slate-800">Já confirmei meu e-mail</strong>.
        </p>

        {statusMessage && (
          <div
            role="status"
            className="px-3 py-2 bg-blue-50 border border-blue-200 rounded text-xs text-blue-900 leading-relaxed"
          >
            {statusMessage}
          </div>
        )}

        <div className="flex flex-col gap-2 pt-1">
          <button
            type="button"
            disabled={checking}
            onClick={() => void onCheckVerified()}
            className="w-full h-9 inline-flex items-center justify-center gap-1.5 px-3 text-xs font-semibold text-white bg-[#0d2137] hover:bg-[#163252] disabled:opacity-60 rounded-md transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${checking ? 'animate-spin' : ''}`} />
            {checking ? 'Verificando...' : 'Já confirmei meu e-mail'}
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={resending}
              onClick={() => void onResendEmail()}
              className="flex-1 h-8 inline-flex items-center justify-center gap-1.5 px-3 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 disabled:opacity-60 rounded-md transition-colors cursor-pointer"
            >
              <Mail className="w-3.5 h-3.5" />
              {resending ? 'Reenviando...' : 'Reenviar link'}
            </button>
            <button
              type="button"
              onClick={() => void onSignOut()}
              className="h-8 inline-flex items-center justify-center gap-1.5 px-3 text-xs font-medium text-slate-600 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              Trocar e-mail
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
