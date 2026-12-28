import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { useAuth } from '../context/AuthContext';
import { dependenciesApi, messagesApi, tagsApi, departmentsApi, rolesApi } from '../services/api';
import WideModal from './WideModal';
import { TagBadges } from './TagSelector';
import { getDisplayCode } from '../utils/hierarchy';
import { MAX_DEPENDENCY_DESC_LENGTH, getCharCounterClass } from './DependencyLinesEditor';
import {
  IconLink,
  IconPlus,
  IconAlert,
  IconCheck,
  IconArrowRight,
  IconLock,
  IconInfo,
  IconCalendar,
  IconAtSign,
  IconUsers,
  IconBuilding,
  IconShield,
} from './Icons';
import './DependenciesView.css';

const DEP_STATUS_LABELS = {
  Pending: 'Onay Bekliyor',
  InProgress: 'İşlemde',
  Resolved: 'Tamamlandı',
  Rejected: 'Reddedildi',
};

const TARGET_MODE_OPTIONS = [
  { key: 'TEAM', label: 'Birim' },
  { key: 'DEPARTMENT', label: 'Departman' },
  { key: 'ROLE', label: 'Rol Grubu' },
  { key: 'USER', label: 'Kişi' },
  { key: 'TAG', label: 'Etiket' },
];

const FORMAL_FORBIDDEN_MSG =
  'Bu bağımlılığı güncelleme yetkiniz bulunmamaktadır. İşlem yalnızca hedef birim yetkilisi, atanan kişi/etiket grubu üyesi veya organizasyon yöneticisi tarafından gerçekleştirilebilir.';

function formatDate(dateStr) {
  if (!dateStr) return '';
  try {
    const normalized = String(dateStr).includes('T') ? dateStr : `${String(dateStr).replace(' ', 'T')}Z`;
    const d = new Date(normalized);
    if (Number.isNaN(d.getTime())) return '';
    return d.toLocaleDateString('tr-TR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

export default function DependenciesView({
  teamId,
  workItems = [],
  teamsDirectory = [],
  dependencies = { incoming: [], outgoing: [] },
  loading = false,
  error = null,
  onRefresh,
  onDependencyChanged,
  onSelectWorkItem,
}) {
  const { user, isPatron, isLeader, hasPermission } = useAuth();
  const [subTab, setSubTab] = useState('incoming');
  const [showCreateModal, setShowCreateModal] = useState(false);

  const [sourceWorkItemId, setSourceWorkItemId] = useState('');
  const [targetMode, setTargetMode] = useState('TEAM');
  const [targetTeamId, setTargetTeamId] = useState('');
  const [targetDepartmentId, setTargetDepartmentId] = useState('');
  const [targetRoleDefinitionId, setTargetRoleDefinitionId] = useState('');
  const [targetUserId, setTargetUserId] = useState('');
  const [targetTagId, setTargetTagId] = useState('');
  const [basePoints, setBasePoints] = useState('2');
  const [bonusPoints, setBonusPoints] = useState('1');
  const [description, setDescription] = useState('');

  const [orgUsers, setOrgUsers] = useState([]);
  const [orgTags, setOrgTags] = useState([]);
  const [orgDepartments, setOrgDepartments] = useState([]);
  const [orgRoles, setOrgRoles] = useState([]);
  const [loadingTargets, setLoadingTargets] = useState(false);

  const [modalError, setModalError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [updatingId, setUpdatingId] = useState(null);
  const [localError, setLocalError] = useState(null);
  const [localSuccess, setLocalSuccess] = useState(null);

  const canCreate = isPatron || isLeader || hasPermission('canManageDependencies');

  const loadTargetDirectories = useCallback(async () => {
    setLoadingTargets(true);
    try {
      const [usersRes, tagsRes, deptsRes, rolesRes] = await Promise.all([
        messagesApi.autocomplete('user', '').catch(() => []),
        tagsApi.getAll().catch(() => []),
        departmentsApi.getAll().catch(() => []),
        rolesApi.getAll().catch(() => []),
      ]);
      setOrgUsers(Array.isArray(usersRes) ? usersRes : []);
      setOrgTags(Array.isArray(tagsRes) ? tagsRes : []);
      setOrgDepartments(Array.isArray(deptsRes) ? deptsRes : []);
      setOrgRoles(Array.isArray(rolesRes) ? rolesRes : []);
    } finally {
      setLoadingTargets(false);
    }
  }, []);

  useEffect(() => {
    if (showCreateModal) {
      loadTargetDirectories();
    }
  }, [showCreateModal, loadTargetDirectories]);

  const canResolveDependency = (dep) => {
    if (!dep) return false;
    if (isPatron) return true;
    const mode = String(dep.targetMode || 'TEAM').toUpperCase();
    if (mode === 'USER') {
      return Number(dep.targetUserId) === Number(user?.id);
    }
    if (mode === 'TAG' || mode === 'DEPARTMENT' || mode === 'ROLE') {
      return dep.myRecipientStatus !== null && dep.myRecipientStatus !== undefined;
    }
    const isTargetMember = Number(user?.teamId) === Number(dep?.targetTeamId);
    return isTargetMember && (isLeader || hasPermission('canManageDependencies'));
  };

  const incoming = useMemo(
    () => (Array.isArray(dependencies?.incoming) ? dependencies.incoming : []),
    [dependencies]
  );
  const outgoing = useMemo(
    () => (Array.isArray(dependencies?.outgoing) ? dependencies.outgoing : []),
    [dependencies]
  );

  const selectableStories = useMemo(() => {
    const items = Array.isArray(workItems) ? workItems : [];
    return items.filter((w) => w.type === 'UserStory' && w.status !== 'Closed');
  }, [workItems]);

  const targetTeams = useMemo(() => {
    const list = Array.isArray(teamsDirectory) ? teamsDirectory : [];
    return list.filter((t) => Number(t.id) !== Number(teamId));
  }, [teamsDirectory, teamId]);

  const openCreateModal = () => {
    setSourceWorkItemId('');
    setTargetMode('TEAM');
    setTargetTeamId('');
    setTargetDepartmentId('');
    setTargetRoleDefinitionId('');
    setTargetUserId('');
    setTargetTagId('');
    setBasePoints('2');
    setBonusPoints('1');
    setDescription('');
    setModalError('');
    setLocalError(null);
    setShowCreateModal(true);
  };

  const handleCreate = async (e) => {
    e.preventDefault();
    setModalError('');
    setLocalError(null);
    setLocalSuccess(null);

    const parsedWorkItemId = parseInt(sourceWorkItemId, 10);
    const trimmedDesc = description.trim();
    const parsedBase = basePoints === '' ? 2 : parseInt(basePoints, 10);
    const isGroupMode = targetMode === 'TAG' || targetMode === 'DEPARTMENT' || targetMode === 'ROLE';
    const parsedBonus = isGroupMode ? (bonusPoints === '' ? 1 : parseInt(bonusPoints, 10)) : 0;

    if (!parsedWorkItemId) {
      setModalError('Lütfen kaynak kullanıcı hikayesini seçiniz.');
      return;
    }
    if (!Number.isInteger(parsedBase) || parsedBase < 0 || parsedBase > 50) {
      setModalError('Baz puan 0 ile 50 arasında bir tam sayı olmalıdır.');
      return;
    }
    if (isGroupMode && (!Number.isInteger(parsedBonus) || parsedBonus < 0 || parsedBonus > 50)) {
      setModalError('Bonus puan 0 ile 50 arasında bir tam sayı olmalıdır.');
      return;
    }

    const payload = {
      targetMode,
      description: trimmedDesc,
      basePoints: parsedBase,
      bonusPoints: parsedBonus,
    };

    if (targetMode === 'TEAM') {
      const parsedTargetTeamId = parseInt(targetTeamId, 10);
      if (!parsedTargetTeamId) {
        setModalError('Lütfen hedef birimi seçiniz.');
        return;
      }
      payload.targetTeamId = parsedTargetTeamId;
    } else if (targetMode === 'DEPARTMENT') {
      const parsedDeptId = parseInt(targetDepartmentId, 10);
      if (!parsedDeptId) {
        setModalError('Lütfen hedef departmanı seçiniz.');
        return;
      }
      payload.targetDepartmentId = parsedDeptId;
    } else if (targetMode === 'ROLE') {
      const parsedRoleId = parseInt(targetRoleDefinitionId, 10);
      if (!parsedRoleId) {
        setModalError('Lütfen hedef rol grubunu seçiniz.');
        return;
      }
      payload.targetRoleDefinitionId = parsedRoleId;
    } else if (targetMode === 'USER') {
      const parsedTargetUserId = parseInt(targetUserId, 10);
      if (!parsedTargetUserId) {
        setModalError('Lütfen hedef kişiyi seçiniz.');
        return;
      }
      payload.targetUserId = parsedTargetUserId;
    } else if (targetMode === 'TAG') {
      const parsedTargetTagId = parseInt(targetTagId, 10);
      if (!parsedTargetTagId) {
        setModalError('Lütfen hedef etiket / unvan grubunu seçiniz.');
        return;
      }
      payload.targetTagId = parsedTargetTagId;
    }

    if (!trimmedDesc) {
      setModalError('Lütfen ihtiyaç açıklamasını giriniz.');
      return;
    }
    if (trimmedDesc.length > MAX_DEPENDENCY_DESC_LENGTH) {
      setModalError(`İhtiyaç açıklaması en fazla ${MAX_DEPENDENCY_DESC_LENGTH} karakter olabilir.`);
      return;
    }

    try {
      setSubmitting(true);
      const created = await dependenciesApi.createForWorkItem(parsedWorkItemId, payload);
      setShowCreateModal(false);
      setSubTab('outgoing');
      setLocalSuccess(
        targetMode === 'DEPARTMENT'
          ? 'Ortak departman bağımlılığı oluşturuldu ve tüm aktif çalışanlara bildirildi.'
          : targetMode === 'ROLE'
            ? 'Ortak rol grubu bağımlılığı oluşturuldu ve ilgili kullanıcılara bildirildi.'
            : targetMode === 'TAG'
              ? 'Ortak etiket bağımlılığı oluşturuldu ve gruptaki tüm aktif üyelere bildirildi.'
              : targetMode === 'USER'
                ? 'Bağımlılık talebi seçili kişiye iletildi.'
                : 'Bağımlılık talebi hedef birime iletilmiştir.'
      );
      if (onDependencyChanged && created) {
        onDependencyChanged(
          created.sourceWorkItemId,
          Number(created.sourceWorkItemUnresolvedCount ?? 1)
        );
      }
      if (onRefresh) await onRefresh();
    } catch (err) {
      setModalError(err?.message || 'Bağımlılık kaydı oluşturulamadı.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleStatusChange = async (dep, newStatus) => {
    if (!canResolveDependency(dep)) {
      setLocalError(FORMAL_FORBIDDEN_MSG);
      return;
    }
    setLocalError(null);
    setLocalSuccess(null);
    try {
      setUpdatingId(dep.id);
      const updated = await dependenciesApi.updateStatus(dep.id, newStatus);
      const awardedMsg =
        newStatus === 'Resolved' && updated?.myAwardedPoints > 0
          ? ` (+${updated.myAwardedPoints} Puan kazandınız)`
          : '';
      setLocalSuccess(`Bağımlılık durumu güncellendi: ${DEP_STATUS_LABELS[newStatus] || newStatus}${awardedMsg}`);
      if (onDependencyChanged && updated && updated.sourceWorkItemId) {
        onDependencyChanged(
          updated.sourceWorkItemId,
          Number(updated.sourceWorkItemUnresolvedCount ?? 0)
        );
      }
      if (onRefresh) await onRefresh();
      window.dispatchEvent(new CustomEvent('ashure:org-updated'));
    } catch (err) {
      if (err?.status === 409 || err?.code === 'ALREADY_RESOLVED') {
        setLocalError(err?.message || 'Bu bağımlılık az önce başka bir kullanıcı tarafından tamamlandı.');
        if (onRefresh) await onRefresh();
      } else {
        setLocalError(err?.message || 'Bağımlılık durumu güncellenemedi.');
      }
    } finally {
      setUpdatingId(null);
    }
  };

  const formatDepSourceLabel = (dep) => {
    if (dep.sourceWorkItemId) {
      const code =
        dep.sourceWorkItemDisplayCode ||
        (dep.sourceWorkItemSequenceNumber
          ? `Story #${dep.sourceWorkItemSequenceNumber}`
          : `Story #${dep.sourceWorkItemId}`);
      return `${code} · ${dep.sourceWorkItemTitle || ''}`;
    }
    if (dep.sourceSprintName) {
      return `Sprint: ${dep.sourceSprintName}`;
    }
    if (dep.sourceSprintId) {
      return `Sprint #${dep.sourceSprintId}`;
    }
    return 'Genel Bağımlılık';
  };

  const isSubmitDisabled =
    submitting ||
    selectableStories.length === 0 ||
    (targetMode === 'TEAM' && targetTeams.length === 0) ||
    (targetMode === 'DEPARTMENT' && orgDepartments.length === 0) ||
    (targetMode === 'ROLE' && orgRoles.length === 0) ||
    (targetMode === 'USER' && orgUsers.length === 0) ||
    (targetMode === 'TAG' && orgTags.length === 0);

  const activeList = subTab === 'incoming' ? incoming : outgoing;

  if (loading && incoming.length === 0 && outgoing.length === 0) {
    return (
      <div className="dv-state">
        <div className="spinner" />
        <p>Birimler arası bağımlılıklar yükleniyor...</p>
      </div>
    );
  }

  return (
    <div className="dv-container">
      {/* Başlık ve Oluştur Butonu */}
      <div className="dv-header">
        <div>
          <h2 className="dv-title">Birimler Arası Bağımlılıklar</h2>
          <p className="dv-subtitle">
            Birimler, kişiler ve ortak etiket grupları arasındaki onay, teslimat ve bonus puan takip ekranı
          </p>
        </div>

        {canCreate && (
          <button
            type="button"
            className="dv-btn-primary"
            onClick={openCreateModal}
          >
            <IconPlus width={15} height={15} />
            <span>Yeni Bağımlılık Ekle</span>
          </button>
        )}
      </div>

      {/* Resmi Kurumsal Bilgi Bandı */}
      <div className="dv-info-banner">
        <IconInfo width={16} height={16} />
        <span>
          Birim, kişi veya etiket grubu bağımlılıkları hedef tarafından sonuçlandırılır. Etiket grubuna açılan ortak işlerde ilk çözen kullanıcı baz + bonus puanını atomik olarak kazanır; bu puan UserStory StoryPoints hesabını değiştirmez.
        </span>
      </div>

      {/* Geri Bildirim Mesajları */}
      {(localError || error) && (
        <div className="dv-alert dv-alert-error" role="alert">
          <IconAlert width={16} height={16} />
          <span>{localError || error}</span>
        </div>
      )}

      {localSuccess && (
        <div className="dv-alert dv-alert-success" role="status">
          <IconCheck width={16} height={16} />
          <span>{localSuccess}</span>
        </div>
      )}

      {/* Bağımlılık Oluşturma Modalı (WideModal) */}
      <WideModal
        isOpen={showCreateModal && canCreate}
        title="Yeni Bağımlılık Talebi"
        subtitle="Hedef olarak birim, tek kişi veya etiket/unvan grubu seçerek ortak iş ve bonus puanı tanımlayabilirsiniz."
        icon={
          <span className="dv-modal-icon">
            <IconLink width={17} height={17} />
          </span>
        }
        error={modalError}
        onClose={() => setShowCreateModal(false)}
        onSubmit={handleCreate}
        footer={
          <>
            <button
              type="button"
              className="dv-btn-secondary"
              onClick={() => setShowCreateModal(false)}
              disabled={submitting}
            >
              Vazgeç
            </button>
            <button
              type="submit"
              className="dv-btn-primary"
              disabled={isSubmitDisabled}
            >
              {submitting ? 'Gönderiliyor...' : 'Bağımlılık Talebi Oluştur'}
            </button>
          </>
        }
      >
        <div className="wide-modal-grid">
          <div className="wide-modal-col">
            <div className="form-group">
              <label htmlFor="dv-source-story">Kaynak User Story *</label>
              <select
                id="dv-source-story"
                value={sourceWorkItemId}
                onChange={(e) => setSourceWorkItemId(e.target.value)}
                required
              >
                <option value="">Açık kullanıcı hikayesi seçiniz...</option>
                {selectableStories.map((story) => (
                  <option key={story.id} value={story.id}>
                    {getDisplayCode(story)} · {story.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="form-group">
              <label>Hedef Türü *</label>
              <div className="dv-mode-switch" role="tablist" aria-label="Hedef türü">
                {TARGET_MODE_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    role="tab"
                    aria-selected={targetMode === opt.key}
                    className={`dv-mode-btn ${targetMode === opt.key ? 'is-active' : ''}`}
                    onClick={() => {
                      setTargetMode(opt.key);
                      setModalError('');
                    }}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {targetMode === 'TEAM' && (
              <div className="form-group">
                <label htmlFor="dv-target-team">Hedef Birim *</label>
                <select
                  id="dv-target-team"
                  value={targetTeamId}
                  onChange={(e) => setTargetTeamId(e.target.value)}
                  required
                >
                  <option value="">Destek beklenecek birim seçiniz...</option>
                  {targetTeams.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {targetMode === 'DEPARTMENT' && (
              <div className="form-group">
                <label htmlFor="dv-target-dept">Hedef Departman *</label>
                <select
                  id="dv-target-dept"
                  value={targetDepartmentId}
                  onChange={(e) => setTargetDepartmentId(e.target.value)}
                  disabled={loadingTargets}
                  required
                >
                  <option value="">Ortak iş gönderilecek departmanı seçiniz...</option>
                  {orgDepartments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}{d.parentName ? ` (${d.parentName})` : ''}
                    </option>
                  ))}
                </select>
                <span className="dv-field-subhint">
                  Departman ve alt departmanlardaki aktif çalışanlar talebi görür; ilk çözen baz + bonus puanını alır.
                </span>
              </div>
            )}

            {targetMode === 'ROLE' && (
              <div className="form-group">
                <label htmlFor="dv-target-role">Hedef Rol Grubu *</label>
                <select
                  id="dv-target-role"
                  value={targetRoleDefinitionId}
                  onChange={(e) => setTargetRoleDefinitionId(e.target.value)}
                  disabled={loadingTargets}
                  required
                >
                  <option value="">Ortak iş gönderilecek rolü seçiniz...</option>
                  {orgRoles.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name} · Lv {r.hierarchyLevel}
                    </option>
                  ))}
                </select>
                <span className="dv-field-subhint">
                  Bu role sahip tüm aktif kullanıcılar talebi görür; ilk çözen baz + bonus puanını alır.
                </span>
              </div>
            )}

            {targetMode === 'USER' && (
              <div className="form-group">
                <label htmlFor="dv-target-user">Hedef Kişi *</label>
                <select
                  id="dv-target-user"
                  value={targetUserId}
                  onChange={(e) => setTargetUserId(e.target.value)}
                  disabled={loadingTargets}
                  required
                >
                  <option value="">
                    {loadingTargets ? 'Kullanıcılar yükleniyor...' : 'Destek beklenecek kişiyi seçiniz...'}
                  </option>
                  {orgUsers.map((u) => (
                    <option key={u.id} value={u.id}>
                      {u.fullName} (@{u.username}){u.teamName ? ` · ${u.teamName}` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {targetMode === 'TAG' && (
              <div className="form-group">
                <label htmlFor="dv-target-tag">Hedef Etiket / Unvan Grubu *</label>
                <select
                  id="dv-target-tag"
                  value={targetTagId}
                  onChange={(e) => setTargetTagId(e.target.value)}
                  disabled={loadingTargets}
                  required
                >
                  <option value="">
                    {loadingTargets ? 'Etiketler yükleniyor...' : 'Ortak iş gönderilecek etiketi seçiniz...'}
                  </option>
                  {orgTags.map((tg) => (
                    <option key={tg.id} value={tg.id}>
                      @{tg.name} ({tg.userCount ?? 0} aktif kişi)
                    </option>
                  ))}
                </select>
                <span className="dv-field-subhint">
                  Bu etikete sahip tüm aktif kişiler talebi görür; ilk çözen baz + bonus puanını alır.
                </span>
              </div>
            )}

            <div className="dv-points-grid">
              <div className="form-group">
                <label htmlFor="dv-base-points">Baz Puan</label>
                <input
                  id="dv-base-points"
                  type="number"
                  min="0"
                  max="50"
                  step="1"
                  value={basePoints}
                  onChange={(e) => setBasePoints(e.target.value)}
                />
              </div>
              {(targetMode === 'TAG' || targetMode === 'DEPARTMENT' || targetMode === 'ROLE') && (
                <div className="form-group">
                  <label htmlFor="dv-bonus-points">İlk Çözen Bonusu</label>
                  <input
                    id="dv-bonus-points"
                    type="number"
                    min="0"
                    max="50"
                    step="1"
                    value={bonusPoints}
                    onChange={(e) => setBonusPoints(e.target.value)}
                  />
                </div>
              )}
            </div>

            {selectableStories.length === 0 && (
              <p className="dv-form-hint">
                Bağımlılık eklemek için bu birimde en az bir açık User Story bulunmalıdır.
              </p>
            )}
            {targetMode === 'TEAM' && targetTeams.length === 0 && (
              <p className="dv-form-hint">
                Bağımlılık tanımlamak için organizasyonunuzda başka bir birim bulunmalıdır.
              </p>
            )}
            {targetMode === 'TAG' && !loadingTargets && orgTags.length === 0 && (
              <p className="dv-form-hint">
                Henüz tanımlı etiket bulunmuyor. Kullanıcı Yönetimi ekranından unvan etiketi oluşturabilirsiniz.
              </p>
            )}
          </div>

          <div className="wide-modal-col">
            <div className="form-group">
              <label htmlFor="dv-description">İhtiyaç Açıklaması *</label>
              <textarea
                id="dv-description"
                rows={7}
                maxLength={MAX_DEPENDENCY_DESC_LENGTH}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Beklenen teslimat, API sözleşmesi veya onay detayını yazınız..."
                required
              />
              <div className="dv-counter-row">
                <span className="dv-counter-hint">Açıklama alanı zorunludur ve boş bırakılamaz.</span>
                <span className={getCharCounterClass(description.length)}>
                  {description.length} / {MAX_DEPENDENCY_DESC_LENGTH}
                </span>
              </div>
            </div>
          </div>
        </div>
      </WideModal>

      {/* Alt Sekmeler */}
      <div className="dv-subtabs">
        <button
          type="button"
          className={`dv-subtab ${subTab === 'incoming' ? 'active' : ''}`}
          onClick={() => setSubTab('incoming')}
        >
          <span>Bize Yöneltilen Talepler (Gelen)</span>
          <span className="dv-counter">{incoming.length}</span>
        </button>
        <button
          type="button"
          className={`dv-subtab ${subTab === 'outgoing' ? 'active' : ''}`}
          onClick={() => setSubTab('outgoing')}
        >
          <span>Diğer Birimlerden Beklenenler (Giden)</span>
          <span className="dv-counter">{outgoing.length}</span>
        </button>
      </div>

      {/* Liste */}
      {activeList.length === 0 ? (
        <div className="dv-state">
          <IconLink width={34} height={34} />
          <h3>
            {subTab === 'incoming'
              ? 'Size veya biriminize yöneltilmiş aktif bir bağımlılık talebi bulunmamaktadır.'
              : 'Beklenen aktif bir bağımlılık kaydı bulunmamaktadır.'}
          </h3>
          <p>
            {subTab === 'incoming'
              ? 'Diğer birimler sizden, etiket grubunuzdan veya biriminizden onay/teslimat talep ettiğinde burada listelenecektir.'
              : 'Yeni bir bağımlılık kaydı oluşturmak için sağ üstteki "Yeni Bağımlılık Ekle" butonunu kullanabilirsiniz.'}
          </p>
        </div>
      ) : (
        <div className="dv-list">
          {activeList.map((dep) => {
            const mode = String(dep.targetMode || 'TEAM').toUpperCase();
            const isGroupDep = mode === 'TAG' || mode === 'DEPARTMENT' || mode === 'ROLE';
            const isResolved = dep.status === 'Resolved';
            const resolvable = canResolveDependency(dep);
            const resolvedByOther = dep.myRecipientStatus === 'RESOLVED_BY_OTHER' || (isResolved && isGroupDep && dep.myRecipientStatus !== 'RESOLVED_BY_SELF');
            const resolvedBySelf = dep.myRecipientStatus === 'RESOLVED_BY_SELF';
            const statusClass = String(dep.status || 'Pending').toLowerCase();
            const isStoryDep = Boolean(dep.sourceWorkItemId);
            const totalPoints = Number(dep.totalPoints ?? (Number(dep.basePoints || 0) + Number(dep.bonusPoints || 0)));
            const hasBonus = Number(dep.bonusPoints || 0) > 0;

            return (
              <div key={dep.id} className={`dv-card status-${statusClass}`}>
                <div className="dv-card-top">
                  <div className="dv-teams-flow">
                    <span className="dv-team-chip">
                      <span
                        className="dv-team-dot"
                        style={{ backgroundColor: dep.sourceTeamColor || '#0078D4' }}
                      />
                      <span>{dep.sourceTeamName}</span>
                    </span>
                    <IconArrowRight width={14} height={14} className="dv-flow-arrow" />

                    {mode === 'DEPARTMENT' ? (
                      <span
                        className="dv-team-chip dv-target-tag-chip"
                        style={{ '--tag-color': dep.targetDepartmentColor || '#0078D4' }}
                      >
                        <IconBuilding width={12} height={12} />
                        <span>{dep.targetDepartmentName || 'Departman'}</span>
                        {Array.isArray(dep.recipients) && dep.recipients.length > 0 && (
                          <span className="dv-tag-count">{dep.recipients.length} kişi</span>
                        )}
                      </span>
                    ) : mode === 'ROLE' ? (
                      <span
                        className="dv-team-chip dv-target-tag-chip"
                        style={{ '--tag-color': dep.targetRoleColor || '#0078D4' }}
                      >
                        <IconShield width={12} height={12} />
                        <span>{dep.targetRoleName || 'Rol Grubu'}</span>
                        {Array.isArray(dep.recipients) && dep.recipients.length > 0 && (
                          <span className="dv-tag-count">{dep.recipients.length} kişi</span>
                        )}
                      </span>
                    ) : mode === 'TAG' ? (
                      <span
                        className="dv-team-chip dv-target-tag-chip"
                        style={{ '--tag-color': dep.targetTagColor || '#0078D4' }}
                      >
                        <IconAtSign width={12} height={12} />
                        <span>{dep.targetTagName || 'Etiket Grubu'}</span>
                        {Array.isArray(dep.recipients) && dep.recipients.length > 0 && (
                          <span className="dv-tag-count">{dep.recipients.length} kişi</span>
                        )}
                      </span>
                    ) : mode === 'USER' ? (
                      <span className="dv-target-user-wrap">
                        <span className="dv-team-chip">
                          <IconUsers width={12} height={12} />
                          <span>{dep.targetUserName || 'Atanan Kişi'}</span>
                        </span>
                        <TagBadges tags={dep.targetUserTags} max={2} compact />
                      </span>
                    ) : (
                      <span className="dv-team-chip">
                        <span
                          className="dv-team-dot"
                          style={{ backgroundColor: dep.targetTeamColor || '#0078D4' }}
                        />
                        <span>{dep.targetTeamName}</span>
                      </span>
                    )}
                  </div>

                  <div className="dv-card-badges">
                    {(isGroupDep || mode === 'USER') && totalPoints > 0 && (
                      <span
                        className={`dv-points-badge ${hasBonus ? 'has-bonus' : ''}`}
                        title={`Baz: ${dep.basePoints ?? 2} Puan${hasBonus ? ` + Bonus: ${dep.bonusPoints} Puan` : ''}`}
                      >
                        +{totalPoints} Puan{hasBonus ? ' (Bonuslu)' : ''}
                      </span>
                    )}
                    <span className={`dv-status-badge status-${statusClass}`}>
                      {isResolved ? <IconCheck width={12} height={12} /> : <IconLock width={12} height={12} />}
                      <span>{DEP_STATUS_LABELS[dep.status] || dep.status}</span>
                    </span>
                  </div>
                </div>

                <div className="dv-card-body">
                  <div className="dv-story-ref">
                    {isStoryDep && subTab === 'outgoing' && onSelectWorkItem ? (
                      <button
                        type="button"
                        className="dv-story-link"
                        onClick={() => onSelectWorkItem(dep.sourceWorkItemId)}
                      >
                        {formatDepSourceLabel(dep)}
                      </button>
                    ) : (
                      <span className="dv-story-plain">
                        {!isStoryDep && <IconCalendar width={13} height={13} style={{ marginRight: 5, verticalAlign: 'middle' }} />}
                        {formatDepSourceLabel(dep)}
                      </span>
                    )}
                  </div>
                  <p className="dv-desc">{dep.description}</p>

                  {isGroupDep && isResolved && (
                    <div className={`dv-recipient-banner ${resolvedBySelf ? 'is-self' : 'is-other'}`}>
                      <IconCheck width={13} height={13} />
                      {resolvedBySelf ? (
                        <span>
                          <strong>Siz çözdünüz (+{dep.myAwardedPoints || totalPoints} Puan)</strong>
                        </span>
                      ) : (
                        <span>
                          Tamamlandı — <strong>{dep.resolvedByName || 'Başka bir ekip üyesi'}</strong> tarafından çözüldü
                        </span>
                      )}
                    </div>
                  )}
                  {mode === 'USER' && resolvedBySelf && (
                    <div className="dv-recipient-banner is-self">
                      <IconCheck width={13} height={13} />
                      <span>
                        <strong>Siz çözdünüz (+{dep.myAwardedPoints || totalPoints} Puan)</strong>
                      </span>
                    </div>
                  )}
                </div>

                <div className="dv-card-footer">
                  <div className="dv-meta">
                    <span>Oluşturulma: {formatDate(dep.createdAt)}</span>
                    {dep.resolvedAt && (
                      <span>
                        · Tamamlanma: {formatDate(dep.resolvedAt)}
                        {dep.resolvedByName ? ` (${dep.resolvedByName})` : ''}
                      </span>
                    )}
                  </div>

                  {resolvable && !resolvedByOther ? (
                    <div className="dv-actions">
                      {!(isGroupDep && isResolved && !isPatron) && (
                        <select
                          className="dv-status-select"
                          aria-label="Bağımlılık durumunu değiştir"
                          value={dep.status}
                          disabled={updatingId === dep.id}
                          onChange={(e) => handleStatusChange(dep, e.target.value)}
                        >
                          <option value="Pending">Onay Bekliyor</option>
                          <option value="InProgress">İşlemde</option>
                          <option value="Resolved">Tamamlandı</option>
                          <option value="Rejected">Reddedildi</option>
                        </select>
                      )}
                      {!isResolved && (
                        <button
                          type="button"
                          className="dv-btn-resolve"
                          disabled={updatingId === dep.id}
                          onClick={() => handleStatusChange(dep, 'Resolved')}
                        >
                          <IconCheck width={13} height={13} />
                          <span>Tamamlandı İşaretle</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    !isResolved && (
                      <span className="dv-readonly-note">
                        {FORMAL_FORBIDDEN_MSG}
                      </span>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
