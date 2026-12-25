import React, { useState, useEffect } from 'react';
import { IconLock, IconAlert } from './Icons';
import WideModal from './WideModal';
import './TeamModal.css';
import './CloseSprintModal.css';

export default function CloseSprintModal({
  isOpen,
  sprint,
  openSprints,
  incompleteItems,
  onClose,
  onConfirmClose,
}) {
  const [rolloverMode, setRolloverMode] = useState('backlog'); // 'backlog' | 'sprint'
  const [targetSprintId, setTargetSprintId] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');

  const availableTargets = (openSprints || []).filter((s) => s.id !== sprint?.id && !s.isClosed);

  useEffect(() => {
    if (isOpen) {
      setRolloverMode('backlog');
      setTargetSprintId(availableTargets[0] ? String(availableTargets[0].id) : '');
      setError('');
    }
  }, [isOpen, sprint?.id]);

  if (!sprint) return null;

  const incompletePoints = (incompleteItems || []).reduce(
    (sum, item) => sum + (Number(item.storyPoints) || 0),
    0
  );

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (rolloverMode === 'sprint' && !targetSprintId) {
      setError('Lütfen tamamlanmamış işlerin aktarılacağı açık bir sprint seçin.');
      return;
    }

    setIsSubmitting(true);
    setError('');
    try {
      const destinationId = rolloverMode === 'sprint' ? parseInt(targetSprintId, 10) : null;
      await onConfirmClose(sprint.id, destinationId);
      onClose();
    } catch (err) {
      setError(err.message || 'Sprint kapatılırken bir hata oluştu.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <WideModal
      isOpen={isOpen}
      title={`Sprinti Kapat: ${sprint.name}`}
      subtitle="Kapanış özetini kontrol edin ve tamamlanmamış işlerin devredileceği hedefi belirleyin."
      icon={
        <span className="close-sprint-icon-wrap">
          <IconLock width={16} height={16} />
        </span>
      }
      error={error}
      onClose={onClose}
      onSubmit={handleSubmit}
      footer={
        <>
          <button
            type="button"
            className="btn-secondary"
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
            <IconLock width={14} height={14} />
            <span>{isSubmitting ? 'Kapatılıyor...' : 'Sprinti Kapat ve Arşivle'}</span>
          </button>
        </>
      }
    >
      <div className="wide-modal-grid">
        <div className="wide-modal-col">
          <div className="close-sprint-summary">
            <div className="summary-stat">
              <span className="summary-stat-label">Açık / Tamamlanmamış İş</span>
              <strong className="summary-stat-value">{incompleteItems.length}</strong>
            </div>
            <div className="summary-stat">
              <span className="summary-stat-label">Devredilecek Puan</span>
              <strong className="summary-stat-value">{incompletePoints} SP</strong>
            </div>
          </div>

          <div className="wide-modal-section-card">
            <h3 className="wide-modal-section-title">Arşiv Bilgilendirmesi</h3>
            <p style={{ margin: 0, fontSize: '0.84rem', color: '#475569', lineHeight: 1.5 }}>
              Kapatılan sprintler salt-okunur arşiv moduna alınır. Yetkili yöneticiler ihtiyaç halinde sprinti daha sonra yeniden açabilir.
            </p>
          </div>
        </div>

        <div className="wide-modal-col">
          {incompleteItems.length > 0 ? (
            <div className="rollover-options">
              <p className="rollover-hint">
                <IconAlert width={15} height={15} />
                <span>
                  Durumu <strong>Closed</strong> olmayan işler için devir hedefini belirleyin:
                </span>
              </p>

              <label
                className={`rollover-option-card ${rolloverMode === 'backlog' ? 'is-selected' : ''}`}
              >
                <input
                  type="radio"
                  name="rolloverMode"
                  value="backlog"
                  checked={rolloverMode === 'backlog'}
                  onChange={() => setRolloverMode('backlog')}
                />
                <div className="rollover-option-text">
                  <strong>Backlog&apos;a Taşı</strong>
                  <span>Tamamlanmamış işlerin sprint ataması temizlenir (SprintId = null).</span>
                </div>
              </label>

              <label
                className={`rollover-option-card ${rolloverMode === 'sprint' ? 'is-selected' : ''} ${
                  availableTargets.length === 0 ? 'is-disabled' : ''
                }`}
              >
                <input
                  type="radio"
                  name="rolloverMode"
                  value="sprint"
                  checked={rolloverMode === 'sprint'}
                  onChange={() => setRolloverMode('sprint')}
                  disabled={availableTargets.length === 0}
                />
                <div className="rollover-option-text">
                  <strong>Hedef Açık Sprint&apos;e Aktar</strong>
                  {availableTargets.length === 0 ? (
                    <span>Bu ekipte başka açık sprint bulunmuyor.</span>
                  ) : (
                    <span>Tamamlanmamış işleri seçili açık sprinte devreder.</span>
                  )}
                </div>
              </label>

              {rolloverMode === 'sprint' && availableTargets.length > 0 && (
                <div className="form-group">
                  <label htmlFor="rollover-target-sprint">Hedef Açık Sprint</label>
                  <select
                    id="rollover-target-sprint"
                    value={targetSprintId}
                    onChange={(e) => setTargetSprintId(e.target.value)}
                  >
                    {availableTargets.map((sp) => (
                      <option key={sp.id} value={sp.id}>
                        {sp.name} {sp.isActive ? '(Aktif)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          ) : (
            <div className="all-closed-notice">
              Bu sprintteki tüm iş öğeleri tamamlanmış (Closed). Sprint salt-okunur arşiv moduna alınacaktır.
            </div>
          )}
        </div>
      </div>
    </WideModal>
  );
}
