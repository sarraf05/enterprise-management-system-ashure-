import React, { useState, useEffect } from 'react';
import WideModal from './WideModal';
import './TeamModal.css';

const PRESET_COLORS = [
  { name: 'Azure Mavi', value: '#0078D4' },
  { name: 'Orman Yeşili', value: '#107C10' },
  { name: 'Azure Turuncu', value: '#D83B01' },
  { name: 'Kurumsal Mor', value: '#8661C5' },
  { name: 'Deniz Mavisi', value: '#008272' },
  { name: 'Kırmızı Mercan', value: '#D13438' },
];

export default function TeamModal({ isOpen, mode, team, onClose, onSave }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [iconColor, setIconColor] = useState('#0078D4');
  const [error, setError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  useEffect(() => {
    if (team && mode === 'edit') {
      setName(team.name ?? team.Name ?? '');
      setDescription(team.description ?? team.Description ?? '');
      setIconColor(team.iconColor ?? team.IconColor ?? '#0078D4');
    } else {
      setName('');
      setDescription('');
      setIconColor('#0078D4');
    }
    setError('');
  }, [team, mode, isOpen]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Lütfen ekip adını giriniz.');
      return;
    }

    setIsSubmitting(true);
    setError('');

    try {
      await onSave({
        name: name.trim(),
        description: description.trim(),
        iconColor,
      });
      onClose();
    } catch (err) {
      setError(err.message || 'İşlem sırasında bir hata oluştu.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <WideModal
      isOpen={isOpen}
      title={mode === 'edit' ? 'Ekibi Düzenle' : 'Yeni Ekip Oluştur'}
      subtitle="Ekip kimliği, sorumluluk alanı ve görsel ayrım rengini belirleyiniz."
      icon={<span className="modal-color-preview" style={{ backgroundColor: iconColor }} />}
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
            {isSubmitting ? 'Kaydediliyor...' : mode === 'edit' ? 'Değişiklikleri Kaydet' : 'Ekibi Oluştur'}
          </button>
        </>
      }
    >
      <div className="wide-modal-grid">
        <div className="wide-modal-col">
          <div className="form-group">
            <label htmlFor="team-name">Ekip Adı <span className="required">*</span></label>
            <input
              id="team-name"
              type="text"
              placeholder="Örn: Mobil Geliştirme Ekibi"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              autoFocus
            />
          </div>

          <div className="form-group">
            <label htmlFor="team-desc">Ekip Görevi ve Açıklaması</label>
            <textarea
              id="team-desc"
              rows="4"
              placeholder="Bu ekibin ana sorumluluklarını ve odak alanını belirtin..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
          </div>
        </div>

        <div className="wide-modal-col">
          <div className="wide-modal-section-card">
            <h3 className="wide-modal-section-title">Görsel Kimlik</h3>
            <div className="form-group">
              <label>Ekip Rengi (Görsel Ayrım)</label>
              <div className="color-palette">
                {PRESET_COLORS.map((col) => (
                  <button
                    type="button"
                    key={col.value}
                    className={`color-swatch ${iconColor === col.value ? 'selected' : ''}`}
                    style={{ backgroundColor: col.value }}
                    onClick={() => setIconColor(col.value)}
                    title={col.name}
                    aria-label={col.name}
                  />
                ))}
              </div>
            </div>
            <p style={{ margin: 0, fontSize: '0.82rem', color: '#64748B', lineHeight: 1.45 }}>
              Seçilen renk; ekip kartlarında, bağımlılık akışlarında ve bildirim etiketlerinde biriminizi ayırt etmek için kullanılır.
            </p>
          </div>
        </div>
      </div>
    </WideModal>
  );
}
