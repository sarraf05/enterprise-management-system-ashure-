import React, { useState, useEffect } from 'react';
import { tagsApi } from '../services/api';
import { IconPlus, IconClose } from './Icons';
import './TagSelector.css';

export const TAG_COLOR_PRESETS = [
  '#0078D4',
  '#0F766E',
  '#7C3AED',
  '#DB2777',
  '#D97706',
  '#DC2626',
  '#059669',
  '#475569',
];

export function TagBadges({ tags, max = 3, compact = false, prefixAt = false }) {
  const list = Array.isArray(tags) ? tags : [];
  if (list.length === 0) return null;
  const visible = list.slice(0, max);
  const overflow = list.length - visible.length;
  return (
    <span className={`tag-badges-row${compact ? ' compact' : ''}`}>
      {visible.map((t) => {
        const color = t.color || '#0078D4';
        return (
          <span
            key={t.id || t.name}
            className="tag-badge-chip"
            style={{
              '--tag-color': color,
            }}
            title={t.name}
          >
            <span className="tag-badge-dot" style={{ backgroundColor: color }} />
            <span>{prefixAt ? `@${t.name}` : t.name}</span>
          </span>
        );
      })}
      {overflow > 0 && (
        <span className="tag-badge-overflow" title={list.slice(max).map((x) => x.name).join(', ')}>
          +{overflow}
        </span>
      )}
    </span>
  );
}

function TagSelector({
  selectedTagIds = [],
  onChange,
  availableTags,
  onTagsUpdated,
  canCreate = true,
  label = 'Etiket / Unvanlar',
  placeholder = 'Örn: Backend, QA, DevOps',
}) {
  const [tags, setTags] = useState(Array.isArray(availableTags) ? availableTags : []);
  const [loading, setLoading] = useState(!Array.isArray(availableTags));
  const [creating, setCreating] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState(TAG_COLOR_PRESETS[0]);
  const [error, setError] = useState('');

  useEffect(() => {
    if (Array.isArray(availableTags)) {
      setTags(availableTags);
      setLoading(false);
      return;
    }
    let active = true;
    tagsApi
      .getAll()
      .then((res) => {
        if (!active) return;
        setTags(Array.isArray(res) ? res : []);
      })
      .catch(() => {
        if (active) setTags([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [availableTags]);

  const toggleTag = (tagId) => {
    const idNum = Number(tagId);
    const exists = selectedTagIds.map(Number).includes(idNum);
    const next = exists
      ? selectedTagIds.filter((id) => Number(id) !== idNum)
      : [...selectedTagIds, idNum];
    onChange(next);
  };

  const handleCreateTag = async (e) => {
    if (e) e.preventDefault();
    const cleaned = newName.trim().replace(/^@+/, '');
    if (cleaned.length < 2) {
      setError('Etiket adı en az 2 karakter olmalıdır.');
      return;
    }
    setCreating(true);
    setError('');
    try {
      const created = await tagsApi.create({ name: cleaned, color: newColor });
      const nextTags = [...tags, created].sort((a, b) => String(a.name).localeCompare(String(b.name), 'tr'));
      setTags(nextTags);
      if (onTagsUpdated) onTagsUpdated(nextTags);
      onChange([...selectedTagIds, created.id]);
      setNewName('');
      setShowCreate(false);
    } catch (err) {
      setError(err.message || 'Etiket oluşturulamadı.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="tag-selector">
      <div className="tag-selector-header">
        <span className="tag-selector-label">{label}</span>
        {canCreate && !showCreate && (
          <button
            type="button"
            className="tag-selector-add-btn"
            onClick={() => {
              setShowCreate(true);
              setError('');
            }}
          >
            <IconPlus width={12} height={12} />
            Yeni Etiket
          </button>
        )}
      </div>

      {loading ? (
        <div className="tag-selector-empty">Etiketler yükleniyor...</div>
      ) : tags.length === 0 ? (
        <div className="tag-selector-empty">
          Henüz tanımlı etiket yok. {canCreate ? 'İlk unvan etiketini ekleyebilirsiniz.' : ''}
        </div>
      ) : (
        <div className="tag-selector-grid">
          {tags.map((tag) => {
            const selected = selectedTagIds.map(Number).includes(Number(tag.id));
            return (
              <button
                key={tag.id}
                type="button"
                className={`tag-select-option${selected ? ' selected' : ''}`}
                style={{ '--tag-color': tag.color || '#0078D4' }}
                onClick={() => toggleTag(tag.id)}
              >
                <span className="tag-badge-dot" style={{ backgroundColor: tag.color || '#0078D4' }} />
                <span>{tag.name}</span>
                {typeof tag.userCount === 'number' && (
                  <span className="tag-option-count">{tag.userCount}</span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {canCreate && showCreate && (
        <div className="tag-create-inline">
          <div className="tag-create-row">
            <input
              type="text"
              className="form-input tag-create-input"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder={placeholder}
              maxLength={40}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleCreateTag();
                }
              }}
            />
            <button
              type="button"
              className="btn-primary tag-create-save"
              disabled={creating}
              onClick={handleCreateTag}
            >
              {creating ? '...' : 'Ekle'}
            </button>
            <button
              type="button"
              className="btn-ghost tag-create-cancel"
              onClick={() => {
                setShowCreate(false);
                setError('');
              }}
              aria-label="Kapat"
            >
              <IconClose width={14} height={14} />
            </button>
          </div>
          <div className="tag-color-row">
            {TAG_COLOR_PRESETS.map((c) => (
              <button
                key={c}
                type="button"
                className={`tag-color-swatch${newColor === c ? ' active' : ''}`}
                style={{ backgroundColor: c }}
                onClick={() => setNewColor(c)}
                aria-label={c}
              />
            ))}
          </div>
          {error && <div className="tag-create-error">{error}</div>}
        </div>
      )}
    </div>
  );
}

export default TagSelector;
