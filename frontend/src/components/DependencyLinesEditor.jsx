import React from 'react';
import { IconLink, IconPlus, IconTrash } from './Icons';
import { getDisplayCode } from '../utils/hierarchy';
import './DependencyLinesEditor.css';

export const MAX_DEPENDENCY_DESC_LENGTH = 1000;

export function createEmptyDependencyRow() {
  return {
    key: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    targetTeamId: '',
    sourceWorkItemId: '',
    description: '',
  };
}

export function validateDependencyRows(rows = []) {
  const payload = [];
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const targetTeamId = parseInt(row.targetTeamId, 10);
    const trimmedDesc = String(row.description || '').trim();
    const hasStory = row.sourceWorkItemId !== '' && row.sourceWorkItemId !== null && row.sourceWorkItemId !== undefined;
    const isCompletelyEmpty = !targetTeamId && !trimmedDesc && !hasStory;
    if (isCompletelyEmpty) continue;

    if (!targetTeamId) {
      return {
        valid: false,
        error: `${i + 1}. bağımlılık satırı için hedef birim seçiniz.`,
        payload: [],
      };
    }
    if (!trimmedDesc) {
      return {
        valid: false,
        error: 'Lütfen ihtiyaç açıklamasını giriniz.',
        payload: [],
      };
    }
    if (trimmedDesc.length > MAX_DEPENDENCY_DESC_LENGTH) {
      return {
        valid: false,
        error: `İhtiyaç açıklaması en fazla ${MAX_DEPENDENCY_DESC_LENGTH} karakter olabilir.`,
        payload: [],
      };
    }

    payload.push({
      targetTeamId,
      sourceWorkItemId: hasStory ? parseInt(row.sourceWorkItemId, 10) : null,
      description: trimmedDesc,
    });
  }
  return { valid: true, error: '', payload };
}

export function getCharCounterClass(length) {
  if (length >= MAX_DEPENDENCY_DESC_LENGTH) return 'char-counter is-limit';
  if (length >= 900) return 'char-counter is-warn';
  return 'char-counter';
}

export default function DependencyLinesEditor({
  rows = [],
  onChange,
  teamsDirectory = [],
  currentTeamId,
  selectableStories = [],
  showSourceStorySelector = false,
  disabled = false,
  title = 'Dış Birim Bağımlılığı Ekle',
  hint = 'İsteğe bağlı olarak oluşturma sırasında diğer birimlerden beklenen bağımlılıkları ekleyebilirsiniz.',
}) {
  const targetTeams = (Array.isArray(teamsDirectory) ? teamsDirectory : []).filter(
    (t) => Number(t.id) !== Number(currentTeamId)
  );

  const handleAddRow = () => {
    onChange([...rows, createEmptyDependencyRow()]);
  };

  const handleRemoveRow = (key) => {
    onChange(rows.filter((r) => r.key !== key));
  };

  const handleUpdateRow = (key, field, value) => {
    onChange(rows.map((r) => (r.key === key ? { ...r, [field]: value } : r)));
  };

  return (
    <div className="dep-editor-card">
      <div className="dep-editor-header">
        <div className="dep-editor-heading">
          <IconLink width={15} height={15} />
          <span>{title}</span>
          <span className="dep-editor-optional">Opsiyonel</span>
        </div>
        <button
          type="button"
          className="dep-editor-add-btn"
          disabled={disabled || targetTeams.length === 0}
          onClick={handleAddRow}
        >
          <IconPlus width={13} height={13} />
          <span>Satır Ekle</span>
        </button>
      </div>

      <p className="dep-editor-hint">{hint}</p>

      {targetTeams.length === 0 ? (
        <div className="dep-editor-empty">
          Bağımlılık tanımlamak için organizasyonda başka bir birim bulunmalıdır.
        </div>
      ) : rows.length === 0 ? (
        <div className="dep-editor-empty">
          Henüz dış birim bağımlılığı eklenmedi. Eklemek için <strong>Satır Ekle</strong> butonunu kullanın.
        </div>
      ) : (
        <div className="dep-editor-rows">
          {rows.map((row, index) => {
            const descLen = String(row.description || '').length;
            return (
              <div key={row.key} className="dep-editor-row">
                <div className="dep-editor-row-top">
                  <span className="dep-editor-row-index">Bağımlılık #{index + 1}</span>
                  <button
                    type="button"
                    className="dep-editor-remove-btn"
                    onClick={() => handleRemoveRow(row.key)}
                    disabled={disabled}
                    title="Satırı kaldır"
                    aria-label={`${index + 1}. bağımlılık satırını kaldır`}
                  >
                    <IconTrash width={13} height={13} />
                    <span>Kaldır</span>
                  </button>
                </div>

                <div className={showSourceStorySelector ? 'dep-editor-selects-two' : 'dep-editor-selects-one'}>
                  <label className="dep-editor-field">
                    <span>Hedef Birim *</span>
                    <select
                      value={row.targetTeamId}
                      disabled={disabled}
                      onChange={(e) => handleUpdateRow(row.key, 'targetTeamId', e.target.value)}
                    >
                      <option value="">Hedef birim seçiniz...</option>
                      {targetTeams.map((team) => (
                        <option key={team.id} value={team.id}>
                          {team.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  {showSourceStorySelector && (
                    <label className="dep-editor-field">
                      <span>İlgili User Story (Opsiyonel)</span>
                      <select
                        value={row.sourceWorkItemId}
                        disabled={disabled}
                        onChange={(e) => handleUpdateRow(row.key, 'sourceWorkItemId', e.target.value)}
                      >
                        <option value="">Doğrudan Sprint Bağımlılığı</option>
                        {selectableStories.map((story) => (
                          <option key={story.id} value={story.id}>
                            {getDisplayCode(story)} · {story.title}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </div>

                <label className="dep-editor-field">
                  <span>İhtiyaç Açıklaması *</span>
                  <textarea
                    rows={2}
                    maxLength={MAX_DEPENDENCY_DESC_LENGTH}
                    disabled={disabled}
                    placeholder="Hedef birimden beklenen teslimat, teknik sözleşme veya onay detayını yazınız..."
                    value={row.description}
                    onChange={(e) => handleUpdateRow(row.key, 'description', e.target.value)}
                  />
                  <div className="dep-editor-meta-row">
                    <span className="dep-editor-meta-hint">
                      Boşluk harici açıklama zorunludur.
                    </span>
                    <span className={getCharCounterClass(descLen)}>
                      {descLen} / {MAX_DEPENDENCY_DESC_LENGTH}
                    </span>
                  </div>
                </label>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
