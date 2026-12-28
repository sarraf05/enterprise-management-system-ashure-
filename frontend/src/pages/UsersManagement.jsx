import React, { useState, useEffect, useCallback } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { usersApi, teamsApi, auditApi, tagsApi, departmentsApi, rolesApi } from '../services/api';
import { useAuth } from '../context/AuthContext';
import WideModal from '../components/WideModal';
import UserManageModal from '../components/UserManageModal';
import AuditChangesPanel from '../components/AuditChangesPanel';
import OrgChartView from '../components/OrgChartView';
import ActionMenu from '../components/ActionMenu';
import TagSelector, { TagBadges } from '../components/TagSelector';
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
  IconEdit,
  IconLock,
  IconBuilding,
  IconGitBranch,
  IconClock,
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

function formatRelativeMeta(value) {
  if (!value) return '';
  const d = new Date(String(value).includes('T') ? value : `${String(value).replace(' ', 'T')}Z`);
  if (Number.isNaN(d.getTime())) return '';
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return 'az önce';
  if (diffMin < 60) return `${diffMin} dk önce`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} sa önce`;
  return d.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function generateTempPassword() {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnpqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%&*';
  const all = upper + lower + digits + symbols;
  const pick = (str) => str[Math.floor(Math.random() * str.length)];
  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  for (let i = 0; i < 8; i += 1) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

export default function UsersManagement() {
  const { user: currentUser, isPatron, isAdminOrLeader, canViewSubordinateAudit, hierarchyLevel } = useAuth();
  const canViewChanges = isPatron || canViewSubordinateAudit;
  const [searchParams, setSearchParams] = useSearchParams();
  const urlTab = searchParams.get('tab');
  const resolveTab = (t) => {
    if (t === 'changes' && canViewChanges) return 'changes';
    if (t === 'audit') return 'audit';
    if (t === 'departments') return 'departments';
    if (t === 'pending') return 'pending';
    if (t === 'org-chart') return 'org-chart';
    return 'users';
  };
  const [activeTab, setActiveTab] = useState(resolveTab(urlTab));

  const [users, setUsers] = useState([]);
  const [teams, setTeams] = useState([]);
  const [orgTags, setOrgTags] = useState([]);
  const [orgDepartments, setOrgDepartments] = useState([]);
  const [orgRoles, setOrgRoles] = useState([]);
  const [auditLogs, setAuditLogs] = useState([]);
  const [auditUnreadCount, setAuditUnreadCount] = useState(0);
  const [manageTarget, setManageTarget] = useState(null);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState('');

  // Create user modal (Minimal: Ad Soyad + Kullanıcı Adı + Geçici Şifre)
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [newFullName, setNewFullName] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(true);
  const [newRole, setNewRole] = useState('Member');
  const [newRoleDefinitionId, setNewRoleDefinitionId] = useState('');
  const [newDeptIds, setNewDeptIds] = useState([]);
  const [newTeamId, setNewTeamId] = useState('');
  const [newTagIds, setNewTagIds] = useState([]);
  const [newDailyLimit, setNewDailyLimit] = useState('');
  const [newPerms, setNewPerms] = useState({ ...EMPTY_PERMS });
  const [createSubmitting, setCreateSubmitting] = useState(false);
  const [createError, setCreateError] = useState('');

  // One-time copyable credentials card after creation / reset
  const [credentialCard, setCredentialCard] = useState(null);
  const [credCopied, setCredCopied] = useState(false);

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
      const promises = [
        usersApi.getAll(),
        teamsApi.getAll(),
        usersApi.getAuditLogs(120),
        tagsApi.getAll().catch(() => []),
        departmentsApi.getAll().catch(() => []),
        rolesApi.getAll().catch(() => []),
      ];
      if (canViewChanges) {
        promises.push(auditApi.getChanges('leader', 1).catch(() => ({ unreadLeaderCount: 0 })));
      }
      const [usersData, teamsData, logsData, tagsData, deptsData, rolesData, changesMeta] = await Promise.all(promises);
      setUsers(usersData);
      setTeams(teamsData);
      setAuditLogs(logsData);
      setOrgTags(Array.isArray(tagsData) ? tagsData : []);
      setOrgDepartments(Array.isArray(deptsData) ? deptsData : []);
      setOrgRoles(Array.isArray(rolesData) ? rolesData : []);
      if (canViewChanges && changesMeta) {
        setAuditUnreadCount(Number(changesMeta.unreadLeaderCount ?? 0));
      }
      if (teamsData.length > 0 && !newTeamId) {
        setNewTeamId(String(currentUser?.teamId || teamsData[0].id));
      }
    } catch (err) {
      setError(err.message || 'Kullanıcı yönetimi verileri yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, [isAdminOrLeader, canViewChanges, currentUser?.teamId, newTeamId]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  useEffect(() => {
    setActiveTab(resolveTab(urlTab));
  }, [urlTab, canViewChanges]);

  useEffect(() => {
    const onOrgUpdated = () => loadData();
    const onAuditSeen = () => setAuditUnreadCount(0);
    window.addEventListener('ashure:org-updated', onOrgUpdated);
    window.addEventListener('ashure:audit-seen', onAuditSeen);
    return () => {
      window.removeEventListener('ashure:org-updated', onOrgUpdated);
      window.removeEventListener('ashure:audit-seen', onAuditSeen);
    };
  }, [loadData]);

  useEffect(() => {
    if (!isAdminOrLeader) return;
    if (searchParams.get('action') === 'create-user') {
      setNewFullName('');
      setNewUsername('');
      setNewPassword(generateTempPassword());
      setShowNewPassword(true);
      setNewRole('Member');
      setNewRoleDefinitionId('');
      setNewDeptIds([]);
      setNewTeamId(isPatron ? '' : String(currentUser?.teamId || teams[0]?.id || ''));
      setNewTagIds([]);
      setNewDailyLimit('');
      setNewPerms({ ...EMPTY_PERMS });
      setCreateError('');
      setIsCreateOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('action');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, setSearchParams, isAdminOrLeader, isPatron, currentUser?.teamId, teams]);

  const handleSelectTab = (tab) => {
    setActiveTab(tab);
    if (tab === 'users') {
      setSearchParams({});
    } else {
      setSearchParams({ tab });
    }
  };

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
    setNewPassword(generateTempPassword());
    setShowNewPassword(true);
    setNewRole('Member');
    setNewRoleDefinitionId('');
    setNewDeptIds([]);
    setNewTeamId(isPatron ? '' : String(currentUser?.teamId || teams[0]?.id || ''));
    setNewTagIds([]);
    setNewDailyLimit('');
    setNewPerms({ ...EMPTY_PERMS });
    setCreateError('');
    setIsCreateOpen(true);
  };

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    setCreateError('');

    let parsedLimit = null;
    if (newDailyLimit.trim() !== '') {
      const n = Number(newDailyLimit);
      if (!Number.isInteger(n) || n < 1 || n > 100) {
        setCreateError('Günlük SP limiti boş (Limit Atanmadı) veya 1 ile 100 arasında bir tam sayı olmalıdır.');
        return;
      }
      parsedLimit = n;
    }

    setCreateSubmitting(true);
    try {
      const effectiveRole = isPatron ? newRole : 'Member';
      const chosenTeamId =
        effectiveRole === 'Patron'
          ? null
          : isPatron
            ? (newTeamId ? Number(newTeamId) : null)
            : Number(currentUser?.teamId);
      const cleanUsername = newUsername.trim().toLowerCase();
      const payload = {
        fullName: newFullName.trim(),
        username: cleanUsername,
        password: newPassword,
        role: effectiveRole,
        roleDefinitionId: newRoleDefinitionId ? Number(newRoleDefinitionId) : undefined,
        departments: newDeptIds.map((id, idx) => ({ departmentId: Number(id), isPrimary: idx === 0 })),
        teamId: chosenTeamId,
        tagIds: newTagIds,
        dailyLimit: parsedLimit,
        permissions: effectiveRole === 'Member' ? newPerms : undefined,
      };
      const createdUser = await usersApi.create(payload);
      setIsCreateOpen(false);
      setCredCopied(false);
      setCredentialCard({
        title: 'Kullanıcı Oluşturuldu — Tek Seferlik Giriş Bilgileri',
        fullName: createdUser?.fullName || newFullName.trim(),
        username: createdUser?.username || cleanUsername,
        tempPassword: newPassword,
      });
      setFeedback('Kullanıcı oluşturuldu. İlk girişte şifre değişimi ve e-posta kurulumu zorunludur.');
      window.dispatchEvent(new CustomEvent('ashure:org-updated'));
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
      window.dispatchEvent(new CustomEvent('ashure:org-updated'));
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
      window.dispatchEvent(new CustomEvent('ashure:org-updated'));
      const logsData = await usersApi.getAuditLogs(120);
      setAuditLogs(logsData);
    } catch (err) {
      setError(err.message || 'Yetki güncellenemedi.');
    }
  };

  const handleSaveDailyLimit = async (target) => {
    let parsed = null;
    if (editingLimitValue.trim() !== '') {
      const n = Number(editingLimitValue);
      if (!Number.isInteger(n) || n < 1 || n > 100) {
        setError('Günlük SP limiti boş (Limit Atanmadı) veya 1 ile 100 arasında bir tam sayı olmalıdır.');
        return;
      }
      parsed = n;
    }
    setSavingLimit(true);
    setError('');
    setFeedback('');
    try {
      const updated = await usersApi.updateDailyLimit(target.id, parsed);
      setUsers((prev) =>
        prev.map((u) => (u.id === target.id ? { ...u, ...updated, dailyLimit: parsed } : u))
      );
      setEditingLimitUserId(null);
      setFeedback(
        parsed === null
          ? `${target.fullName} günlük SP limiti kaldırıldı (Limit Atanmadı).`
          : `${target.fullName} günlük SP limiti ${parsed} olarak güncellendi.`
      );
      window.dispatchEvent(new CustomEvent('ashure:org-updated'));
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
      setCredCopied(false);
      setCredentialCard({
        title: 'Geçici Şifre Sıfırlandı — Tek Seferlik Bilgiler',
        fullName: resetTarget.fullName,
        username: resetTarget.username,
        tempPassword: resetPasswordVal,
      });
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

  const handleCopyCredentials = async () => {
    if (!credentialCard) return;
    const text = `ASHURE Giriş Bilgileri\nAd Soyad: ${credentialCard.fullName}\nKullanıcı Adı: ${credentialCard.username}\nGeçici Şifre: ${credentialCard.tempPassword}`;
    try {
      await navigator.clipboard.writeText(text);
      setCredCopied(true);
    } catch {
      setCredCopied(false);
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
          onClick={() => handleSelectTab('users')}
        >
          <IconUsers width={16} height={16} />
          <span>Dizin ({users.length})</span>
        </button>
        <button
          type="button"
          className={`um-tab ${activeTab === 'pending' ? 'active' : ''}`}
          onClick={() => handleSelectTab('pending')}
        >
          <IconClock width={16} height={16} />
          <span>Bekleyen Hesaplar ({users.filter((u) => u.mustChangePassword || u.profileCompleted === false).length})</span>
        </button>
        <button
          type="button"
          className={`um-tab ${activeTab === 'departments' ? 'active' : ''}`}
          onClick={() => handleSelectTab('departments')}
        >
          <IconBuilding width={16} height={16} />
          <span>Departmanlar ({orgDepartments.length})</span>
        </button>
        <button
          type="button"
          className={`um-tab ${activeTab === 'org-chart' ? 'active' : ''}`}
          onClick={() => handleSelectTab('org-chart')}
        >
          <IconGitBranch width={16} height={16} />
          <span>Organizasyon Şeması</span>
        </button>
        {canViewChanges && (
          <button
            type="button"
            className={`um-tab ${activeTab === 'changes' ? 'active' : ''}`}
            onClick={() => handleSelectTab('changes')}
          >
            <IconHistory width={16} height={16} />
            <span>Değişiklik Geçmişi</span>
            {auditUnreadCount > 0 && (
              <span className="um-tab-badge tabular-nums">
                {auditUnreadCount > 99 ? '99+' : auditUnreadCount}
              </span>
            )}
          </button>
        )}
        <button
          type="button"
          className={`um-tab ${activeTab === 'audit' ? 'active' : ''}`}
          onClick={() => handleSelectTab('audit')}
        >
          <IconShield width={16} height={16} />
          <span>Denetim Kayıtları ({auditLogs.length})</span>
        </button>
      </div>

      {activeTab === 'changes' && canViewChanges ? (
        <AuditChangesPanel />
      ) : activeTab === 'org-chart' ? (
        <OrgChartView embedded />
      ) : activeTab === 'departments' ? (
        <div className="um-card">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 18px', borderBottom: '1px solid #F1F5F9' }}>
            <strong style={{ fontSize: '0.94rem', color: '#0F172A' }}>Şirket Departmanları ({orgDepartments.length})</strong>
            {isPatron && (
              <Link to="/settings?tab=departments" className="btn-secondary" style={{ fontSize: '0.8rem', padding: '6px 12px' }}>
                Departmanları Düzenle
              </Link>
            )}
          </div>
          <div className="um-table-wrap">
            <table className="um-table">
              <thead>
                <tr>
                  <th>Departman</th>
                  <th>Üst Departman</th>
                  <th>Çalışan Sayısı</th>
                </tr>
              </thead>
              <tbody>
                {orgDepartments.map((d) => {
                  const memberCount = users.filter((u) => Array.isArray(u.departments) && u.departments.some((ud) => Number(ud.id) === Number(d.id))).length;
                  return (
                    <tr key={d.id}>
                      <td>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
                          <span className="dept-chip-dot" style={{ background: d.color || '#0078D4' }} />
                          <span>{d.name}</span>
                        </span>
                      </td>
                      <td>{d.parentName || 'Ana Departman'}</td>
                      <td className="tabular-nums">{memberCount}</td>
                    </tr>
                  );
                })}
                {orgDepartments.length === 0 && (
                  <tr>
                    <td colSpan={3} className="um-empty">Departman tanımlanmamış.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : loading ? (
        <div className="um-card um-empty">Veriler yükleniyor...</div>
      ) : activeTab === 'users' || activeTab === 'pending' ? (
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
                {(activeTab === 'pending'
                  ? users.filter((u) => u.mustChangePassword || u.profileCompleted === false)
                  : users
                ).map((u) => {
                  const isSelf = u.id === currentUser?.id;
                  const userTeams = Array.isArray(u.teams) && u.teams.length > 0 ? u.teams : [];
                  const leaderManagedIds = Array.isArray(currentUser?.leadingTeamIds)
                    ? currentUser.leadingTeamIds.map(Number)
                    : currentUser?.teamId
                      ? [Number(currentUser.teamId)]
                      : [];
                  const targetInLeaderTeam =
                    Number(u.teamId) === Number(currentUser?.teamId) ||
                    userTeams.some((t) => leaderManagedIds.includes(Number(t.id)));
                  const canManageTarget =
                    isPatron || (u.role === 'Member' && targetInLeaderTeam);
                  const showPatronOnlyBadge =
                    !isPatron && (u.role === 'Leader' || u.role === 'Patron');
                  const isEditingLimit = editingLimitUserId === u.id;
                  const hasLimit =
                    u.dailyLimit !== null &&
                    u.dailyLimit !== undefined &&
                    Number(u.dailyLimit) > 0;
                  return (
                    <tr key={u.id}>
                      <td>
                        <div className="um-user-name" style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span>{u.fullName}</span>
                          <TagBadges tags={u.tags} max={3} compact />
                        </div>
                        <div className="um-user-meta">
                          @{u.username}
                          {u.email ? ` · ${u.email}` : ' · E-posta bekleniyor'}
                          {u.title ? ` · ${u.title}` : ''}
                        </div>
                        {isPatron && u.lastModified && (
                          <div className="um-last-mod-line">
                            <IconHistory width={11} height={11} />
                            <span>
                              Son güncelleyen: {u.lastModified.actorName} ({u.lastModified.actorRole || 'Patron'}) ·{' '}
                              {formatRelativeMeta(u.lastModified.createdAt)}
                            </span>
                          </div>
                        )}
                      </td>
                      <td>
                        <span className={`um-role-badge um-role-badge--${u.role.toLowerCase()} tabular-nums`}>
                          <IconShield width={12} height={12} />
                          <span>{u.roleName || ROLE_LABELS[u.role] || u.role}</span>
                          {u.hierarchyLevel ? <span>· Lv {u.hierarchyLevel}</span> : null}
                        </span>
                        {Array.isArray(u.departments) && u.departments.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4 }}>
                            {u.departments.slice(0, 2).map((d) => (
                              <span key={d.id} className="dept-chip" style={{ fontSize: '0.67rem', padding: '1px 6px' }}>
                                <span className="dept-chip-dot" style={{ background: d.color || '#0078D4' }} />
                                {d.name}
                              </span>
                            ))}
                          </div>
                        )}
                      </td>
                      <td>
                        {u.role === 'Patron' ? (
                          <span>Tüm Şirket</span>
                        ) : userTeams.length > 0 ? (
                          <div className="um-team-chips">
                            {userTeams.map((t) => (
                              <span key={t.id} className="um-team-chip">
                                {t.name}
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span>{u.teamName || '-'}</span>
                        )}
                      </td>
                      <td>
                        {isEditingLimit ? (
                          <div className="um-limit-edit-row">
                            <input
                              type="number"
                              min="1"
                              max="100"
                              className="um-limit-input"
                              placeholder="Boş"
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
                            <span className={!hasLimit ? 'um-limit-unset' : ''}>
                              {hasLimit ? `${Number(u.dailyLimit)} SP` : 'Limit Atanmadı'}
                            </span>
                            {canManageTarget && (
                              <button
                                type="button"
                                className="um-limit-edit-link"
                                onClick={() => {
                                  setEditingLimitUserId(u.id);
                                  setEditingLimitValue(hasLimit ? String(Number(u.dailyLimit)) : '');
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
                        {(u.mustChangePassword || u.profileCompleted === false) && (
                          <span className="um-mcp-pill">İlk Giriş / Profil Bekliyor</span>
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
                        <div className="um-actions" style={{ justifyContent: 'flex-end' }}>
                          {canManageTarget && (
                            <button
                              type="button"
                              className="icon-btn icon-btn--primary"
                              title="Düzenle / Yönet"
                              aria-label="Düzenle ve yönet"
                              onClick={() => setManageTarget(u)}
                            >
                              <IconEdit width={15} height={15} />
                            </button>
                          )}
                          {showPatronOnlyBadge && (
                            <span className="um-patron-only-badge">
                              <IconLock width={11} height={11} />
                              <span>Yalnızca Patron</span>
                            </span>
                          )}
                          {canManageTarget && !isSelf && (
                            <ActionMenu
                              ariaLabel={`${u.fullName} işlemleri`}
                              items={[
                                {
                                  key: 'edit',
                                  label: 'Düzenle / Yönet',
                                  icon: <IconEdit width={14} height={14} />,
                                  onClick: () => setManageTarget(u),
                                },
                                {
                                  key: 'reset',
                                  label: 'Şifre Sıfırla',
                                  icon: <IconKey width={14} height={14} />,
                                  onClick: () => {
                                    setResetTarget(u);
                                    setResetPasswordVal('');
                                    setResetError('');
                                  },
                                },
                                { divider: true },
                                {
                                  key: 'toggle',
                                  label: u.isActive ? 'Pasifleştir' : 'Aktifleştir',
                                  danger: u.isActive,
                                  onClick: () => handleToggleStatus(u),
                                },
                              ]}
                            />
                          )}
                          {isSelf && !canManageTarget && <span className="um-user-meta">Aktif Oturum</span>}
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

            <div className="form-group">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <label htmlFor="u-password" style={{ margin: 0 }}>Geçici Şifre *</label>
                <div style={{ display: 'inline-flex', gap: 8 }}>
                  <button
                    type="button"
                    className="um-quick-btn"
                    onClick={() => setShowNewPassword((v) => !v)}
                  >
                    {showNewPassword ? 'Gizle' : 'Göster'}
                  </button>
                  <button
                    type="button"
                    className="um-quick-btn"
                    onClick={() => setNewPassword(generateTempPassword())}
                  >
                    Rastgele Üret
                  </button>
                </div>
              </div>
              <input
                id="u-password"
                type={showNewPassword ? 'text' : 'password'}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="En az 10 karakter (büyük/küçük harf, rakam)"
                required
              />
              <span className="um-user-meta" style={{ marginTop: 4, display: 'block' }}>
                E-posta, telefon ve biyografi kullanıcı ilk giriş yaptığında kendi tarafından tamamlanır.
              </span>
            </div>

            <div className="form-row-two">
              <div className="form-group">
                <label htmlFor="u-role">Organizasyon Rolü & Seviye</label>
                {orgRoles.length > 0 ? (
                  <select
                    id="u-role"
                    value={newRoleDefinitionId}
                    onChange={(e) => {
                      setNewRoleDefinitionId(e.target.value);
                      const chosen = orgRoles.find((r) => String(r.id) === e.target.value);
                      if (chosen) {
                        setNewRole(chosen.isPatron ? 'Patron' : Number(chosen.hierarchyLevel) >= 45 ? 'Leader' : 'Member');
                      }
                    }}
                  >
                    <option value="">Varsayılan (Ekip Üyesi)</option>
                    {orgRoles
                      .filter((r) => isPatron || Number(r.hierarchyLevel) < hierarchyLevel)
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name} · Lv {r.hierarchyLevel}
                        </option>
                      ))}
                  </select>
                ) : (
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
                )}
              </div>

              <div className="form-group">
                <label htmlFor="u-daily-limit">Günlük SP Limiti (Opsiyonel)</label>
                <input
                  id="u-daily-limit"
                  type="number"
                  min="1"
                  max="100"
                  step="1"
                  placeholder="Limit Atanmadı"
                  value={newDailyLimit}
                  onChange={(e) => setNewDailyLimit(e.target.value)}
                />
              </div>
            </div>

            {effectiveCreateRole !== 'Patron' && (
              <div className="form-group">
                <label htmlFor="u-team">Ekip (Opsiyonel)</label>
                <select
                  id="u-team"
                  value={isPatron ? newTeamId : String(currentUser?.teamId || '')}
                  disabled={!isPatron}
                  onChange={(e) => setNewTeamId(e.target.value)}
                >
                  {isPatron && <option value="">Şimdi ekip atama (Opsiyonel)</option>}
                  {teams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="form-group">
              <TagSelector
                label="Etiket / Unvanlar (Opsiyonel)"
                selectedTagIds={newTagIds}
                onChange={setNewTagIds}
                availableTags={orgTags}
                onTagsUpdated={setOrgTags}
                canCreate={isAdminOrLeader}
              />
            </div>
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
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
              <label htmlFor="reset-pw" style={{ margin: 0 }}>Yeni Geçici Şifre *</label>
              <button
                type="button"
                className="um-quick-btn"
                onClick={() => setResetPasswordVal(generateTempPassword())}
              >
                Rastgele Üret
              </button>
            </div>
            <input
              id="reset-pw"
              type="text"
              value={resetPasswordVal}
              onChange={(e) => setResetPasswordVal(e.target.value)}
              placeholder="En az 10 karakter (büyük/küçük harf, rakam)"
              required
              autoFocus
            />
          </div>
        </div>
      </WideModal>

      {/* Tek Seferlik Giriş Bilgileri Kartı */}
      <WideModal
        isOpen={Boolean(credentialCard)}
        size="compact"
        title={credentialCard?.title || 'Giriş Bilgileri'}
        subtitle="Bu geçici şifre yalnızca şimdi gösterilir. Lütfen kullanıcıya güvenli şekilde iletin."
        icon={
          <span className="um-modal-icon">
            <IconKey width={17} height={17} />
          </span>
        }
        onClose={() => setCredentialCard(null)}
        footer={
          <>
            <button type="button" className="btn-cancel" onClick={handleCopyCredentials}>
              <IconCheck width={14} height={14} />
              <span>{credCopied ? 'Kopyalandı' : 'Bilgileri Kopyala'}</span>
            </button>
            <button type="button" className="btn-primary" onClick={() => setCredentialCard(null)}>
              Tamam
            </button>
          </>
        }
      >
        {credentialCard && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ padding: 14, borderRadius: 12, background: '#F8FAFC', border: '1px solid #E2E8F0', fontSize: 13.5, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div><strong>Ad Soyad:</strong> {credentialCard.fullName}</div>
              <div><strong>Kullanıcı Adı:</strong> <code>{credentialCard.username}</code></div>
              <div><strong>Geçici Şifre:</strong> <code>{credentialCard.tempPassword}</code></div>
            </div>
            <div className="um-user-meta">
              Kullanıcı bu bilgilerle giriş yaptığında yeni kalıcı şifre ve e-posta adresini tanımlamadan çalışma alanına erişemez.
            </div>
          </div>
        )}
      </WideModal>

      {/* Birleşik Kullanıcı Düzenleme / Ekip & Liderlik / Yetki Modalı */}
      <UserManageModal
        isOpen={Boolean(manageTarget)}
        user={manageTarget}
        teams={teams}
        allUsers={users}
        onClose={() => setManageTarget(null)}
        onSaved={async () => {
          await loadData();
        }}
      />
    </div>
  );
}
