/**
 * @purpose Cross-device 6-digit email OTP authentication gate (with passphrase fallback) for AuraCRM.
 * @invariants Verifies 6-digit OTP tokens via supabase.auth.verifyOtp so desktop login never traps sessions on mobile devices.
 * @touches src/lib/supabase.js, src/App.jsx
 */
import { useState } from 'react';
import { supabase } from '../lib/supabase';

export default function Login() {
  const [mode,     setMode]     = useState('otp'); // 'otp' | 'password'
  const [email,    setEmail]    = useState('');
  const [otpSent,  setOtpSent]  = useState(false);
  const [otpCode,  setOtpCode]  = useState('');
  const [password, setPassword] = useState('');
  const [notice,   setNotice]   = useState('');
  const [error,    setError]    = useState('');
  const [loading,  setLoading]  = useState(false);

  const handleRequestOtp = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    setNotice('');
    const { error: otpErr } = await supabase.auth.signInWithOtp({
      email: email.trim().toLowerCase(),
      options: {
        emailRedirectTo: 'https://nnamdimedia.github.io/aura-crm/',
      },
    });
    setLoading(false);
    if (otpErr) {
      setError(otpErr.message);
    } else {
      setOtpSent(true);
      setNotice('Six-digit credential dispatched. Enter the code from your inbox below.');
    }
  };

  const handleVerifyOtp = async (e) => {
    e.preventDefault();
    if (otpCode.trim().length < 6) return;
    setLoading(true);
    setError('');
    const { error: verifyErr } = await supabase.auth.verifyOtp({
      email: email.trim().toLowerCase(),
      token: otpCode.trim(),
      type: 'email',
    });
    setLoading(false);
    if (verifyErr) setError(verifyErr.message);
  };

  const handlePasswordLogin = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    const { error: pwErr } = await supabase.auth.signInWithPassword({
      email: email.trim().toLowerCase(),
      password,
    });
    setLoading(false);
    if (pwErr) setError(pwErr.message);
  };

  return (
    <div style={{
      minHeight: '100vh',
      background: '#0A0A0A',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '24px',
    }}>
      <div style={{ width: '100%', maxWidth: '380px' }}>
        <div style={{ textAlign: 'center', marginBottom: '32px' }}>
          <div style={{
            fontSize: '2rem',
            fontWeight: 800,
            letterSpacing: '.45em',
            background: 'linear-gradient(135deg,#4A4A4A 0%,#9A9A9A 25%,#E5E5E5 45%,#FFF 50%,#E5E5E5 55%,#9A9A9A 75%,#4A4A4A 100%)',
            WebkitBackgroundClip: 'text',
            WebkitTextFillColor: 'transparent',
            marginBottom: '6px',
            fontFamily: "'Montserrat', sans-serif",
          }}>ΛURΛ</div>
          <div style={{ fontSize: '.55rem', color: '#444', letterSpacing: '.3em', textTransform: 'uppercase', fontFamily: "'Montserrat', sans-serif" }}>
            NNΛMDI MEDIΛ LΛBS
          </div>
        </div>

        {mode === 'otp' ? (
          !otpSent ? (
            <form onSubmit={handleRequestOtp}>
              <div className="panel">
                <div className="input-group" style={{ marginBottom: 0 }}>
                  <label>NMC Identity</label>
                  <input
                    type="email"
                    className="hud-in"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="dm@charlesnnamdi.com"
                    required
                  />
                </div>
              </div>

              {error && (
                <div style={{
                  padding: '10px 12px',
                  background: 'rgba(207,102,121,.12)',
                  border: '1px solid rgba(207,102,121,.3)',
                  borderRadius: '6px',
                  color: '#CF6679',
                  fontSize: '.72rem',
                  marginBottom: '12px',
                  fontFamily: "'Montserrat', sans-serif",
                }}>
                  {error}
                </div>
              )}

              <button type="submit" className="btn btn-silver" disabled={loading}>
                {loading ? 'Dispatching Credential…' : 'Request Six-Digit Credential'}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp}>
              <div className="panel">
                <div className="input-group" style={{ marginBottom: 0 }}>
                  <label>Six-Digit Access Code</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    maxLength={6}
                    className="hud-in"
                    style={{
                      textAlign: 'center',
                      fontSize: '1.35rem',
                      letterSpacing: '.35em',
                      fontWeight: 700,
                    }}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="000000"
                    required
                  />
                </div>
              </div>

              {notice && (
                <div style={{
                  padding: '10px 12px',
                  background: 'rgba(129,199,132,.1)',
                  border: '1px solid rgba(129,199,132,.28)',
                  borderRadius: '6px',
                  color: '#A5D6A7',
                  fontSize: '.72rem',
                  marginBottom: '12px',
                  fontFamily: "'Montserrat', sans-serif",
                }}>
                  {notice}
                </div>
              )}

              {error && (
                <div style={{
                  padding: '10px 12px',
                  background: 'rgba(207,102,121,.12)',
                  border: '1px solid rgba(207,102,121,.3)',
                  borderRadius: '6px',
                  color: '#CF6679',
                  fontSize: '.72rem',
                  marginBottom: '12px',
                  fontFamily: "'Montserrat', sans-serif",
                }}>
                  {error}
                </div>
              )}

              <button
                type="submit"
                className="btn btn-silver"
                disabled={loading || otpCode.length < 6}
                style={{ marginBottom: '10px' }}
              >
                {loading ? 'Authorizing…' : 'Authorize Terminal Interface'}
              </button>

              <button
                type="button"
                className="btn btn-ghost"
                style={{ width: '100%' }}
                onClick={() => {
                  setOtpSent(false);
                  setOtpCode('');
                  setNotice('');
                  setError('');
                }}
              >
                Request New Six-Digit Code
              </button>
            </form>
          )
        ) : (
          <form onSubmit={handlePasswordLogin}>
            <div className="panel">
              <div className="input-group">
                <label>NMC Identity</label>
                <input
                  type="email"
                  className="hud-in"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="dm@charlesnnamdi.com"
                  required
                />
              </div>
              <div className="input-group" style={{ marginBottom: 0 }}>
                <label>Passphrase</label>
                <input
                  type="password"
                  className="hud-in"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
            </div>

            {error && (
              <div style={{
                padding: '10px 12px',
                background: 'rgba(207,102,121,.12)',
                border: '1px solid rgba(207,102,121,.3)',
                borderRadius: '6px',
                color: '#CF6679',
                fontSize: '.72rem',
                marginBottom: '12px',
                fontFamily: "'Montserrat', sans-serif",
              }}>
                {error}
              </div>
            )}

            <button type="submit" className="btn btn-silver" disabled={loading}>
              {loading ? 'Authorizing…' : 'Authorize Terminal Interface'}
            </button>
          </form>
        )}

        <div style={{ textAlign: 'center', marginTop: '14px' }}>
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setMode(mode === 'otp' ? 'password' : 'otp');
              setError('');
              setNotice('');
            }}
          >
            {mode === 'otp' ? 'Use Passphrase Instead' : 'Use Six-Digit Credential'}
          </button>
        </div>
      </div>
    </div>
  );
}