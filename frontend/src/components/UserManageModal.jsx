import React, { useState, useEffect, useMemo, useCallback } from 'react';
import WideModal from './WideModal';
import { usersApi, teamsApi, tagsApi, departmentsApi, rolesApi } from '../services/api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import TagSelector from './TagSelector';
import {
  IconEdit,
  IconUsers,
  IconShield,
  IconAlert,
  IconInfo,
  IconHistory,
  IconLock,
  IconClose,
  IconEpic,
  IconFeature,
  IconUserStory,
  IconCalendar,
  IconLink,
  IconArrowRight,
  IconCheck,
  IconKey,
} from './Icons';
import './UserManageModal.css';

const PERM_FLAGS = [
  {
    key: 'canCreateEpic',
    label: 'Epic Oluşturma',
    description: 'Stratejik üst seviye Epic kayıtları oluşturabilir ve yönetebilir.',
    Icon: IconEpic,
  },
  {
    key: 'canCreateFeature',
    label: 'Feature Oluşturma',
    description: 'Epic altında modül ve özellik (Feature) tanımlayabilir.',
    Icon: IconFeature,
  },
  {
    key: 'canCreateUserStory',
    label: 'User Story Oluşturma',
    description: 'Puanlanabilir kullanıcı hikayeleri oluşturup planlayabilir.',
    Icon: IconUserStory,
  },
  {
    key: 'canCreateSprint',
    label: 'Sprint Yönetimi',
    description: 'Yeni sprint açabilir, kapatabilir ve arşivden çıkarabilir.',
    Icon: IconCalendar,
  },
  {
    key: 'canManageDependencies',
    label: 'Bağımlılık Yönetimi',
    description: 'Birimler arası bağımlılık talebi oluşturabilir ve güncelleyebilir.',
    Icon: IconLink,
  },
  {
    key: 'canViewSubordinateAudit',
    label: 'Ast Denetim Kayıtları',
    description: 'Kendi hiyerarşi seviyesinin altındaki değişiklik geçmişini görüntüleyebilir.',
    Icon: IconHistory,
  },
];

const EMPTY_PERMS = {
  canCreateEpic: false,
  canCreateFeature: false,
  canCreateUserStory: false,
  canCreateSprint: false,
  canManageDependencies: false,
  canViewSubordinateAudit: false,
};

const ALL_PERMS = {
  canCreateEpic: true,
  canCreateFeature: true,
  canCreateUserStory: true,
  canCreateSprint: true,
  canManageDependencies: true,
  canViewSubordinateAudit: true,
};

const ROLE_LABELS = {
  Patron: 'Patron (Admin)',
  Leader: 'Takım Lideri (Leader)',
  Member: 'Ekip Üyesi (Member)',
};

function formatRelativeOrDate(value) {
  if (!value) return '';
  const normalized = String(value).includes('T')
    ? String(value)
    : `${String(value).replace(' ', 'T')}Z`;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return '';
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return 'az önce';
  if (diffMin < 60) return `${diffMin} dk önce`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours} sa önce`;
  return d.toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

export default function UserManageModal({
  isOpen,
  user: targetUser,
  teams: passedTeams = [],
  allUsers: passedAllUsers = [],
  initialTab = 'profile',
  onClose,
  onSaved,
}) {
  const { user: currentUser, isPatron, isLeader } = useAuth();
  const toast = useToast();

  const [activeTab, setActiveTab] = useState(initialTab || 'profile');
  const [teams, setTeams] = useState(passedTeams);
  const [allUsers, setAllUsers] = useState(passedAllUsers);
  const [memberships, setMemberships] = useState([]);
  const [loadingMemberships, setLoadingMemberships] = useState(false);

  // Tab 1: Profile & Limit
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [bio, setBio] = useState('');
  const [selectedTagIds, setSelectedTagIds] = useState([]);
  const [orgTags, setOrgTags] = useState([]);
  const [orgDepartments, setOrgDepartments] = useState([]);
  const [orgRoles, setOrgRoles] = useState([]);
  const [selectedDeptIds, setSelectedDeptIds] = useState([]);
  const [roleDefinitionId, setRoleDefinitionId] = useState('');
  const [title, setTitle] = useState('');
  const [skills, setSkills] = useState('');
  const [notes, setNotes] = useState('');
  const [dailyLimitDraft, setDailyLimitDraft] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [role, setRole] = useState('Member');
  const [profileSaving, setProfileSaving] = useState(false);
  const [profileError, setProfileError] = useState('');
  // Inline Temp Password Reset
  const [tempPwDraft, setTempPwDraft] = useState('');
  const [tempPwResetting, setTempPwResetting] = useState(false);
  const [tempPwResult, setTempPwResult] = useState('');

  // Tab 2: Member M:N Team actions
  const [memberMode, setMemberMode] = useState('transfer'); // transfer | add | remove
  const [sourceTeamId, setSourceTeamId] = useState('');
  const [targetTeamId, setTargetTeamId] = useState('');
  const [memberSaving, setMemberSaving] = useState(false);
  const [memberError, setMemberError] = useState('');

  // Tab 2: Patron Leader assignment / transfer
  const [leaderTargetTeamId, setLeaderTargetTeamId] = useState('');
  const [previousLeaderAction, setPreviousLeaderAction] = useState('demote');
  const [previousLeaderTargetTeamId, setPreviousLeaderTargetTeamId] = useState('');
  const [sourceTeamAction, setSourceTeamAction] = useState('leave_empty');
  const [sourceTeamReplacementUserId, setSourceTeamReplacementUserId] = useState('');
  const [leaderSaving, setLeaderSaving] = useState(false);
  const [leaderError, setLeaderError] = useState('');

  // Tab 3: Permissions (RBAC)
  const [perms, setPerms] = useState({ ...EMPTY_PERMS });
  const [permsSaving, setPermsSaving] = useState(false);
  const [permsError, setPermsError] = useState('');

  const targetId = targetUser?.userId ?? targetUser?.id ?? null;
  const isSelf = Boolean(targetId && Number(targetId) === Number(currentUser?.id));
  const targetRole = targetUser?.role || 'Member';
  const actorLv = Number(currentUser?.hierarchyLevel ?? (isPatron ? 100 : isLeader ? 45 : 25));
  const targetLv = Number(targetUser?.hierarchyLevel ?? (targetRole === 'Patron' ? 100 : targetRole === 'Leader' ? 45 : 25));
  const canEditTarget = isPatron || (actorLv > targetLv && (isLeader || actorLv >= 60));

  const notifyOrgUpdated = useCallback(() => {
    window.dispatchEvent(new CustomEvent('ashure:org-updated'));
  }, []);

  const loadContextData = useCallback(async () => {
    if (!isOpen || !targetId) return;
    setLoadingMemberships(true);
    try {
      const promises = [usersApi.getMemberships(targetId)];
      if (!passedTeams || passedTeams.length === 0) promises.push(teamsApi.getAll());
      if (isPatron && (!passedAllUsers || passedAllUsers.length === 0)) promises.push(usersApi.getAll());

      const results = await Promise.all(promises);
      let idx = 0;
      const membershipRes = results[idx++];
      const loadedMemberships = Array.isArray(membershipRes?.teams) ? membershipRes.teams : [];
      setMemberships(loadedMemberships);
      if (loadedMemberships.length > 0) {
        setSourceTeamId(String(loadedMemberships[0].id));
      } else if (targetUser?.teamId) {
        setSourceTeamId(String(targetUser.teamId));
      } else {
        setSourceTeamId('');
      }

      if (!passedTeams || passedTeams.length === 0) {
        const fetchedTeams = Array.isArray(results[idx]) ? results[idx] : [];
        idx += 1;
        setTeams(fetchedTeams);
      } else {
        setTeams(passedTeams);
      }

      if (isPatron && (!passedAllUsers || passedAllUsers.length === 0)) {
        const fetchedUsers = Array.isArray(results[idx]) ? results[idx] : [];
        setAllUsers(fetchedUsers);
      } else {
        setAllUsers(passedAllUsers);
      }
    } catch {
      const fallbackTeams = Array.isArray(targetUser?.teams) ? targetUser.teams : [];
      setMemberships(fallbackTeams);
      setSourceTeamId(fallbackTeams[0]?.id ? String(fallbackTeams[0].id) : String(targetUser?.teamId || ''));
    } finally {
      setLoadingMemberships(false);
    }
  }, [isOpen, targetId, targetUser?.teamId, targetUser?.teams, passedTeams, passedAllUsers, isPatron]);

  useEffect(() => {
    if (!isOpen || !targetUser) return;
    setActiveTab(initialTab || 'profile');
    setFullName(targetUser.fullName || '');
    setUsername(targetUser.username || '');
    setEmail(targetUser.email || '');
    setPhone(targetUser.phone || '');
    setBio(targetUser.bio || '');
    setSelectedTagIds(Array.isArray(targetUser.tags) ? targetUser.tags.map((t) => Number(t.id)) : []);
    setSelectedDeptIds(Array.isArray(targetUser.departments) ? targetUser.departments.map((d) => Number(d.id)) : []);
    setRoleDefinitionId(targetUser.roleDefinitionId ? String(targetUser.roleDefinitionId) : '');
    setTitle(targetUser.title || '');
    setSkills(targetUser.skills || '');
    setNotes(targetUser.notes || '');
    const rawLimit = targetUser.dailyLimit;
    setDailyLimitDraft(
      rawLimit === null || rawLimit === undefined || Number(rawLimit) <= 0 ? '' : String(Number(rawLimit))
    );
    setIsActive(targetUser.isActive !== false);
    setRole(targetUser.role || 'Member');
    setPerms({ ...EMPTY_PERMS, ...(targetUser.permissions || {}) });
    setProfileError('');
    setMemberError('');
    setLeaderError('');
    setPermsError('');
    setTempPwDraft('');
    setTempPwResult('');
    setMemberMode('transfer');
    setTargetTeamId('');
    setLeaderTargetTeamId('');
    setPreviousLeaderAction('demote');
    setPreviousLeaderTargetTeamId('');
    setSourceTeamAction('leave_empty');
    setSourceTeamReplacementUserId('');
    tagsApi.getAll().then((res) => setOrgTags(Array.isArray(res) ? res : [])).catch(() => {});
    departmentsApi.getAll().then((res) => setOrgDepartments(Array.isArray(res) ? res : [])).catch(() => {});
    rolesApi.getAll().then((res) => setOrgRoles(Array.isArray(res) ? res : [])).catch(() => {});
    loadContextData();
  }, [isOpen, targetId, initialTab]); // eslint-disable-line react-hooks/exhaustive-deps

  const availableAddTeams = useMemo(() => {
    const memberIds = new Set(memberships.map((t) => Number(t.id)));
    return teams.filter((t) => !memberIds.has(Number(t.id)));
  }, [teams, memberships]);

  const availableTransferTargets = useMemo(() => {
    return teams.filter((t) => Number(t.id) !== Number(sourceTeamId));
  }, [teams, sourceTeamId]);

  const selectedSourceTeam = useMemo(
    () => memberships.find((t) => Number(t.id) === Number(sourceTeamId)) || null,
    [memberships, sourceTeamId]
  );

  // Leader currently assigned teams
  const currentlyLedTeams = useMemo(
    () => teams.filter((t) => Number(t.leaderUserId) === Number(targetId)),
    [teams, targetId]
  );

  const selectedLeaderTargetTeam = useMemo(
    () => teams.find((t) => Number(t.id) === Number(leaderTargetTeamId)) || null,
    [teams, leaderTargetTeamId]
  );

  const existingTargetLeaderId = selectedLeaderTargetTeam?.leaderUserId
    ? Number(selectedLeaderTargetTeam.leaderUserId)
    : null;
  const hasLeaderConflict =
    Boolean(existingTargetLeaderId) && existingTargetLeaderId !== Number(targetId);

  const conflictingLeaderName = selectedLeaderTargetTeam?.leaderName || 'Mevcut Lider';

  const sourceLedTeamBeingLeft = useMemo(
    () => currentlyLedTeams.find((t) => Number(t.id) !== Number(leaderTargetTeamId)) || null,
    [currentlyLedTeams, leaderTargetTeamId]
  );

  const replacementCandidates = useMemo(() => {
    if (!sourceLedTeamBeingLeft) return [];
    return allUsers.filter(
      (u) =>
        u.isActive !== false &&
        Number(u.id) !== Number(targetId) &&
        Number(u.id) !== existingTargetLeaderId &&
        u.role !== 'Patron'
    );
  }, [allUsers, sourceLedTeamBeingLeft, targetId, existingTargetLeaderId]);

  const otherMoveTeams = useMemo(() => {
    return teams.filter(
      (t) =>
        Number(t.id) !== Number(leaderTargetTeamId) &&
        Number(t.id) !== Number(sourceLedTeamBeingLeft?.id)
    );
  }, [teams, leaderTargetTeamId, sourceLedTeamBeingLeft]);

  const leaderImpactSummary = useMemo(() => {
    if (!selectedLeaderTargetTeam) return null;
    const parts = [];
    parts.push(`${targetUser?.fullName || targetUser?.username} -> ${selectedLeaderTargetTeam.name} lideri olacak`);
    if (hasLeaderConflict) {
      if (previousLeaderAction === 'demote') {
        parts.push(`${conflictingLeaderName} ekip üyesine (Member) düşürülecek`);
      } else if (previousLeaderAction === 'swap') {
        parts.push(
          sourceLedTeamBeingLeft
            ? `${conflictingLeaderName} ile ${sourceLedTeamBeingLeft.name} liderliği takas edilecek (Swap)`
            : `${conflictingLeaderName} ekip üyesine (Member) düşürülecek`
        );
      } else if (previousLeaderAction === 'unassign') {
        parts.push(`${conflictingLeaderName} ekipten çıkarılıp boşa alınacak`);
      } else if (previousLeaderAction === 'move') {
        const dest = teams.find((t) => Number(t.id) === Number(previousLeaderTargetTeamId));
        parts.push(
          dest
            ? `${conflictingLeaderName} -> ${dest.name} ekibine taşınacak`
            : `${conflictingLeaderName} için hedef ekip seçilmelidir`
        );
      }
    }
    if (sourceLedTeamBeingLeft && !(hasLeaderConflict && previousLeaderAction === 'swap')) {
      if (sourceTeamAction === 'assign_replacement') {
        const rep = replacementCandidates.find(
          (u) => Number(u.id) === Number(sourceTeamReplacementUserId)
        );
        parts.push(
          rep
            ? `${sourceLedTeamBeingLeft.name} liderliğine ${rep.fullName} atanacak`
            : `${sourceLedTeamBeingLeft.name} için yeni lider seçilmelidir`
        );
      } else {
        parts.push(`${sourceLedTeamBeingLeft.name} geçici olarak lidersiz bırakılacak`);
      }
    }
    return `${parts.join('; ')}.`;
  }, [
    selectedLeaderTargetTeam,
    targetUser,
    hasLeaderConflict,
    previousLeaderAction,
    conflictingLeaderName,
    sourceLedTeamBeingLeft,
    previousLeaderTargetTeamId,
    teams,
    sourceTeamAction,
    sourceTeamReplacementUserId,
    replacementCandidates,
  ]);

  if (!targetUser) return null;

  const handleSaveProfile = async (e) => {
    if (e) e.preventDefault();
    if (!canEditTarget) return;
    setProfileError('');

    const trimmedName = fullName.trim();
    if (trimmedName.length < 2) {
      setProfileError('Ad Soyad en az 2 karakter olmalıdır.');
      return;
    }

    let parsedLimit = null;
    if (dailyLimitDraft.trim() !== '') {
      const n = Number(dailyLimitDraft);
      if (!Number.isInteger(n) || n < 1 || n > 100) {
        setProfileError('Günlük SP limiti boş (Limit Atanmadı) veya 1–100 arasında tam sayı olmalıdır.');
        return;
      }
      parsedLimit = n;
    }

    setProfileSaving(true);
    try {
      const payload = {
        fullName: trimmedName,
        username: username.trim().toLowerCase(),
        email: email.trim().toLowerCase(),
        phone: phone.trim(),
        bio: bio.trim(),
        tagIds: selectedTagIds,
        title: title.trim(),
        skills: skills.trim(),
        notes: notes.trim(),
        dailyLimit: parsedLimit,
      };
      if (isPatron && !isSelf) {
        payload.isActive = isActive;
        payload.role = role;
      }
      if (!isSelf && roleDefinitionId) {
        payload.roleDefinitionId = Number(roleDefinitionId);
      }
      const res = await usersApi.update(targetId, payload);
      if (canEditTarget && orgDepartments.length > 0) {
        await usersApi.updateDepartments(
          targetId,
          selectedDeptIds.map((deptId, idx) => ({ departmentId: Number(deptId), isPrimary: idx === 0 }))
        ).catch(() => {});
      }
      toast.success(
        parsedLimit === null
          ? `${trimmedName} bilgileri güncellendi (Günlük limit: Limit Atanmadı).`
          : `${trimmedName} bilgileri güncellendi.`
      );
      notifyOrgUpdated();
      if (onSaved) await onSaved(res?.user || res);
      if (onClose) onClose();
    } catch (err) {
      setProfileError(err?.message || 'Kullanıcı bilgileri kaydedilemedi.');
    } finally {
      setProfileSaving(false);
    }
  };

  const generateModalTempPassword = () => {
    const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const lower = 'abcdefghijkmnpqrstuvwxyz';
    const digits = '23456789';
    const symbols = '!@#$%&*';
    const all = upper + lower + digits + symbols;
    const pick = (s) => s[Math.floor(Math.random() * s.length)];
    const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
    for (let i = 0; i < 8; i += 1) chars.push(pick(all));
    setTempPwDraft(chars.join(''));
  };

  const handleTempPasswordReset = async () => {
    if (!tempPwDraft.trim() || tempPwDraft.trim().length < 10) {
      setProfileError('Geçici şifre en az 10 karakter olmalıdır.');
      return;
    }
    setTempPwResetting(true);
    setProfileError('');
    try {
      await usersApi.resetPassword(targetId, tempPwDraft.trim());
      setTempPwResult(tempPwDraft.trim());
      toast.success(`${targetUser.fullName} için yeni geçici şifre atandı.`);
      notifyOrgUpdated();
    } catch (err) {
      setProfileError(err?.message || 'Geçici şifre sıfırlanamadı.');
    } finally {
      setTempPwResetting(false);
    }
  };

  const handleSaveMemberTeam = async () => {
    setMemberError('');
    const payload = { mode: memberMode };
    if (memberMode === 'transfer') {
      if (!sourceTeamId || !targetTeamId) {
        setMemberError('Lütfen kaynak ve hedef ekipleri seçiniz.');
        return;
      }
      payload.sourceTeamId = Number(sourceTeamId);
      payload.targetTeamId = Number(targetTeamId);
    } else if (memberMode === 'add') {
      if (!targetTeamId) {
        setMemberError('Lütfen dahil edilecek ekibi seçiniz.');
        return;
      }
      payload.targetTeamId = Number(targetTeamId);
    } else if (memberMode === 'remove') {
      if (!sourceTeamId) {
        setMemberError('Lütfen çıkarılacak ekibi seçiniz.');
        return;
      }
      payload.sourceTeamId = Number(sourceTeamId);
    }

    setMemberSaving(true);
    try {
      const res = await usersApi.manageTeamMembership(targetId, payload);
      const warnCount = Number(res?.openWorkItemsWarningCount || 0);
      if (warnCount > 0) {
        toast.warning(res?.message || `İşlem tamamlandı. ${warnCount} adet açık iş korundu.`);
      } else {
        toast.success(res?.message || 'Ekip üyeliği güncellendi.');
      }
      setTargetTeamId('');
      notifyOrgUpdated();
      await loadContextData();
      if (onSaved) await onSaved(res?.user || res);
    } catch (err) {
      setMemberError(err?.message || 'Ekip üyeliği güncellenemedi.');
    } finally {
      setMemberSaving(false);
    }
  };

  const handleAssignLeader = async () => {
    if (!isPatron) return;
    setLeaderError('');
    if (!leaderTargetTeamId) {
      setLeaderError('Lütfen lider atanacak hedef ekibi seçiniz.');
      return;
    }
    if (hasLeaderConflict && previousLeaderAction === 'move' && !previousLeaderTargetTeamId) {
      setLeaderError('Önceki liderin taşınacağı ekibi seçiniz.');
      return;
    }
    if (
      sourceLedTeamBeingLeft &&
      !(hasLeaderConflict && previousLeaderAction === 'swap') &&
      sourceTeamAction === 'assign_replacement' &&
      !sourceTeamReplacementUserId
    ) {
      setLeaderError('Boşalacak ekip için yeni bir lider seçiniz.');
      return;
    }

    setLeaderSaving(true);
    try {
      const payload = {
        newLeaderUserId: Number(targetId),
        previousLeaderAction: hasLeaderConflict ? previousLeaderAction : 'demote',
        previousLeaderTargetTeamId:
          hasLeaderConflict && previousLeaderAction === 'move'
            ? Number(previousLeaderTargetTeamId)
            : null,
        sourceTeamAction:
          sourceLedTeamBeingLeft && !(hasLeaderConflict && previousLeaderAction === 'swap')
            ? sourceTeamAction
            : 'leave_empty',
        sourceTeamReplacementUserId:
          sourceLedTeamBeingLeft &&
          !(hasLeaderConflict && previousLeaderAction === 'swap') &&
          sourceTeamAction === 'assign_replacement'
            ? Number(sourceTeamReplacementUserId)
            : null,
      };
      const res = await teamsApi.assignLeader(Number(leaderTargetTeamId), payload);
      toast.success(res?.message || 'Ekip liderliği güncellendi.');
      setLeaderTargetTeamId('');
      setRole('Leader');
      notifyOrgUpdated();
      await loadContextData();
      if (onSaved) await onSaved();
    } catch (err) {
      setLeaderError(err?.message || 'Ekip liderliği güncellenemedi.');
    } finally {
      setLeaderSaving(false);
    }
  };

  const handleSavePermissions = async () => {
    if (!canEditTarget || targetRole !== 'Member') return;
    setPermsError('');
    setPermsSaving(true);
    try {
      const updated = await usersApi.updatePermissions(targetId, perms);
      toast.success(`${targetUser.fullName || targetUser.username} RBAC yetkileri güncellendi.`);
      notifyOrgUpdated();
      if (onSaved) await onSaved(updated);
      if (onClose) onClose();
    } catch (err) {
      setPermsError(err?.message || 'Yetkiler güncellenemedi.');
    } finally {
      setPermsSaving(false);
    }
  };

  const lastMod = targetUser.lastModified;

  const modalFooter = (() => {
    if (activeTab === 'profile' && canEditTarget) {
      return (
        <>
          <button type="button" className="btn-cancel" onClick={onClose}>
            Vazgeç
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={profileSaving}
            onClick={handleSaveProfile}
          >
            <IconCheck width={15} height={15} />
            <span>{profileSaving ? 'Kaydediliyor...' : 'Profil ve Limiti Kaydet'}</span>
          </button>
        </>
      );
    }
    if (activeTab === 'permissions' && canEditTarget && targetRole === 'Member') {
      return (
        <>
          <button type="button" className="btn-cancel" onClick={onClose}>
            Vazgeç
          </button>
          <button
            type="button"
            className="btn-primary"
            disabled={permsSaving}
            onClick={handleSavePermissions}
          >
            <IconCheck width={15} height={15} />
            <span>{permsSaving ? 'Kaydediliyor...' : 'Yetkileri Kaydet'}</span>
          </button>
        </>
      );
    }
    return (
      <button type="button" className="btn-cancel" onClick={onClose}>
        Kapat
      </button>
    );
  })();

  return (
    <WideModal
      isOpen={isOpen}
      title={`${targetUser.fullName || targetUser.username}`}
      subtitle={`@${targetUser.username || ''} · ${ROLE_LABELS[targetRole] || targetRole}${
        targetUser.title && !(ROLE_LABELS[targetRole] || '').toLowerCase().includes(String(targetUser.title).trim().toLowerCase())
          ? ` · ${targetUser.title}`
          : ''
      }`}
      icon={
        <span className="umm-modal-icon">
          <IconEdit width={17} height={17} />
        </span>
      }
      onClose={onClose}
      footer={modalFooter}
    >
      {/* 3-Tab Header */}
      <div className="umm-tabs" role="tablist" aria-label="Kullanıcı yönetim sekmeleri">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'profile'}
          className={`umm-tab ${activeTab === 'profile' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('profile')}
        >
          <IconEdit width={14} height={14} />
          <span>Profil & Limit</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'teams'}
          className={`umm-tab ${activeTab === 'teams' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('teams')}
        >
          <IconUsers width={14} height={14} />
          <span>Ekip & Liderlik</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'permissions'}
          className={`umm-tab ${activeTab === 'permissions' ? 'is-active' : ''}`}
          onClick={() => setActiveTab('permissions')}
        >
          <IconShield width={14} height={14} />
          <span>Yetkiler (RBAC)</span>
        </button>
      </div>

      {/* Patron-only last modified meta */}
      {isPatron && lastMod && (
        <div className="umm-meta-strip" style={{ marginBottom: 14 }}>
          <IconHistory width={14} height={14} />
          <span>
            Son güncelleyen: {lastMod.actorName} ({lastMod.actorRole || 'Patron'}) ·{' '}
            {formatRelativeOrDate(lastMod.createdAt)}
          </span>
        </div>
      )}

      {!canEditTarget && (
        <div className="umm-readonly-note" style={{ marginBottom: 14 }}>
          <IconLock width={16} height={16} />
          <div>
            <strong>Yalnızca Patron:</strong> Takım Lideri olarak yalnızca kendi yönettiğiniz ekiplerdeki{' '}
            <strong>Member</strong> rolündeki çalışanları düzenleyebilirsiniz.
          </div>
        </div>
      )}

      {/* TAB 1: Profil & Limit */}
      {activeTab === 'profile' && (
        <form className="umm-panel" onSubmit={handleSaveProfile}>
          {profileError && <div className="umm-inline-err">{profileError}</div>}
          <div className="wide-modal-grid">
            <div className="wide-modal-col">
              <div className="form-group">
                <label htmlFor="umm-fullname">Ad Soyad *</label>
                <input
                  id="umm-fullname"
                  type="text"
                  value={fullName}
                  disabled={!canEditTarget}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                />
              </div>

              <div className="form-row-two">
                <div className="form-group">
                  <label htmlFor="umm-username">Kullanıcı Adı</label>
                  <input
                    id="umm-username"
                    type="text"
                    value={username}
                    disabled={!canEditTarget}
                    onChange={(e) => setUsername(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="umm-email">E-posta (Opsiyonel Düzeltme)</label>
                  <input
                    id="umm-email"
                    type="email"
                    value={email}
                    disabled={!canEditTarget}
                    placeholder="İlk girişte doldurulacak"
                    onChange={(e) => setEmail(e.target.value)}
                  />
                </div>
              </div>

              <div className="form-row-two">
                <div className="form-group">
                  <label htmlFor="umm-phone">Telefon</label>
                  <input
                    id="umm-phone"
                    type="text"
                    value={phone}
                    disabled={!canEditTarget}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="+90 5xx..."
                  />
                </div>
                <div className="form-group">
                  <label htmlFor="umm-title">Unvan / Görev</label>
                  <input
                    id="umm-title"
                    type="text"
                    value={title}
                    disabled={!canEditTarget}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Örn: Kıdemli Backend Geliştirici"
                  />
                </div>
              </div>

              <div className="form-group">
                <TagSelector
                  label="Etiketler / Unvan Grupları"
                  selectedTagIds={selectedTagIds}
                  onChange={setSelectedTagIds}
                  availableTags={orgTags}
                  onTagsUpdated={setOrgTags}
                  canCreate={canEditTarget}
                />
              </div>

              <div className="form-group">
                <label htmlFor="umm-bio">Biyografi / Uzmanlık Notu</label>
                <input
                  id="umm-bio"
                  type="text"
                  value={bio}
                  disabled={!canEditTarget}
                  onChange={(e) => setBio(e.target.value)}
                  placeholder="Örn: API mimarisi, veritabanı optimizasyonu"
                />
              </div>

              <div className="form-group">
                <label htmlFor="umm-skills">Yetkinlikler</label>
                <input
                  id="umm-skills"
                  type="text"
                  value={skills}
                  disabled={!canEditTarget}
                  onChange={(e) => setSkills(e.target.value)}
                  placeholder="Örn: React, Node.js, SQL, API"
                />
              </div>

              <div className="form-group">
                <label htmlFor="umm-notes">Yönetici Notları</label>
                <textarea
                  id="umm-notes"
                  className="umm-textarea"
                  value={notes}
                  disabled={!canEditTarget}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Ekip içi sorumluluklar, vardiya veya geçiş notları..."
                />
              </div>
            </div>

            <div className="wide-modal-col">
              <div className="umm-section-card">
                <div className="umm-section-head">
                  <div>
                    <h4 className="umm-section-title">Günlük Story Point Limiti (DailyLimit)</h4>
                    <p className="umm-section-sub">
                      Boş bırakırsanız kullanıcı <strong>Limit Atanmadı</strong> olarak kaydedilir; otomatik düşük ilerleme uyarısı üretilmez.
                    </p>
                  </div>
                </div>
                <div className="umm-limit-row">
                  <input
                    id="umm-daily-limit"
                    type="number"
                    min="1"
                    max="100"
                    step="1"
                    disabled={!canEditTarget}
                    value={dailyLimitDraft}
                    onChange={(e) => setDailyLimitDraft(e.target.value)}
                    placeholder="Limit Atanmadı"
                  />
                  {canEditTarget && (
                    <button
                      type="button"
                      className={`umm-btn-clear ${dailyLimitDraft === '' ? 'is-active' : ''}`}
                      onClick={() => setDailyLimitDraft('')}
                    >
                      <IconClose width={13} height={13} />
                      <span>Limiti Kaldır</span>
                    </button>
                  )}
                </div>
                <div className="umm-limit-hint">
                  Durum:{' '}
                  <strong>
                    {dailyLimitDraft === '' ? 'Limit Atanmadı (null)' : `${dailyLimitDraft} SP / iş günü`}
                  </strong>
                </div>
              </div>

              <div className="umm-section-card">
                <div className="form-group" style={{ marginBottom: 12 }}>
                  <label htmlFor="umm-role">
                    Organizasyon Rolü
                    {!isPatron && (
                      <span className="umm-patron-badge" style={{ marginLeft: 6 }}>
                        Üst rol atanamaz
                      </span>
                    )}
                  </label>
                  {orgRoles.length > 0 ? (
                    <select
                      id="umm-role"
                      value={roleDefinitionId}
                      disabled={!canEditTarget || isSelf}
                      onChange={(e) => {
                        setRoleDefinitionId(e.target.value);
                        const chosen = orgRoles.find((r) => String(r.id) === e.target.value);
                        if (chosen) {
                          setRole(chosen.isPatron ? 'Patron' : Number(chosen.hierarchyLevel) >= 45 ? 'Leader' : 'Member');
                        }
                      }}
                    >
                      <option value="">Mevcut ({ROLE_LABELS[role] || role})</option>
                      {orgRoles
                        .filter((r) => isPatron || Number(r.hierarchyLevel) < actorLv)
                        .map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                    </select>
                  ) : (
                    <select
                      id="umm-role"
                      value={role}
                      disabled={!isPatron || isSelf}
                      onChange={(e) => setRole(e.target.value)}
                    >
                      <option value="Member">Member (Ekip Üyesi)</option>
                      <option value="Leader">Leader (Takım Lideri)</option>
                      <option value="Patron">Patron (Admin)</option>
                    </select>
                  )}
                </div>

                {orgDepartments.length > 0 && (
                  <div className="form-group" style={{ marginBottom: 12 }}>
                    <label>Departmanlar</label>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 4 }}>
                      {orgDepartments.map((d) => {
                        const checked = selectedDeptIds.includes(Number(d.id));
                        return (
                          <button
                            key={d.id}
                            type="button"
                            disabled={!canEditTarget}
                            className={`dept-chip ${checked ? 'is-selected' : ''}`}
                            style={{
                              cursor: canEditTarget ? 'pointer' : 'default',
                              background: checked ? '#EFF6FC' : '#F8FAFC',
                              borderColor: checked ? '#0078D4' : '#E2E8F0',
                              color: checked ? '#0078D4' : '#475569',
                            }}
                            onClick={() =>
                              setSelectedDeptIds((prev) =>
                                prev.includes(Number(d.id))
                                  ? prev.filter((id) => id !== Number(d.id))
                                  : [...prev, Number(d.id)]
                              )
                            }
                          >
                            <span className="dept-chip-dot" style={{ background: d.color || '#0078D4' }} />
                            <span>{d.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {isPatron && !isSelf && (
                  <button
                    type="button"
                    role="switch"
                    aria-checked={isActive}
                    className={`umm-active-toggle ${isActive ? 'is-on' : 'is-off'}`}
                    onClick={() => setIsActive((v) => !v)}
                  >
                    <div className="umm-active-text">
                      <strong>{isActive ? 'Hesap Aktif' : 'Hesap Pasif'}</strong>
                      <span>
                        {isActive
                          ? 'Kullanıcı sisteme giriş yapabilir ve iş öğesi alabilir.'
                          : 'Kullanıcı oturum açamaz; geçmiş kayıtları korunur.'}
                      </span>
                    </div>
                    <span className={`umm-switch ${isActive ? 'is-on' : ''}`} aria-hidden="true">
                      <span className="umm-switch-thumb" />
                    </span>
                  </button>
                )}
              </div>

              {canEditTarget && !isSelf && (
                <div className="umm-section-card">
                  <div className="umm-section-head">
                    <div>
                      <h4 className="umm-section-title">
                        <IconKey width={14} height={14} />
                        <span>Geçici Şifre Sıfırla</span>
                      </h4>
                      <p className="umm-section-sub">
                        Mevcut şifre hiçbir zaman görüntülenmez. Sıfırlamada tüm oturumlar kapatılır ve ilk girişte değişim zorunlu olur.
                      </p>
                    </div>
                  </div>
                  <div className="umm-limit-row">
                    <input
                      type="text"
                      value={tempPwDraft}
                      onChange={(e) => setTempPwDraft(e.target.value)}
                      placeholder="Yeni geçici şifre (min 10 krk)"
                    />
                    <button
                      type="button"
                      className="umm-quick-btn"
                      onClick={generateModalTempPassword}
                    >
                      Üret
                    </button>
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={tempPwResetting || !tempPwDraft.trim()}
                      onClick={handleTempPasswordReset}
                      style={{ padding: '7px 12px', fontSize: 12 }}
                    >
                      {tempPwResetting ? '...' : 'Sıfırla'}
                    </button>
                  </div>
                  {tempPwResult && (
                    <div className="umm-meta-strip" style={{ marginTop: 8 }}>
                      <span>Atanan geçici şifre: <code>{tempPwResult}</code></span>
                      <button
                        type="button"
                        className="umm-quick-btn"
                        onClick={() => navigator.clipboard?.writeText(tempPwResult)}
                      >
                        Kopyala
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </form>
      )}

      {/* TAB 2: Ekip & Liderlik */}
      {activeTab === 'teams' && (
        <div className="umm-panel">
          {loadingMemberships ? (
            <div className="umm-loading">Ekip üyelikleri yükleniyor...</div>
          ) : (
            <>
              {/* Current Memberships */}
              <div className="umm-section-card">
                <div className="umm-section-head">
                  <div>
                    <h4 className="umm-section-title">
                      <IconUsers width={15} height={15} />
                      <span>Mevcut Ekip Üyelikleri ({memberships.length})</span>
                    </h4>
                    <p className="umm-section-sub">
                      Çoklu ekip (M:N) üyelikleri ve her ekipteki açık iş öğesi sayıları.
                    </p>
                  </div>
                </div>
                {memberships.length === 0 ? (
                  <div className="umm-section-sub">Bu kullanıcı henüz bir ekibe atanmamış.</div>
                ) : (
                  <div className="umm-chips-list">
                    {memberships.map((t) => {
                      const isTeamLeader = currentlyLedTeams.some((lt) => Number(lt.id) === Number(t.id));
                      const openCount = Number(t.openWorkItemsCount || 0);
                      return (
                        <div
                          key={t.id}
                          className={`umm-team-chip ${isTeamLeader ? 'is-leader' : ''}`}
                        >
                          <span>{t.name}</span>
                          {isTeamLeader && <span className="umm-chip-badge is-leader">Lider</span>}
                          <span className={`umm-chip-badge ${openCount > 0 ? 'is-warn' : ''}`}>
                            {openCount} açık iş
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Member M:N & Transfer Actions */}
              {canEditTarget && (
                <div className="umm-section-card">
                  <div className="umm-section-head">
                    <div>
                      <h4 className="umm-section-title">Ekip Üyeliği & Transfer İşlemleri</h4>
                      <p className="umm-section-sub">
                        Eski ekipteki açık iş öğeleri (WorkItems) asla silinmez veya değiştirilmez; işlem sonunda uyarı olarak bildirilir.
                      </p>
                    </div>
                  </div>

                  <div className="umm-mode-group" role="tablist" aria-label="Üyelik işlem türü">
                    <button
                      type="button"
                      className={`umm-mode-btn ${memberMode === 'transfer' ? 'is-active' : ''}`}
                      onClick={() => {
                        setMemberMode('transfer');
                        setMemberError('');
                      }}
                    >
                      Başka Ekibe Taşı
                    </button>
                    <button
                      type="button"
                      className={`umm-mode-btn ${memberMode === 'add' ? 'is-active' : ''}`}
                      onClick={() => {
                        setMemberMode('add');
                        setMemberError('');
                      }}
                    >
                      Ek Olarak Dahil Et (M:N)
                    </button>
                    <button
                      type="button"
                      className={`umm-mode-btn is-danger ${memberMode === 'remove' ? 'is-active' : ''}`}
                      onClick={() => {
                        setMemberMode('remove');
                        setMemberError('');
                      }}
                    >
                      Ekipten Çıkar
                    </button>
                  </div>

                  {memberError && <div className="umm-inline-err">{memberError}</div>}

                  <div className="form-row-two">
                    {(memberMode === 'transfer' || memberMode === 'remove') && (
                      <div className="form-group">
                        <label htmlFor="umm-source-team">Kaynak Ekip</label>
                        <select
                          id="umm-source-team"
                          value={sourceTeamId}
                          onChange={(e) => setSourceTeamId(e.target.value)}
                        >
                          <option value="">Ekip seçiniz...</option>
                          {memberships.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name} ({Number(t.openWorkItemsCount || 0)} açık iş)
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {(memberMode === 'transfer' || memberMode === 'add') && (
                      <div className="form-group">
                        <label htmlFor="umm-target-team">Hedef Ekip</label>
                        <select
                          id="umm-target-team"
                          value={targetTeamId}
                          onChange={(e) => setTargetTeamId(e.target.value)}
                        >
                          <option value="">Ekip seçiniz...</option>
                          {(memberMode === 'add' ? availableAddTeams : availableTransferTargets).map(
                            (t) => (
                              <option key={t.id} value={t.id}>
                                {t.name}
                              </option>
                            )
                          )}
                        </select>
                      </div>
                    )}
                  </div>

                  {(memberMode === 'transfer' || memberMode === 'remove') &&
                    selectedSourceTeam &&
                    Number(selectedSourceTeam.openWorkItemsCount || 0) > 0 && (
                      <div className="umm-warning-box">
                        <IconAlert width={16} height={16} />
                        <div>
                          <strong>Açık İş Uyarısı:</strong> Bu kullanıcının{' '}
                          <strong>{selectedSourceTeam.name}</strong> ekibinde{' '}
                          <strong>{selectedSourceTeam.openWorkItemsCount} adet açık işi</strong> var.
                          İşlem yapıldığında bu atamalar korunacaktır.
                        </div>
                      </div>
                    )}

                  <div className="umm-inline-actions">
                    <button
                      type="button"
                      className={memberMode === 'remove' ? 'umm-btn-danger' : 'btn-primary'}
                      disabled={memberSaving}
                      onClick={handleSaveMemberTeam}
                    >
                      <IconArrowRight width={14} height={14} />
                      <span>
                        {memberSaving
                          ? 'İşleniyor...'
                          : memberMode === 'transfer'
                            ? 'Ekibe Taşı'
                            : memberMode === 'add'
                              ? 'Ek Olarak Ekle'
                              : 'Ekipten Çıkar'}
                      </span>
                    </button>
                  </div>
                </div>
              )}

              {/* Patron-Only Leadership Assignment & Conflict Resolution */}
              <div className="umm-section-card">
                <div className="umm-section-head">
                  <div>
                    <h4 className="umm-section-title">
                      <IconShield width={15} height={15} />
                      <span>Liderlik Atama / Transfer</span>
                    </h4>
                    <p className="umm-section-sub">
                      Mevcut lideri başka bir ekibe taşıyın veya bu kullanıcıyı bir ekibin lideri (Leader) olarak atayın.
                    </p>
                  </div>
                  {!isPatron && (
                    <span className="umm-patron-badge">
                      <IconLock width={11} height={11} />
                      <span>Yalnızca Patron</span>
                    </span>
                  )}
                </div>

                {!isPatron ? (
                  <div className="umm-readonly-note">
                    <IconInfo width={15} height={15} />
                    <span>Ekip liderliği atama ve lider transferi işlemleri yalnızca Patron rolü tarafından yapılabilir.</span>
                  </div>
                ) : targetRole === 'Patron' ? (
                  <div className="umm-readonly-note">
                    <IconInfo width={15} height={15} />
                    <span>Patron hesabı tüm şirket ekiplerini yönetir; tekil ekip lideri olarak atanamaz.</span>
                  </div>
                ) : (
                  <>
                    {leaderError && <div className="umm-inline-err">{leaderError}</div>}
                    <div className="form-group" style={{ marginBottom: 0 }}>
                      <label htmlFor="umm-leader-target-team">Lider Atanacak Hedef Ekip</label>
                      <select
                        id="umm-leader-target-team"
                        value={leaderTargetTeamId}
                        onChange={(e) => {
                          setLeaderTargetTeamId(e.target.value);
                          setPreviousLeaderAction('demote');
                          setSourceTeamAction('leave_empty');
                          setLeaderError('');
                        }}
                      >
                        <option value="">Hedef ekip seçiniz...</option>
                        {teams.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                            {t.leaderName ? ` (Mevcut Lider: ${t.leaderName})` : ' (Lidersiz)'}
                          </option>
                        ))}
                      </select>
                    </div>

                    {hasLeaderConflict && (
                      <div className="form-row-two">
                        <div className="form-group" style={{ marginBottom: 0 }}>
                          <label htmlFor="umm-prev-leader-action">
                            Mevcut Lider ({conflictingLeaderName}) İçin Aksiyon
                          </label>
                          <select
                            id="umm-prev-leader-action"
                            value={previousLeaderAction}
                            onChange={(e) => setPreviousLeaderAction(e.target.value)}
                          >
                            <option value="demote">Üyeye Düşür (Member)</option>
                            {sourceLedTeamBeingLeft && (
                              <option value="swap">
                                Takas Et (Swap → {sourceLedTeamBeingLeft.name})
                              </option>
                            )}
                            <option value="unassign">Boşa Al (Ekipten Çıkar)</option>
                            {otherMoveTeams.length > 0 && (
                              <option value="move">Başka Ekibe Al</option>
                            )}
                          </select>
                        </div>

                        {previousLeaderAction === 'move' && (
                          <div className="form-group" style={{ marginBottom: 0 }}>
                            <label htmlFor="umm-prev-leader-move-team">
                              {conflictingLeaderName} Hedef Ekibi
                            </label>
                            <select
                              id="umm-prev-leader-move-team"
                              value={previousLeaderTargetTeamId}
                              onChange={(e) => setPreviousLeaderTargetTeamId(e.target.value)}
                            >
                              <option value="">Ekip seçiniz...</option>
                              {otherMoveTeams.map((t) => (
                                <option key={t.id} value={t.id}>
                                  {t.name}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>
                    )}

                    {sourceLedTeamBeingLeft &&
                      !(hasLeaderConflict && previousLeaderAction === 'swap') && (
                        <div className="form-row-two">
                          <div className="form-group" style={{ marginBottom: 0 }}>
                            <label htmlFor="umm-source-leader-action">
                              Boşalacak Ekip ({sourceLedTeamBeingLeft.name}) İçin
                            </label>
                            <select
                              id="umm-source-leader-action"
                              value={sourceTeamAction}
                              onChange={(e) => setSourceTeamAction(e.target.value)}
                            >
                              <option value="leave_empty">Geçici Lidersiz Bırak</option>
                              <option value="assign_replacement">Yeni Lider Ata</option>
                            </select>
                          </div>

                          {sourceTeamAction === 'assign_replacement' && (
                            <div className="form-group" style={{ marginBottom: 0 }}>
                              <label htmlFor="umm-replacement-user">Yeni Lider</label>
                              <select
                                id="umm-replacement-user"
                                value={sourceTeamReplacementUserId}
                                onChange={(e) => setSourceTeamReplacementUserId(e.target.value)}
                              >
                                <option value="">Kullanıcı seçiniz...</option>
                                {replacementCandidates.map((u) => (
                                  <option key={u.id} value={u.id}>
                                    {u.fullName} ({u.role})
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}
                        </div>
                      )}

                    {leaderImpactSummary && (
                      <div className="umm-impact-box">
                        <IconInfo width={16} height={16} />
                        <div>
                          <strong>İşlem Özeti:</strong> {leaderImpactSummary}
                        </div>
                      </div>
                    )}

                    <div className="umm-inline-actions">
                      <button
                        type="button"
                        className="btn-primary"
                        disabled={leaderSaving || !leaderTargetTeamId}
                        onClick={handleAssignLeader}
                      >
                        <IconShield width={14} height={14} />
                        <span>
                          {leaderSaving ? 'Transfer Ediliyor...' : 'Liderlik Atamasını Uygula'}
                        </span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* TAB 3: Yetkiler (RBAC) */}
      {activeTab === 'permissions' && (
        <div className="umm-panel">
          {permsError && <div className="umm-inline-err">{permsError}</div>}

          {targetRole !== 'Member' ? (
            <div className="umm-readonly-note">
              <IconShield width={16} height={16} />
              <div>
                <strong>{ROLE_LABELS[targetRole] || targetRole}:</strong> Bu rol kapsamındaki tüm
                oluşturma ve yönetim yetkileri varsayılan olarak açıktır. Granüler anahtarlar yalnızca{' '}
                <strong>Member</strong> rolündeki çalışanlar için yapılandırılır.
              </div>
            </div>
          ) : (
            <div className="umm-section-card">
              <div className="umm-section-head">
                <div>
                  <h4 className="umm-section-title">Granüler Yetkiler (UserPermissions)</h4>
                  <p className="umm-section-sub">
                    Yapılan değişiklikler Audit Logs kaydına eski → yeni değerleriyle işlenir.
                  </p>
                </div>
                {canEditTarget && (
                  <div className="umm-quick-group">
                    <button
                      type="button"
                      className="umm-quick-btn"
                      onClick={() => setPerms({ ...ALL_PERMS })}
                    >
                      Tümünü Aç
                    </button>
                    <button
                      type="button"
                      className="umm-quick-btn"
                      onClick={() => setPerms({ ...EMPTY_PERMS })}
                    >
                      Tümünü Kapat
                    </button>
                  </div>
                )}
              </div>

              <div className="umm-perm-grid">
                {PERM_FLAGS.map((flag) => {
                  const checked = Boolean(perms[flag.key]);
                  const FlagIcon = flag.Icon;
                  return (
                    <button
                      key={flag.key}
                      type="button"
                      role="switch"
                      aria-checked={checked}
                      disabled={!canEditTarget}
                      className={`umm-perm-card ${checked ? 'is-on' : ''}`}
                      onClick={() =>
                        setPerms((prev) => ({ ...prev, [flag.key]: !prev[flag.key] }))
                      }
                    >
                      <span className="umm-perm-icon">
                        <FlagIcon width={15} height={15} />
                      </span>
                      <span className="umm-perm-text">
                        <strong>{flag.label}</strong>
                        <span>{flag.description}</span>
                      </span>
                      <span
                        className={`umm-switch is-primary ${checked ? 'is-on' : ''}`}
                        aria-hidden="true"
                      >
                        <span className="umm-switch-thumb" />
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </WideModal>
  );
}
