import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { IconKey, IconAlert, IconShield, IconLogOut } from './Icons';
import '../pages/Login.css';

export default function ForceChangePasswordModal() {
  const { user, changePassword, logout } = useAuth();
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    if (newPassword !== confirmPassword) {
      setError('Yeni şifreler birbiriyle eşleşmiyor.');
      return;
    }
    setSubmitting(true);
    try {
      await changePassword(currentPassword, newPassword);
    } catch (err) {
      setError(err.message || 'Şifre güncellenemedi.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth-shell">
      <div className="auth-card">
        <span className="auth-badge auth-badge--warn">
          <IconKey width={13} height={13} />
          <span>Zorunlu İlk Giriş Şifre Değişimi</span>
        </span>
        <h1 className="auth-heading">Yeni Şifrenizi Belirleyin</h1>
        <p className="auth-desc">
          Hoş geldiniz, <strong>{user?.fullName || user?.username}</strong>. Güvenlik politikası gereği geçici şifrenizi güncellemeden çalışma alanına erişemezsiniz.
        </p>

        {error && (
          <div className="auth-error" role="alert">
            <IconAlert width={16} height={16} style={{ flexShrink: 0, marginTop: 1 }} />
            <span>{error}</span>
          </div>
        )}

        <form className="auth-form" onSubmit={handleSubmit}>
          <div className="auth-field">
            <label htmlFor="fcp-current">Mevcut (Geçici) Şifre</label>
            <input
              id="fcp-current"
              type="password"
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder="Size verilen geçici şifre"
              autoComplete="current-password"
              required
              autoFocus
            />
          </div>

          <div className="auth-field">
            <label htmlFor="fcp-new">Yeni Şifre</label>
            <input
              id="fcp-new"
              type="password"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="En az 8 karakter, harf ve rakam"
              autoComplete="new-password"
              required
            />
          </div>

          <div className="auth-field">
            <label htmlFor="fcp-confirm">Yeni Şifre Tekrar</label>
            <input
              id="fcp-confirm"
              type="password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="Yeni şifreyi tekrar giriniz"
              autoComplete="new-password"
              required
            />
            <span className="auth-hint">En az 8 karakter; en az bir harf ve bir rakam içermelidir.</span>
          </div>

          <button type="submit" className="auth-submit" disabled={submitting}>
            <IconShield width={16} height={16} />
            <span>{submitting ? 'Kaydediliyor...' : 'Şifreyi Güncelle ve Devam Et'}</span>
          </button>

          <button type="button" className="auth-secondary" onClick={logout}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <IconLogOut width={14} height={14} />
              <span>Çıkış Yap</span>
            </span>
          </button>
        </form>
      </div>
    </div>
  );
}
