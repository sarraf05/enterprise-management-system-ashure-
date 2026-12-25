import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { IconShield, IconLock, IconAlert, IconArrowLeft } from '../components/Icons';
import './Login.css';

export default function LoginPage() {
  const { login } = useAuth();
  const navigate = useNavigate();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleLoginSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      await login(username.trim(), password);
      navigate('/', { replace: true });
    } catch (err) {
      setError(err.message || 'Giriş yapılamadı.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <Link to="/" className="auth-back-link">
          <IconArrowLeft width={14} height={14} />
          <span>Ana sayfaya dön</span>
        </Link>

        <div className="auth-brand">
          <div className="auth-brand-icon" aria-hidden="true">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none">
              <rect x="3" y="3" width="8" height="8" rx="2" fill="#FFFFFF" />
              <rect x="13" y="3" width="8" height="8" rx="2" fill="#E0F2FE" fillOpacity="0.85" />
              <rect x="3" y="13" width="8" height="8" rx="2" fill="#7DD3FC" fillOpacity="0.85" />
              <rect x="13" y="13" width="8" height="8" rx="2" fill="#38BDF8" />
            </svg>
          </div>
          <div>
            <div className="auth-brand-title">ASHURE</div>
            <div className="auth-brand-sub">Kurumsal Proje ve Sprint Yönetimi</div>
          </div>
        </div>

        <h1 className="auth-heading">Giriş Yap</h1>
        <p className="auth-desc">
          Şirketinizin çalışma alanına erişmek için e-posta veya kullanıcı adınız ve şifrenizle oturum açın.
        </p>

        {error && (
          <div className="auth-error" role="alert">
            <IconAlert width={16} height={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{error}</span>
          </div>
        )}

        <form className="auth-form" onSubmit={handleLoginSubmit}>
          <div className="auth-field">
            <label htmlFor="login-username">Kullanıcı Adı veya E-Posta</label>
            <input
              id="login-username"
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="kullanici.adi veya ad@sirket.com"
              autoComplete="username"
              required
              autoFocus
            />
          </div>

          <div className="auth-field">
            <label htmlFor="login-password">Şifre</label>
            <input
              id="login-password"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Şifrenizi giriniz"
              autoComplete="current-password"
              required
            />
          </div>

          <button type="submit" className="auth-submit" disabled={submitting}>
            <IconLock width={16} height={16} />
            <span>{submitting ? 'Doğrulanıyor...' : 'Giriş Yap'}</span>
          </button>
        </form>

        <div className="auth-switch-row">
          <span>Yeni bir şirket mi oluşturuyorsunuz?</span>
          <Link to="/register" className="auth-switch-link">
            Kaydol
          </Link>
        </div>

        <div className="auth-footer-note">
          <IconShield width={15} height={15} style={{ flexShrink: 0, color: '#0078D4', marginTop: 1 }} />
          <span>
            Mevcut bir ekibe katılmak için yöneticinizin sağladığı bilgilerle giriş yapabilirsiniz. Ekip ve lider hesapları yalnızca organizasyon yöneticisi veya takım lideri tarafından tanımlanır.
          </span>
        </div>
      </div>
    </div>
  );
}
