import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { IconShield, IconLock, IconMail, IconLogOut, IconAlert } from './Icons';
import './CompleteOnboardingModal.css';

function CompleteOnboardingModal() {
  const { user, completeOnboarding, logout } = useAuth();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [email, setEmail] = useState(user?.email || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (newPassword.length < 10) {
      setError('Yeni kalıcı şifreniz en az 10 karakter olmalıdır.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Yeni şifre ve şifre tekrarı birbiriyle eşleşmiyor.');
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Lütfen geçerli bir kurumsal e-posta adresi giriniz.');
      return;
    }

    setSubmitting(true);
    try {
      await completeOnboarding({
        newPassword,
        confirmPassword,
        email: cleanEmail,
        phone: phone.trim(),
        bio: bio.trim(),
      });
    } catch (err) {
      setError(err.message || 'Profil kurulumu tamamlanamadı.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="onboarding-shell">
      <div className="onboarding-card">
        <div className="onboarding-brand">
          <div className="onboarding-icon-box">
            <IconShield width={24} height={24} />
          </div>
          <div>
            <h1 className="onboarding-title">Hesabını Tamamla</h1>
            <p className="onboarding-subtitle">
              Hoş geldin, <strong>{user?.fullName || user?.username}</strong>. Çalışma alanına devam etmeden önce
              kalıcı şifreni belirleyip zorunlu e-posta bilgini tanımlamalısın.
            </p>
          </div>
        </div>

        <div className="onboarding-info-banner">
          <IconLock width={15} height={15} />
          <span>
            Güvenlik gereği geçici şifren değiştirilmeden ve profil kurulumun tamamlanmadan
            ekip verilerine ve mesajlara erişim kapalıdır.
          </span>
        </div>

        {error && (
          <div className="onboarding-error-banner" role="alert">
            <IconAlert width={15} height={15} />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="onboarding-form">
          <div className="onboarding-grid-2">
            <div className="onboarding-field">
              <label htmlFor="onboard-pw">Yeni Kalıcı Şifre *</label>
              <input
                id="onboard-pw"
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="En az 10 karakter (büyük/küçük harf, rakam)"
                required
                autoComplete="new-password"
              />
            </div>

            <div className="onboarding-field">
              <label htmlFor="onboard-pw2">Yeni Şifre Tekrar *</label>
              <input
                id="onboard-pw2"
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Yeni şifrenizi tekrar girin"
                required
                autoComplete="new-password"
              />
            </div>
          </div>

          <div className="onboarding-field">
            <label htmlFor="onboard-email">
              <IconMail width={13} height={13} /> Kurumsal E-posta Adresi *
            </label>
            <input
              id="onboard-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="isim@sirket.com"
              required
              autoComplete="email"
            />
          </div>

          <div className="onboarding-grid-2">
            <div className="onboarding-field">
              <label htmlFor="onboard-phone">Telefon (Opsiyonel)</label>
              <input
                id="onboard-phone"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+90 5xx xxx xx xx"
                maxLength={40}
              />
            </div>
            <div className="onboarding-field">
              <label>Kullanıcı Adı / Rol</label>
              <input
                type="text"
                value={`@${user?.username || ''} · ${user?.role || ''}`}
                disabled
                className="onboarding-readonly"
              />
            </div>
          </div>

          <div className="onboarding-field">
            <label htmlFor="onboard-bio">Kısa Uzmanlık Notu / Biyografi (Opsiyonel)</label>
            <textarea
              id="onboard-bio"
              rows={2}
              value={bio}
              onChange={(e) => setBio(e.target.value)}
              placeholder="Örn: API mimarisi, veritabanı optimizasyonu ve CI/CD süreçleri"
              maxLength={500}
            />
          </div>

          <div className="onboarding-actions">
            <button type="button" className="onboarding-logout-btn" onClick={logout}>
              <IconLogOut width={15} height={15} />
              Çıkış Yap
            </button>
            <button type="submit" className="onboarding-submit-btn" disabled={submitting}>
              {submitting ? 'Kaydediliyor...' : 'Hesabı Tamamla ve Başla'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default CompleteOnboardingModal;
