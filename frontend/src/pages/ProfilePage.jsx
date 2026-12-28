import React, { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { profileApi } from '../services/api';
import { useToast } from '../context/ToastContext';
import { IconUser, IconKey, IconCheck, IconCrown, IconBuilding } from '../components/Icons';
import './ProfilePage.css';

export default function ProfilePage() {
  const {
    user,
    isPatron,
    roleName,
    hierarchyLevel,
    scopeType,
    departments,
    companyTypeLabel,
    changePassword,
    refreshMe,
  } = useAuth();
  const toast = useToast();

  const [email, setEmail] = useState(user?.email || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [bio, setBio] = useState(user?.bio || '');
  const [savingProfile, setSavingProfile] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [savingPw, setSavingPw] = useState(false);

  const handleSaveProfile = async (e) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await profileApi.update({ email: email.trim(), phone: phone.trim(), bio: bio.trim() });
      await refreshMe();
      toast.success('Profil bilgileriniz güncellendi.');
    } catch (err) {
      toast.error(err?.message || 'Profil güncellenemedi.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleChangePassword = async (e) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      toast.error('Yeni şifreler eşleşmiyor.');
      return;
    }
    setSavingPw(true);
    try {
      await changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast.success('Şifreniz güncellendi.');
    } catch (err) {
      toast.error(err?.message || 'Şifre güncellenemedi.');
    } finally {
      setSavingPw(false);
    }
  };

  return (
    <div className="prof-page">
      <div className="prof-header">
        <h1>Profilim & Oturum</h1>
        <p className="prof-subtitle">İletişim bilgilerinizi ve şifrenizi güncelleyin.</p>
      </div>

      <div className="prof-summary-card">
        <div className="prof-summary-main">
          <div className="prof-avatar">{(user?.fullName || user?.username || 'U').slice(0, 2).toUpperCase()}</div>
          <div>
            <div className="prof-name-row">
              <strong>{user?.fullName || user?.username}</strong>
              <span className="role-level-chip tabular-nums">
                {isPatron && <IconCrown width={12} height={12} style={{ color: '#D97706' }} />}
                <span>{roleName} · Lv {hierarchyLevel}</span>
              </span>
            </div>
            <div className="prof-meta-line">
              <span>@{user?.username}</span>
              <span>·</span>
              <span>Kapsam: {scopeType}</span>
              <span>·</span>
              <span>{user?.organizationName} ({companyTypeLabel})</span>
            </div>
          </div>
        </div>
        {departments.length > 0 && (
          <div className="prof-dept-list">
            <IconBuilding width={13} height={13} style={{ color: '#64748B' }} />
            {departments.map((d) => (
              <span key={d.id} className="dept-chip">
                <span className="dept-chip-dot" style={{ background: d.color || '#0078D4' }} />
                <span>{d.name}</span>
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="prof-grid">
        <form className="prof-card" onSubmit={handleSaveProfile}>
          <div className="prof-card-head">
            <IconUser width={16} height={16} />
            <h2>İletişim Bilgileri</h2>
          </div>
          <div className="prof-field">
            <label htmlFor="prof-email">E-posta</label>
            <input id="prof-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div className="prof-field">
            <label htmlFor="prof-phone">Telefon</label>
            <input id="prof-phone" type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+90 5xx xxx xx xx" />
          </div>
          <div className="prof-field">
            <label htmlFor="prof-bio">Kısa Özgeçmiş / Not</label>
            <textarea id="prof-bio" rows={3} value={bio} onChange={(e) => setBio(e.target.value)} placeholder="Uzmanlık alanlarınız..." />
          </div>
          <div className="prof-card-foot">
            <button type="submit" className="btn-primary" disabled={savingProfile}>
              <IconCheck width={15} height={15} />
              <span>{savingProfile ? 'Kaydediliyor...' : 'Bilgileri Kaydet'}</span>
            </button>
          </div>
        </form>

        <form className="prof-card" onSubmit={handleChangePassword}>
          <div className="prof-card-head">
            <IconKey width={16} height={16} />
            <h2>Şifre Değiştir</h2>
          </div>
          <div className="prof-field">
            <label htmlFor="prof-cur-pw">Mevcut Şifre</label>
            <input id="prof-cur-pw" type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} required />
          </div>
          <div className="prof-field">
            <label htmlFor="prof-new-pw">Yeni Şifre</label>
            <input id="prof-new-pw" type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} required />
          </div>
          <div className="prof-field">
            <label htmlFor="prof-conf-pw">Yeni Şifre (Tekrar)</label>
            <input id="prof-conf-pw" type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} required />
          </div>
          <div className="prof-card-foot">
            <button type="submit" className="btn-primary" disabled={savingPw}>
              <IconCheck width={15} height={15} />
              <span>{savingPw ? 'Güncelleniyor...' : 'Şifreyi Güncelle'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
