import React, { useState, useEffect } from 'react';
import { IconAlert, IconCheck, IconBug } from './Icons';
import { PRIORITY_OPTIONS, getDisplayCode } from '../utils/hierarchy';
import { useAuth } from '../context/AuthContext';
import WideModal from './WideModal';
import DependencyLinesEditor, { validateDependencyRows } from './DependencyLinesEditor';
import './CreateWorkItemModal.css';

export default function CreateWorkItemModal({
  isOpen,
  teamId,
  sprints,
  allWorkItems,
  teamsDirectory = [],
  defaultParent,
  defaultType,
  defaultSprintId,
  onClose,
  onCreate,
}) {
  const { isPatron, isLeader, canCreateWorkItemType, hasPermission } = useAuth();
  const canManageDeps = isPatron || isLeader || hasPermission('canManageDependencies');
  const [type, setType] = useState('Task');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [parentId, setParentId] = useState('');
  const [sprintId, setSprintId] = useState('');
  const [storyPoints, setStoryPoints] = useState('');
  const [estimatedHours, setEstimatedHours] = useState('');
  const [externalDependency, setExternalDependency] = useState('');
  const [dependencyRows, setDependencyRows] = useState([]);
  const [acceptanceCriteria, setAcceptanceCriteria] = useState('');
  const [priority, setPriority] = useState('Medium');
  const [status, setStatus] = useState('New');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen) {
      let nextType = 'Task';
      if (defaultParent) {
        setParentId(String(defaultParent.id));
        if (defaultParent.type === 'Epic') nextType = 'Feature';
        else if (defaultParent.type === 'Feature') nextType = 'UserStory';
        else if (defaultParent.type === 'UserStory') nextType = 'Task';
        else nextType = 'Task';
      } else if (defaultType) {
        nextType = defaultType;
        setParentId('');
      } else {
        nextType = 'Task';
        setParentId('');
      }
      if (!canCreateWorkItemType(nextType)) {
        nextType = 'Task';
      }
      setType(nextType);

      if (defaultSprintId) {
        const sp = sprints.find((s) => s.id === defaultSprintId);
        setSprintId(sp && !sp.isClosed ? String(defaultSprintId) : '');
      } else {
        setSprintId('');
      }

      setTitle('');
      setDescription('');
      setStoryPoints('');
      setEstimatedHours('');
      setExternalDependency('');
      setDependencyRows([]);
      setAcceptanceCriteria('');
      setPriority('Medium');
      setStatus('New');
      setError('');
    }
  }, [isOpen, defaultParent, defaultType, defaultSprintId, sprints]);

  const getEligibleParents = () => {
    if (type === 'Feature') return allWorkItems.filter((w) => w.type === 'Epic');
    if (type === 'UserStory') return allWorkItems.filter((w) => w.type === 'Feature');
    if (type === 'Task') return allWorkItems.filter((w) => w.type === 'UserStory');
    if (type === 'Bug') return allWorkItems.filter((w) => w.type === 'Feature' || w.type === 'UserStory');
    return [];
  };

  const eligibleParents = getEligibleParents();

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('Lütfen bir başlık giriniz.');
      return;
    }

    const parsedPoints = storyPoints === '' ? null : Number(storyPoints);
    if (parsedPoints !== null && (!Number.isInteger(parsedPoints) || parsedPoints < 0)) {
      setError('Story Points 0 veya pozitif bir tam sayı olmalıdır.');
      return;
    }

    const parsedHours = estimatedHours === '' ? null : Number(estimatedHours);
    if (parsedHours !== null && (!Number.isFinite(parsedHours) || parsedHours < 0)) {
      setError('Tahmini saat 0 veya pozitif bir sayı olmalıdır.');
      return;
    }

    let dependenciesPayload = [];
    if (type === 'UserStory' && canManageDeps && dependencyRows.length > 0) {
      const validation = validateDependencyRows(dependencyRows);
      if (!validation.valid) {
        setError(validation.error);
        return;
      }
      dependenciesPayload = validation.payload.map((d) => ({
        targetTeamId: d.targetTeamId,
        description: d.description,
      }));
    }

    setIsSubmitting(true);
    setError('');

    try {
      await onCreate({
        teamId,
        type,
        title: title.trim(),
        description: description.trim(),
        parentId: parentId ? parseInt(parentId, 10) : null,
        sprintId: sprintId ? parseInt(sprintId, 10) : null,
        storyPoints: type === 'UserStory' ? parsedPoints : null,
        estimatedHours: type === 'UserStory' ? parsedHours : null,
        externalDependency: type === 'UserStory' ? externalDependency.trim() : null,
        acceptanceCriteria: type === 'Task' ? acceptanceCriteria.trim() : null,
        priority,
        status,
        ...(dependenciesPayload.length > 0 ? { dependencies: dependenciesPayload } : {}),
      });
      onClose();
    } catch (err) {
      setError(err.message || 'İş öğesi oluşturulamadı.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <WideModal
      isOpen={isOpen}
      title={
        defaultParent
          ? `Alt Öğe Ekle (${getDisplayCode(defaultParent)} altına)`
          : 'Yeni İş Öğesi Ekle'
      }
      subtitle="Hiyerarşik tür, öncelik, planlama detayları ve isteğe bağlı dış birim bağımlılıklarını belirleyiniz."
      icon={
        <span className={`type-badge type-badge--${type.toLowerCase()}`}>
          {type === 'Bug' && <IconBug width={12} height={12} />}
          <span>{type}</span>
        </span>
      }
      error={error}
      onClose={onClose}
      onSubmit={handleSubmit}
      footer={
        <>
          <button
            type="button"
            className="btn-cancel"
            onClick={onClose}
            disabled={isSubmitting}
          >
            Vazgeç
          </button>
          <button
            type="submit"
            className="btn-primary"
            disabled={isSubmitting}
          >
            {isSubmitting ? 'Ekleniyor...' : 'Öğeyi Oluştur'}
          </button>
        </>
      }
    >
      <div className="wide-modal-grid">
        {/* Sol Sütun: Temel Bilgiler */}
        <div className="wide-modal-col">
          <div className="form-row-two">
            <div className="form-group">
              <label htmlFor="wi-type">İş Öğesi Türü <span className="required">*</span></label>
              <select
                id="wi-type"
                value={type}
                onChange={(e) => {
                  setType(e.target.value);
                  setParentId('');
                  if (e.target.value !== 'UserStory') setDependencyRows([]);
                }}
              >
                {canCreateWorkItemType('Epic') && (
                  <option value="Epic">Epic (Büyük Stratejik Hedef)</option>
                )}
                {canCreateWorkItemType('Feature') && (
                  <option value="Feature">Feature (Özellik / Modül)</option>
                )}
                {canCreateWorkItemType('UserStory') && (
                  <option value="UserStory">User Story (Kullanıcı Hikayesi)</option>
                )}
                <option value="Task">Task (Teknik Görev)</option>
                <option value="Bug">Bug (Hata Kaydı)</option>
              </select>
            </div>

            <div className="form-group">
              <label htmlFor="wi-priority">Öncelik (Priority)</label>
              <select
                id="wi-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value)}
              >
                {PRIORITY_OPTIONS.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {type !== 'Epic' && (
            <div className="form-group">
              <label htmlFor="wi-parent">
                Bağlı Olduğu Üst Öğe{' '}
                {type === 'Feature'
                  ? '(Epic)'
                  : type === 'UserStory'
                    ? '(Feature)'
                    : type === 'Bug'
                      ? '(Feature / User Story — Opsiyonel)'
                      : '(User Story)'}
              </label>
              <select
                id="wi-parent"
                value={parentId}
                onChange={(e) => setParentId(e.target.value)}
              >
                <option value="">{type === 'Bug' ? '(Bağımsız Bug - Üst Öğe Yok)' : '(Üst Öğe Seçin)'}</option>
                {eligibleParents.map((p) => (
                  <option key={p.id} value={p.id}>
                    {getDisplayCode(p)} · {p.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="form-group">
            <label htmlFor="wi-title">Başlık <span className="required">*</span></label>
            <input
              id="wi-title"
              type="text"
              placeholder="Örn: 3D Secure SMS Doğrulama Entegrasyonu"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              autoFocus
            />
          </div>

          <div className="form-group">
            <label htmlFor="wi-desc">Açıklama</label>
            <textarea
              id="wi-desc"
              rows="4"
              placeholder="Detaylar, teknik notlar veya kullanıcı isterleri..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
        </div>

        {/* Sağ Sütun: Planlama, Puanlama ve Bağımlılıklar */}
        <div className="wide-modal-col">
          <div className="wide-modal-section-card">
            <h3 className="wide-modal-section-title">Planlama &amp; Tahminleme</h3>
            <div className="form-group">
              <label htmlFor="wi-sprint">Sprint Ataması</label>
              <select
                id="wi-sprint"
                value={sprintId}
                onChange={(e) => setSprintId(e.target.value)}
              >
                <option value="">(Backlog - Henüz Sprint&apos;e Atanmadı)</option>
                {sprints.map((s) => (
                  <option key={s.id} value={s.id} disabled={Boolean(s.isClosed)}>
                    {s.name} {s.isClosed ? '(Kapalı - Arşiv)' : s.isActive ? '(Aktif)' : ''}
                  </option>
                ))}
              </select>
            </div>

            {type === 'UserStory' && (
              <div className="form-row-two">
                <div className="form-group">
                  <label htmlFor="wi-sp">Story Points</label>
                  <input
                    id="wi-sp"
                    type="number"
                    min="0"
                    step="1"
                    placeholder="Örn: 5"
                    value={storyPoints}
                    onChange={(e) => setStoryPoints(e.target.value)}
                  />
                </div>

                <div className="form-group">
                  <label htmlFor="wi-hours">Tahmini Saat</label>
                  <input
                    id="wi-hours"
                    type="number"
                    min="0"
                    step="0.5"
                    placeholder="Örn: 8"
                    value={estimatedHours}
                    onChange={(e) => setEstimatedHours(e.target.value)}
                  />
                </div>
              </div>
            )}

            {type === 'Task' && (
              <div className="form-group criteria-field">
                <label htmlFor="wi-criteria" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <IconCheck width={15} height={15} />
                  <span>Kabul Kriterleri (Acceptance Criteria)</span>
                </label>
                <textarea
                  id="wi-criteria"
                  rows="3"
                  placeholder="Örn: Timeout 5 sn olmalı, geçersiz imzada hata dönmeli..."
                  value={acceptanceCriteria}
                  onChange={(e) => setAcceptanceCriteria(e.target.value)}
                />
              </div>
            )}

            {type === 'UserStory' && (
              <div className="form-group dependency-field">
                <label htmlFor="wi-dependency" style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <IconAlert width={15} height={15} />
                  <span>Harici Bağımlılık Notu{!canManageDeps ? ' (Salt-Okunur)' : ''}</span>
                </label>
                <input
                  id="wi-dependency"
                  type="text"
                  disabled={!canManageDeps}
                  placeholder={canManageDeps ? 'Örn: Üçüncü taraf API anahtarları veya servis sözleşmesi...' : 'Bağımlılık düzenleme yetkiniz yok'}
                  value={externalDependency}
                  onChange={(e) => setExternalDependency(e.target.value)}
                />
              </div>
            )}
          </div>

          {type === 'UserStory' && canManageDeps && (
            <DependencyLinesEditor
              rows={dependencyRows}
              onChange={setDependencyRows}
              teamsDirectory={teamsDirectory}
              currentTeamId={teamId}
              disabled={isSubmitting}
              title="Dış Birim Bağımlılığı Ekle"
              hint="Bu kullanıcı hikayesi oluşturulurken ilişkili diğer birimlere resmi bağımlılık talebi oluşturulur."
            />
          )}
        </div>
      </div>
    </WideModal>
  );
}