import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { IconBuilding, IconShield, IconAlert, IconArrowLeft } from '../components/Icons';
import './Login.css';

export default function RegisterCompanyPage() {
  const { registerCompany } = useAuth();
  const navigate = useNavigate();

  const [companyName, setCompanyName] = useState('');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (password !== passwordConfirm) {
      setError('Girdiğiniz şifreler eşleşmiyor.');
      return;
    }

    setSubmitting(true);
    try {
      await registerCompany({
        companyName: companyName.trim(),
        fullName: fullName.trim(),
        username: username.trim().toLowerCase(),
        email: email.trim().toLowerCase(),
        password,
      });
      navigate('/', { replace: true });
    } catch (err) {
      setError(err.message || 'Şirket ve yönetici hesabı oluşturulamadı.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-shell">
      <div className="auth-card auth-card--wide">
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
            <div className="auth-brand-sub">Yeni Organizasyon Kaydı</div>
          </div>
        </div>

        <h1 className="auth-heading">Yeni Şirket / Patron Hesabı Oluştur</h1>
        <p className="auth-desc">
          Şirketinize ait izole çalışma alanını oluşturun. Bu kayıt yalnızca organizasyon sahibi (Patron) hesabı içindir.
        </p>

        {error && (
          <div className="auth-error" role="alert">
            <IconAlert width={16} height={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{error}</span>
          </div>
        )}

        <form className="auth-form" onSubmit={handleSubmit}>
          <div className="auth-field">
            <label htmlFor="reg-company">Şirket / Organizasyon Adı</label>
            <input
              id="reg-company"
              type="text"
              value={companyName}
              onChange={(e) => setCompanyName(e.target.value)}
              placeholder="Örn: Kuzey Teknoloji A.Ş."
              required
              autoFocus
            />
          </div>

          <div className="auth-form-grid">
            <div className="auth-field">
              <label htmlFor="reg-fullname">Patron Ad Soyad</label>
              <input
                id="reg-fullname"
                type="text"
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Örn: Ahmet Yılmaz"
                required
              />
            </div>

            <div className="auth-field">
              <label htmlFor="reg-username">Kullanıcı Adı</label>
              <input
                id="reg-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Örn: ahmet.yilmaz"
                autoComplete="username"
                required
              />
            </div>
          </div>

          <div className="auth-field">
            <label htmlFor="reg-email">Kurumsal E-Posta</label>
            <input
              id="reg-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="ornek@sirket.com"
              autoComplete="email"
              required
            />
          </div>

          <div className="auth-form-grid">
            <div className="auth-field">
              <label htmlFor="reg-password">Güçlü Şifre</label>
              <input
                id="reg-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="En az 8 karakter"
                autoComplete="new-password"
                required
              />
            </div>

            <div className="auth-field">
              <label htmlFor="reg-password-confirm">Şifre Tekrar</label>
              <input
                id="reg-password-confirm"
                type="password"
                value={passwordConfirm}
                onChange={(e) => setPasswordConfirm(e.target.value)}
                placeholder="Şifreyi tekrar giriniz"
                autoComplete="new-password"
                required
              />
            </div>
          </div>
          <span className="auth-hint">Şifreniz en az 8 karakter olmalı; en az bir harf ve bir rakam içermelidir.</span>

          <button type="submit" className="auth-submit" disabled={submitting}>
            <IconBuilding width={16} height={16} />
            <span>{submitting ? 'Organizasyon Oluşturuluyor...' : 'Şirket ve Patron Hesabını Oluştur'}</span>
          </button>
        </form>

        <div className="auth-switch-row">
          <span>Zaten bir hesabınız var mı?</span>
          <Link to="/login" className="auth-switch-link">
            Giriş Yap
          </Link>
        </div>

        <div className="auth-footer-note">
          <IconShield width={15} height={15} style={{ flexShrink: 0, color: '#0078D4', marginTop: 1 }} />
          <span>
            Çalışanlar bu formdan bireysel kayıt oluşturamaz; şirketiniz açıldıktan sonra Patron veya Takım Lideri tarafından Kullanıcı Yönetimi ekranından davet edilir.
          </span>
        </div>
      </div>
    </div>
  );
}
