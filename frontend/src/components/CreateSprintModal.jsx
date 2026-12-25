import React, { useState, useEffect, useMemo } from 'react';
import { IconCalendar } from './Icons';
import WideModal from './WideModal';
import DependencyLinesEditor, { validateDependencyRows } from './DependencyLinesEditor';
import { useAuth } from '../context/AuthContext';
import './TeamModal.css';

export default function CreateSprintModal({
  isOpen,
  teamId,
  teamsDirectory = [],
  workItems = [],
  onClose,
  onCreate,
}) {
  const { isPatron, isLeader, hasPermission } = useAuth();
  const canManageDeps = isPatron || isLeader || hasPermission('canManageDependencies');

  const [name, setName] = useState('');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [dependencyRows, setDependencyRows] = useState([]);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  const selectableStories = useMemo(
    () => (Array.isArray(workItems) ? workItems : []).filter((w) => w.type === 'UserStory' && w.status !== 'Closed'),
    [workItems]
  );

  useEffect(() => {
    if (isOpen) {
      const today = new Date();
      const twoWeeksLater = new Date();
      twoWeeksLater.setDate(today.getDate() + 14);

      setName('');
      setStartDate(today.toISOString().split('T')[0]);
      setEndDate(twoWeeksLater.toISOString().split('T')[0]);
      setIsActive(true);
      setDependencyRows([]);
      setError('');
    }
  }, [isOpen]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Lütfen sprint adını giriniz.');
      return;
    }
    if (!startDate || !endDate) {
      setError('Lütfen başlangıç ve bitiş tarihlerini seçiniz.');
      return;
    }
    if (new Date(endDate) < new Date(startDate)) {
      setError('Bitiş tarihi başlangıç tarihinden önce olamaz.');
      return;
    }

    let dependenciesPayload = [];
    if (canManageDeps && dependencyRows.length > 0) {
      const validation = validateDependencyRows(dependencyRows);
      if (!validation.valid) {
        setError(validation.error);
        return;
      }
      dependenciesPayload = validation.payload;
    }

    setIsSubmitting(true);
    setError('');

    try {
      await onCreate({
        teamId,
        name: name.trim(),
        startDate: new Date(startDate).toISOString(),
        endDate: new Date(endDate).toISOString(),
        isActive,
        ...(dependenciesPayload.length > 0 ? { dependencies: dependenciesPayload } : {}),
      });
      onClose();
    } catch (err) {
      setError(err.message || 'Sprint oluşturulamadı.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <WideModal
      isOpen={isOpen}
      title="Yeni Sprint Oluştur"
      subtitle="Sprint dönemi bilgilerini girin ve gerekirse diğer birimlerden beklenen bağımlılıkları tanımlayın."
      icon={
        <span
          className="modal-color-preview"
          style={{
            backgroundColor: '#EFF6FC',
            color: '#0078D4',
            width: '34px',
            height: '34px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: '10px',
          }}
        >
          <IconCalendar width={17} height={17} />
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
            {isSubmitting ? 'Oluşturuluyor...' : 'Sprinti Oluştur'}
          </button>
        </>
      }
    >
      <div className={canManageDeps ? 'wide-modal-grid' : 'wide-modal-col'}>
        <div className="wide-modal-col">
          <div className="form-group">
            <label htmlFor="sprint-name">
              Sprint Adı <span className="required">*</span>
            </label>
            <input
              id="sprint-name"
              type="text"
              placeholder="Örn: Sprint 2 - Ödeme Altyapısı"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              autoFocus
            />
          </div>

          <div className="form-row-two">
            <div className="form-group">
              <label htmlFor="sprint-start">
                Başlangıç Tarihi <span className="required">*</span>
              </label>
              <input
                id="sprint-start"
                type="date"
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                required
              />
            </div>

            <div className="form-group">
              <label htmlFor="sprint-end">
                Bitiş Tarihi <span className="required">*</span>
              </label>
              <input
                id="sprint-end"
                type="date"
                value={endDate}
                onChange={(e) => setEndDate(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="form-checkbox-card">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
              />
              <div className="checkbox-text">
                <strong>Aktif Sprint Olarak Başlat</strong>
                <p>Sprint yönetimi ekranında varsayılan çalışma dönemi olarak seçili gelir.</p>
              </div>
            </label>
          </div>
        </div>

        {canManageDeps && (
          <div className="wide-modal-col">
            <DependencyLinesEditor
              rows={dependencyRows}
              onChange={setDependencyRows}
              teamsDirectory={teamsDirectory}
              currentTeamId={teamId}
              selectableStories={selectableStories}
              showSourceStorySelector
              disabled={isSubmitting}
              title="Dış Birim Bağımlılığı Ekle"
              hint="Sprint oluşturulurken diğer birimlere bağımlılık talebi iletebilirsiniz. Seçili bir User Story yoksa doğrudan sprint seviyesinde kaydedilir."
            />
          </div>
        )}
      </div>
    </WideModal>
  );
}