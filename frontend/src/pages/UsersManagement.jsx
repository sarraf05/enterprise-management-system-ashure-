import React, { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { usersApi, teamsApi } from '../services/api';
import { useAuth } from '../context/AuthContext';
import {
  IconUsers,
  IconShield,
  IconPlus,
  IconKey,
  IconCheck,
  IconAlert,
  IconClose,
  IconHistory,
} from '../components/Icons';
import './UsersManagement.css';

const PERM_FLAGS = [
  { key: 'canCreateEpic', label: 'Epic Oluşturma' },
  { key: 'canCreateFeature', label: 'Feature Oluşturma' },
  { key: 'canCreateUserStory', label: 'User Story Oluşturma' },
  { key: 'canCreateSprint', label: 'Sprint Yönetimi' },
  { key: 'canManageDependencies', label: 'Bağımlılık Yönetimi' },
];

const EMPTY_PERMS = {
  canCreateEpic: false,
  canCreateFeature: false,
  canCreateUserStory: false,
  canCreateSprint: false,
  canManageDependencies: false,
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
  const [newPerms, setNewPerms] = useState({ ...EMPTY_PERMS });
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [createError, setCreateError] = useState('');

  // Reset password modal
  const [resetTarget, setResetTarget] = useState(null);
  const [resetPasswordVal, setResetPasswordVal] = useState('');
  const [resetSubmitting, setResetSubmitting] = useState(false);
  const [resetError, setResetError] = useState('');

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
    setNewPerms({ ...EMPTY_PERMS });
    setCreateError('');
    setIsCreateOpen(true);
  };

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    setCreateError('');
    setCreateSubmitting(true);
    try {
      const payload = {
        fullName: newFullName.trim(),
        username: newUsername.trim().toLowerCase(),
        email: newEmail.trim().toLowerCase(),
        password: newPassword,
        role: isPatron ? newRole : 'Member',
        teamId: (isPatron && newRole === 'Patron') ? null : Number(newTeamId || currentUser?.teamId),
        permissions: newRole === 'Member' ? newPerms : undefined,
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
                                  <span>{flag.label}</span>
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
                    <td colSpan={6} className="um-empty">Kayıtlı kullanıcı bulunamadı.</td>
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

      {/* Yeni Kullanıcı Oluşturma Modalı */}
      {isCreateOpen && (
        <div className="modal-backdrop" onClick={() => setIsCreateOpen(false)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 540 }}>
            <div className="modal-header">
              <div className="modal-title-wrap">
                <h2 className="modal-title">Yeni Kullanıcı Oluştur</h2>
              </div>
              <button type="button" className="modal-close-btn" onClick={() => setIsCreateOpen(false)}>
                <IconClose width={18} height={18} />
              </button>
            </div>

            {createError && <div className="modal-error">{createError}</div>}

            <form className="modal-form" onSubmit={handleCreateSubmit}>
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
                    value={isPatron ? newRole : 'Member'}
                    disabled={!isPatron}
                    onChange={(e) => setNewRole(e.target.value)}
                  >
                    <option value="Member">Member (Ekip Üyesi)</option>
                    {isPatron && <option value="Leader">Leader (Takım Lideri)</option>}
                    {isPatron && <option value="Patron">Patron (Admin)</option>}
                  </select>
                </div>

                {(!isPatron || newRole !== 'Patron') && (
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

              {newRole === 'Member' && (
                <div className="form-group">
                  <label>Başlangıç Granüler Yetkileri</label>
                  <div className="um-modal-perms">
                    {PERM_FLAGS.map((flag) => (
                      <label key={flag.key} className="um-checkbox-label">
                        <input
                          type="checkbox"
                          checked={Boolean(newPerms[flag.key])}
                          onChange={(e) =>
                            setNewPerms((prev) => ({ ...prev, [flag.key]: e.target.checked }))
                          }
                        />
                        <span>{flag.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div className="modal-footer">
                <button type="button" className="btn-cancel" onClick={() => setIsCreateOpen(false)}>
                  Vazgeç
                </button>
                <button type="submit" className="btn-primary" disabled={createSubmitting}>
                  {createSubmitting ? 'Oluşturuluyor...' : 'Kullanıcıyı Oluştur'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Geçici Şifre Sıfırlama Modalı */}
      {resetTarget && (
        <div className="modal-backdrop" onClick={() => setResetTarget(null)}>
          <div className="modal-content" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440 }}>
            <div className="modal-header">
              <div className="modal-title-wrap">
                <h2 className="modal-title">Geçici Şifre Ata</h2>
              </div>
              <button type="button" className="modal-close-btn" onClick={() => setResetTarget(null)}>
                <IconClose width={18} height={18} />
              </button>
            </div>

            {resetError && <div className="modal-error">{resetError}</div>}

            <form className="modal-form" onSubmit={handleResetPasswordSubmit}>
              <p style={{ fontSize: '0.86rem', color: '#475569', margin: 0 }}>
                <strong>{resetTarget.fullName}</strong> (@{resetTarget.username}) için yeni geçici şifre belirleyin. Mevcut tüm oturumlar kapatılır ve ilk girişte şifre değişimi zorunlu tutulur.
              </p>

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

              <div className="modal-footer">
                <button type="button" className="btn-cancel" onClick={() => setResetTarget(null)}>
                  Vazgeç
                </button>
                <button type="submit" className="btn-primary" disabled={resetSubmitting}>
                  {resetSubmitting ? 'Kaydediliyor...' : 'Şifreyi Sıfırla'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
