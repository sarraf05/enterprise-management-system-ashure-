import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { usersApi, teamsApi } from '../services/api';
import { useAuth } from '../context/AuthContext';
import WideModal from '../components/WideModal';
import {
  IconUsers,
  IconShield,
  IconPlus,
  IconKey,
  IconCheck,
  IconAlert,
  IconHistory,
  IconEpic,
  IconFeature,
  IconUserStory,
  IconCalendar,
  IconLink,
  IconInfo,
} from '../components/Icons';
import './UsersManagement.css';

const PERM_FLAGS = [
  {
    key: 'canCreateEpic',
    label: 'Epic Oluşturma',
    shortLabel: 'Epic',
    description: 'Stratejik üst seviye Epic kayıtları oluşturabilir ve yönetebilir.',
    Icon: IconEpic,
  },
  {
    key: 'canCreateFeature',
    label: 'Feature Oluşturma',
    shortLabel: 'Feature',
    description: 'Epic altında modül ve özellik (Feature) tanımlayabilir.',
    Icon: IconFeature,
  },
  {
    key: 'canCreateUserStory',
    label: 'User Story Oluşturma',
    shortLabel: 'User Story',
    description: 'Puanlanabilir kullanıcı hikayeleri oluşturup planlayabilir.',
    Icon: IconUserStory,
  },
  {
    key: 'canCreateSprint',
    label: 'Sprint Yönetimi',
    shortLabel: 'Sprint',
    description: 'Yeni sprint açabilir, kapatabilir ve arşivden çıkarabilir.',
    Icon: IconCalendar,
  },
  {
    key: 'canManageDependencies',
    label: 'Bağımlılık Yönetimi',
    shortLabel: 'Bağımlılık',
    description: 'Birimler arası bağımlılık talebi oluşturabilir ve güncelleyebilir.',
    Icon: IconLink,
  },
];

const EMPTY_PERMS = {
  canCreateEpic: false,
  canCreateFeature: false,
  canCreateUserStory: false,
  canCreateSprint: false,
  canManageDependencies: false,
};

const ALL_PERMS = {
  canCreateEpic: true,
  canCreateFeature: true,
  canCreateUserStory: true,
  canCreateSprint: true,
  canManageDependencies: true,
};

const ROLE_LABELS = {
  Patron: 'Patron (Admin)',
  Leader: 'Takım Lideri',
  Member: 'Ekip Üyesi',
};

function formatDateTime(value) {
  if (!value) return '-';
  const d = new Date(value.includes('T') ? value : `${value.replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('tr-TR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export default function UsersManagement() {
  const { user: currentUser, isPatron, isAdminOrLeader } = useAuth();
  const [activeTab, setActiveTab] = useState('users');

  const [users, setUsers] = useState([]);
  const [teams, setTeams] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  // Create user modal
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [newFullName, setNewFullName] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState('Member');
  const [newTeamId, setNewTeamId] = useState('');
  const [newDailyLimit, setNewDailyLimit] = useState('5');
  const [newPerms, setNewPerms] = useState({ ...EMPTY_PERMS });
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [createError, setCreateError] = useState('');

  // Reset password modal
  const [resetTarget, setResetTarget] = useState(null);
  const [resetPasswordVal, setResetPasswordVal] = useState('');
  const [resetSubmitting, setResetSubmitting] = useState(false);
  const [resetError, setResetError] = useState('');

  // Daily limit inline edit
  const [editingLimitUserId, setEditingLimitUserId] = useState(null);
  const [editingLimitValue, setEditingLimitValue] = useState('5');
  const [savingLimit, setSavingLimit] = useState(false);

  const loadData = useCallback(async () => {
    if (!isAdminOrLeader) return;
    setLoading(true);
    setError('');
    try {
      const [usersData, teamsData, logsData] = await Promise.all([
        usersApi.getAll(),
        teamsApi.getAll(),
        usersApi.getAuditLogs(120),
      ]);
      setUsers(usersData);
      setTeams(teamsData);
      setAuditLogs(logsData);
      if (teamsData.length > 0 && !newTeamId) {
        setNewTeamId(String(currentUser?.teamId || teamsData[0].id));
      }
    } catch (err) {
      setError(err.message || 'Kullanıcı yönetimi verileri yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, [isAdminOrLeader, currentUser?.teamId, newTeamId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  if (!isAdminOrLeader) {
    return (
      <div className="um-page">
        <div className="um-card um-empty">
          <h3>Erişim Yetkisi Gerekli</h3>
          <p>Kullanıcı ve yetki yönetimi ekranı yalnızca Patron ve Takım Lideri rolleri içindir.</p>
          <Link to="/" className="btn-primary" style={{ marginTop: 12, display: 'inline-flex' }}>
            Ekiplere Dön
          </Link>
        </div>
      </div>
    );
  }

  const handleOpenCreate = () => {
    setNewFullName('');
    setNewUsername('');
    setNewEmail('');
    setNewPassword('');
    setNewRole('Member');
    setNewTeamId(String(currentUser?.teamId || teams[0]?.id || ''));
    setNewDailyLimit('5');
    setNewPerms({ ...EMPTY_PERMS });
    setCreateError('');
    setIsCreateOpen(true);
  };

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    setCreateError('');

    const parsedLimit = Number(newDailyLimit);
    if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100) {
      setCreateError('Günlük SP limiti 1 ile 100 arasında bir tam sayı olmalıdır.');
      return;
    }

    setCreateSubmitting(true);
    try {
      const effectiveRole = isPatron ? newRole : 'Member';
      const payload = {
        fullName: newFullName.trim(),
        username: newUsername.trim().toLowerCase(),
        email: newEmail.trim().toLowerCase(),
        password: newPassword,
        role: effectiveRole,
        teamId: effectiveRole === 'Patron' ? null : Number(newTeamId || currentUser?.teamId),
        dailyLimit: parsedLimit,
        permissions: effectiveRole === 'Member' ? newPerms : undefined,
      };
      await usersApi.create(payload);
      setIsCreateOpen(false);
      setFeedback('Kullanıcı oluşturuldu. İlk girişte şifre değişimi zorunludur.');
      await loadData();
    } catch (err) {
      setCreateError(err.message || 'Kullanıcı oluşturulamadı.');
    } finally {
      setCreateSubmitting(false);
    }
  };

  const handleToggleStatus = async (target) => {
    setError('');
    setFeedback('');
    try {
      await usersApi.updateStatus(target.id, !target.isActive);
      setFeedback(`${target.fullName} hesabı ${!target.isActive ? 'aktif' : 'pasif'} yapıldı.`);
      await loadData();
    } catch (err) {
      setError(err.message || 'Kullanıcı durumu güncellenemedi.');
    }
  };

  const handleTogglePermission = async (target, flagKey) => {
    setError('');
    setFeedback('');
    const nextValue = !Boolean(target.permissions?.[flagKey]);
    try {
      const updated = await usersApi.updatePermissions(target.id, {
        ...target.permissions,
        [flagKey]: nextValue,
      });
      setUsers((prev) => prev.map((u) => (u.id === target.id ? updated : u)));
      setFeedback(`${target.fullName} yetkileri güncellendi.`);
      const logsData = await usersApi.getAuditLogs(120);
      setAuditLogs(logsData);
    } catch (err) {
      setError(err.message || 'Yetki güncellenemedi.');
    }
  };

  const handleSaveDailyLimit = async (target) => {
    const parsed = Number(editingLimitValue);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > 100) {
      setError('Günlük SP limiti 1 ile 100 arasında bir tam sayı olmalıdır.');
      return;
    }
    setSavingLimit(true);
    setError('');
    setFeedback('');
    try {
      const updated = await usersApi.updateDailyLimit(target.id, parsed);
      setUsers((prev) => prev.map((u) => (u.id === target.id ? { ...u, ...updated, dailyLimit: parsed } : u)));
      setEditingLimitUserId(null);
      setFeedback(`${target.fullName} günlük SP limiti ${parsed} olarak güncellendi.`);
    } catch (err) {
      setError(err.message || 'Günlük limit güncellenemedi.');
    } finally {
      setSavingLimit(false);
    }
  };

  const handleResetPasswordSubmit = async (e) => {
    e.preventDefault();
    if (!resetTarget) return;
    setResetError('');
    setResetSubmitting(true);
    try {
      await usersApi.resetPassword(resetTarget.id, resetPasswordVal);
      setFeedback(`${resetTarget.fullName} için geçici şifre atandı. İlk girişte değişim zorunludur.`);
      setResetTarget(null);
      setResetPasswordVal('');
      await loadData();
    } catch (err) {
      setResetError(err.message || 'Şifre sıfırlanamadı.');
    } finally {
      setResetSubmitting(false);
    }
  };

  const effectiveCreateRole = isPatron ? newRole : 'Member';

  return (
    <div className="um-page">
      <div className="um-header">
        <div>
          <h1 className="um-title">Kullanıcı ve Yetki Yönetimi</h1>
          <p className="um-subtitle">
            {isPatron
              ? 'Tüm şirket ekipleri, takım liderleri, granüler üye izinleri ve güvenlik denetim kayıtları'
              : `${currentUser?.teamName || 'Ekibiniz'} üyelerini yönetin, şifre sıfırlayın ve granüler izinleri ayarlayın`}
          </p>
        </div>

        <button type="button" className="btn-primary" onClick={handleOpenCreate}>
          <IconPlus width={16} height={16} />
          <span>Yeni Kullanıcı Oluştur</span>
        </button>
      </div>

      {feedback && (
        <div className="um-banner-ok" role="status">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <IconCheck width={16} height={16} />
            <span>{feedback}</span>
          </span>
          <button type="button" onClick={() => setFeedback('')} style={{ background: 'transparent', color: '#047857', fontWeight: 700, border: 'none', cursor: 'pointer' }}>
            Kapat
          </button>
        </div>
      )}

      {error && (
        <div className="um-banner-err" role="alert">
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
            <IconAlert width={16} height={16} />
            <span>{error}</span>
          </span>
          <button type="button" onClick={() => setError('')} style={{ background: 'transparent', color: '#991B1B', fontWeight: 700, border: 'none', cursor: 'pointer' }}>
            Kapat
          </button>
        </div>
      )}

      <div className="um-tabs">
        <button
          type="button"
          className={`um-tab ${activeTab === 'users' ? 'active' : ''}`}
          onClick={() => setActiveTab('users')}
        >
          <IconUsers width={16} height={16} />
          <span>Kullanıcılar ({users.length})</span>
        </button>
        <button
          type="button"
          className={`um-tab ${activeTab === 'audit' ? 'active' : ''}`}
          onClick={() => setActiveTab('audit')}
        >
          <IconHistory width={16} height={16} />
          <span>Güvenlik Denetim Kayıtları ({auditLogs.length})</span>
        </button>
      </div>

      {loading ? (
        <div className="um-card um-empty">Veriler yükleniyor...</div>
      ) : activeTab === 'users' ? (
        <div className="um-card">
          <div className="um-table-wrap">
            <table className="um-table">
              <thead>
                <tr>
                  <th>Kullanıcı</th>
                  <th>Rol</th>
                  <th>Ekip</th>
                  <th>Günlük Limit</th>
                  <th>Durum</th>
                  <th>Granüler Yetkiler (Member)</th>
                  <th>İşlemler</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => {
                  const isSelf = u.id === currentUser?.id;
                  const canManageTarget =
                    isPatron || (u.role === 'Member' && u.teamId === currentUser?.teamId);
                  const isEditingLimit = editingLimitUserId === u.id;
                  return (
                    <tr key={u.id}>
                      <td>
                        <div className="um-user-name">{u.fullName}</div>
                        <div className="um-user-meta">@{u.username} · {u.email}</div>
                      </td>
                      <td>
                        <span className={`um-role-badge um-role-badge--${u.role.toLowerCase()}`}>
                          <IconShield width={12} height={12} />
                          <span>{ROLE_LABELS[u.role] || u.role}</span>
                        </span>
                      </td>
                      <td>{u.teamName || (u.role === 'Patron' ? 'Tüm Şirket' : '-')}</td>
                      <td>
                        {isEditingLimit ? (
                          <div className="um-limit-edit-row">
                            <input
                              type="number"
                              min="1"
                              max="100"
                              className="um-limit-input"
                              value={editingLimitValue}
                              onChange={(e) => setEditingLimitValue(e.target.value)}
                              aria-label="Günlük SP limiti"
                            />
                            <button
                              type="button"
                              className="um-limit-save-btn"
                              disabled={savingLimit}
                              onClick={() => handleSaveDailyLimit(u)}
                            >
                              Kaydet
                            </button>
                            <button
                              type="button"
                              className="um-limit-cancel-btn"
                              disabled={savingLimit}
                              onClick={() => setEditingLimitUserId(null)}
                            >
                              İptal
                            </button>
                          </div>
                        ) : (
                          <div className="um-limit-cell">
                            <span>{Number(u.dailyLimit ?? 5)} SP</span>
                            {canManageTarget && (
                              <button
                                type="button"
                                className="um-limit-edit-link"
                                onClick={() => {
                                  setEditingLimitUserId(u.id);
                                  setEditingLimitValue(String(u.dailyLimit ?? 5));
                                }}
                              >
                                Düzenle
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                      <td>
                        <div>
                          <span className={`um-status-pill ${u.isActive ? 'um-status-pill--active' : 'um-status-pill--inactive'}`}>
                            {u.isActive ? 'Aktif' : 'Pasif'}
                          </span>
                        </div>
                        {u.mustChangePassword && (
                          <span className="um-mcp-pill">İlk Girişte Şifre Değişecek</span>
                        )}
                      </td>
                      <td>
                        {u.role === 'Member' ? (
                          <div className="um-perm-grid">
                            {PERM_FLAGS.map((flag) => {
                              const enabled = Boolean(u.permissions?.[flag.key]);
                              return (
                                <button
                                  key={flag.key}
                                  type="button"
                                  className={`um-perm-btn ${enabled ? 'on' : ''}`}
                                  disabled={!canManageTarget}
                                  onClick={() => handleTogglePermission(u, flag.key)}
                                  title={`${flag.label} iznini ${enabled ? 'kaldır' : 'ver'}`}
                                >
                                  {enabled && <IconCheck width={11} height={11} strokeWidth={3} />}
                                  <span>{flag.shortLabel}</span>
                                </button>
                              );
                            })}
                          </div>
                        ) : (
                          <span className="um-perm-all">Tüm Yetkiler Açık</span>
                        )}
                      </td>
                      <td>
                        <div className="um-actions">
                          {canManageTarget && !isSelf && (
                            <>
                              <button
                                type="button"
                                className="um-action-btn"
                                onClick={() => {
                                  setResetTarget(u);
                                  setResetPasswordVal('');
                                  setResetError('');
                                }}
                              >
                                <IconKey width={13} height={13} />
                                <span>Şifre Sıfırla</span>
                              </button>
                              <button
                                type="button"
                                className={`um-action-btn ${u.isActive ? 'um-action-btn--danger' : ''}`}
                                onClick={() => handleToggleStatus(u)}
                              >
                                <span>{u.isActive ? 'Pasifleştir' : 'Aktifleştir'}</span>
                              </button>
                            </>
                          )}
                          {isSelf && <span className="um-user-meta">Aktif Oturum</span>}
                        </div>
                      </td>
                    </tr>
                  );
                })}
                {users.length === 0 && (
                  <tr>
                    <td colSpan={7} className="um-empty">Kayıtlı kullanıcı bulunamadı.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        <div className="um-card">
          <div className="um-table-wrap">
            <table className="um-table">
              <thead>
                <tr>
                  <th>Tarih</th>
                  <th>Olay</th>
                  <th>Kullanıcı</th>
                  <th>Detay</th>
                  <th>IP</th>
                </tr>
              </thead>
              <tbody>
                {auditLogs.map((log) => {
                  const isWarn =
                    log.action.includes('FAILED') ||
                    log.action.includes('DENIED') ||
                    log.action.includes('LOCKED') ||
                    log.action.includes('RATE_LIMITED');
                  return (
                    <tr key={log.id}>
                      <td style={{ whiteSpace: 'nowrap' }}>{formatDateTime(log.createdAt)}</td>
                      <td>
                        <span className={`um-audit-action ${isWarn ? 'um-audit-action--warn' : ''}`}>
                          {log.action}
                        </span>
                      </td>
                      <td>{log.userName || 'Sistem'}</td>
                      <td>{log.details || '-'}</td>
                      <td style={{ fontSize: '0.78rem', color: '#64748B' }}>{log.ipAddress || '-'}</td>
                    </tr>
                  );
                })}
                {auditLogs.length === 0 && (
                  <tr>
                    <td colSpan={5} className="um-empty">Henüz güvenlik denetim kaydı yok.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Yeni Kullanıcı Oluşturma Modalı (WideModal) */}
      <WideModal
        isOpen={isCreateOpen}
        title="Yeni Kullanıcı Oluştur"
        subtitle="Kullanıcı bilgilerini tanımlayın, rol ve ekip atamasını belirleyip granüler yetkileri yapılandırın."
        icon={
          <span className="um-modal-icon">
            <IconUsers width={17} height={17} />
          </span>
        }
        error={createError}
        onClose={() => setIsCreateOpen(false)}
        onSubmit={handleCreateSubmit}
        footer={
          <>
            <button type="button" className="btn-cancel" onClick={() => setIsCreateOpen(false)}>
              Vazgeç
            </button>
            <button type="submit" className="btn-primary" disabled={createSubmitting}>
              {createSubmitting ? 'Oluşturuluyor...' : 'Kullanıcıyı Oluştur'}
            </button>
          </>
        }
      >
        <div className="wide-modal-grid">
          {/* Sol Sütun: Kimlik ve Rol */}
          <div className="wide-modal-col">
            <div className="form-row-two">
              <div className="form-group">
                <label htmlFor="u-fullname">Ad Soyad *</label>
                <input
                  id="u-fullname"
                  type="text"
                  value={newFullName}
                  onChange={(e) => setNewFullName(e.target.value)}
                  placeholder="Örn: Ayşe Demir"
                  required
                  autoFocus
                />
              </div>
              <div className="form-group">
                <label htmlFor="u-username">Kullanıcı Adı *</label>
                <input
                  id="u-username"
                  type="text"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  placeholder="ayse.demir"
                  required
                />
              </div>
            </div>

            <div className="form-row-two">
              <div className="form-group">
                <label htmlFor="u-email">E-Posta *</label>
                <input
                  id="u-email"
                  type="email"
                  value={newEmail}
                  onChange={(e) => setNewEmail(e.target.value)}
                  placeholder="ayse@sirket.com"
                  required
                />
              </div>
              <div className="form-group">
                <label htmlFor="u-password">İlk Geçici Şifre *</label>
                <input
                  id="u-password"
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="En az 8 karakter, harf+rakam"
                  required
                />
              </div>
            </div>

            <div className="form-row-two">
              <div className="form-group">
                <label htmlFor="u-role">Rol</label>
                <select
                  id="u-role"
                  value={effectiveCreateRole}
                  disabled={!isPatron}
                  onChange={(e) => setNewRole(e.target.value)}
                >
                  <option value="Member">Member (Ekip Üyesi)</option>
                  {isPatron && <option value="Leader">Leader (Takım Lideri)</option>}
                  {isPatron && <option value="Patron">Patron (Admin)</option>}
                </select>
              </div>

              <div className="form-group">
                <label htmlFor="u-daily-limit">Günlük SP Limiti</label>
                <input
                  id="u-daily-limit"
                  type="number"
                  min="1"
                  max="100"
                  step="1"
                  value={newDailyLimit}
                  onChange={(e) => setNewDailyLimit(e.target.value)}
                />
              </div>
            </div>

            {effectiveCreateRole !== 'Patron' && (
              <div className="form-group">
                <label htmlFor="u-team">Ekip</label>
                <select
                  id="u-team"
                  value={isPatron ? newTeamId : String(currentUser?.teamId || '')}
                  disabled={!isPatron}
                  onChange={(e) => setNewTeamId(e.target.value)}
                  required
                >
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {/* Sağ Sütun: Granüler Yetki Toggle Kartları */}
          <div className="wide-modal-col">
            {effectiveCreateRole === 'Member' ? (
              <div className="um-perm-panel">
                <div className="um-perm-panel-header">
                  <div>
                    <h3 className="um-perm-panel-title">Başlangıç Granüler Yetkileri</h3>
                    <p className="um-perm-panel-sub">Ekip üyesi için izin verilecek aksiyonları seçiniz.</p>
                  </div>
                  <div className="um-perm-quick-actions">
                    <button
                      type="button"
                      className="um-quick-btn"
                      onClick={() => setNewPerms({ ...EMPTY_PERMS })}
                    >
                      Varsayılan
                    </button>
                    <button
                      type="button"
                      className="um-quick-btn"
                      onClick={() => setNewPerms({ ...ALL_PERMS })}
                    >
                      Tümünü Seç
                    </button>
                    <button
                      type="button"
                      className="um-quick-btn"
                      onClick={() => setNewPerms({ ...EMPTY_PERMS })}
                    >
                      Tümünü Temizle
                    </button>
                  </div>
                </div>

                <div className="um-toggle-cards-grid">
                  {PERM_FLAGS.map((flag) => {
                    const checked = Boolean(newPerms[flag.key]);
                    const FlagIcon = flag.Icon;
                    return (
                      <button
                        key={flag.key}
                        type="button"
                        role="switch"
                        aria-checked={checked}
                        className={`um-toggle-card ${checked ? 'is-on' : ''}`}
                        onClick={() =>
                          setNewPerms((prev) => ({ ...prev, [flag.key]: !prev[flag.key] }))
                        }
                      >
                        <div className="um-toggle-card-icon">
                          <FlagIcon width={16} height={16} />
                        </div>
                        <div className="um-toggle-card-text">
                          <strong>{flag.label}</strong>
                          <span>{flag.description}</span>
                        </div>
                        <span className={`um-switch-track ${checked ? 'is-on' : ''}`} aria-hidden="true">
                          <span className="um-switch-thumb" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="um-role-info-card">
                <div className="um-role-info-icon">
                  <IconInfo width={18} height={18} />
                </div>
                <div>
                  <strong>{ROLE_LABELS[effectiveCreateRole] || effectiveCreateRole} Yetki Kapsamı</strong>
                  <p>
                    Seçilen rol, kapsamı dahilindeki tüm oluşturma ve yönetim yetkilerini varsayılan olarak içerir.
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      </WideModal>

      {/* Geçici Şifre Sıfırlama Modalı (WideModal) */}
      <WideModal
        isOpen={Boolean(resetTarget)}
        size="compact"
        title="Geçici Şifre Ata"
        subtitle={
          resetTarget
            ? `${resetTarget.fullName} (@${resetTarget.username}) için yeni geçici şifre belirleyin.`
            : ''
        }
        icon={
          <span className="um-modal-icon">
            <IconKey width={17} height={17} />
          </span>
        }
        error={resetError}
        onClose={() => setResetTarget(null)}
        onSubmit={handleResetPasswordSubmit}
        footer={
          <>
            <button type="button" className="btn-cancel" onClick={() => setResetTarget(null)}>
              Vazgeç
            </button>
            <button type="submit" className="btn-primary" disabled={resetSubmitting}>
              {resetSubmitting ? 'Kaydediliyor...' : 'Şifreyi Sıfırla'}
            </button>
          </>
        }
      >
        <div className="wide-modal-col">
          <div className="um-role-info-card">
            <div className="um-role-info-icon">
              <IconShield width={18} height={18} />
            </div>
            <div>
              <strong>Oturum Güvenliği</strong>
              <p>
                Şifre sıfırlandığında kullanıcının mevcut tüm oturumları kapatılır ve ilk girişte şifre değişimi zorunlu tutulur.
              </p>
            </div>
          </div>

          <div className="form-group">
            <label htmlFor="reset-pw">Yeni Geçici Şifre *</label>
            <input
              id="reset-pw"
              type="password"
              value={resetPasswordVal}
              onChange={(e) => setResetPasswordVal(e.target.value)}
              placeholder="En az 8 karakter, harf ve rakam"
              required
              autoFocus
            />
          </div>
        </div>
      </WideModal>
    </div>
  );
}
