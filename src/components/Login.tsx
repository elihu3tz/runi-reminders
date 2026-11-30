import { useState, type FormEvent } from 'react';
import type { SupabaseClient } from '@supabase/supabase-js';

// Sign-in with a 6-digit code by email. A magic link would open in Safari rather
// than in the Home Screen app on iPhone, so the code is typed in instead.
export function Login({ sb }: { sb: SupabaseClient }) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function sendCode(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await sb.auth.signInWithOtp({ email: email.trim() });
    setBusy(false);
    if (error) setError(error.message);
    else setStep('code');
  }

  async function verify(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await sb.auth.verifyOtp({ email: email.trim(), token: code.trim(), type: 'email' });
    setBusy(false);
    if (error) setError('הקוד שגוי או שפג תוקפו');
  }

  return (
    <main className="login">
      <div className="login-card">
        <img src="./icons/icon.svg" alt="" width="56" height="56" />
        <h1>תזכורות רייכמן</h1>
        <p className="muted">הגשות, מבחנים ושינויים במערכת, במקום אחד.</p>
        {step === 'email' ? (
          <form onSubmit={sendCode}>
            <label htmlFor="email">אימייל</label>
            <input id="email" type="email" dir="ltr" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
            <button className="btn primary" disabled={busy}>
              {busy ? 'שולח…' : 'שלח קוד כניסה'}
            </button>
          </form>
        ) : (
          <form onSubmit={verify}>
            <label htmlFor="code">הקוד שנשלח אל {email}</label>
            <input
              id="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              dir="ltr"
              pattern="[0-9]{6,10}"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
            <button className="btn primary" disabled={busy}>
              {busy ? 'בודק…' : 'כניסה'}
            </button>
            <button type="button" className="btn ghost" onClick={() => setStep('email')}>
              החלפת אימייל
            </button>
          </form>
        )}
        {error && <p className="error">{error}</p>}
      </div>
    </main>
  );
}
