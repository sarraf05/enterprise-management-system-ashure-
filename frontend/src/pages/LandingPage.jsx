import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  IconLayers,
  IconColumns,
  IconShield,
  IconLink,
  IconLock,
  IconUnlock,
  IconEye,
  IconEpic,
  IconFeature,
  IconUserStory,
  IconTask,
  IconCheck,
  IconAlert,
  IconArrowRight,
  IconArrowUpRight,
  IconBuilding,
  IconMessage,
  IconHistory,
  IconKey,
  IconUsers,
  IconAtSign,
  IconHash,
} from '../components/Icons';
import './LandingPage.css';

const ICON_SW = 1.75;

const NAV_LINKS = [
  { id: 'ozellikler', label: 'Özellikler' },
  { id: 'mimari', label: 'Mimari' },
  { id: 'guvenlik', label: 'Güvenlik' },
  { id: 'demo', label: 'Demo Akışı' },
];

const HERO_TABS = [
  { id: 'board', label: 'Sprint Board', icon: IconColumns },
  { id: 'transparency', label: 'Şirket Şeffaflığı', icon: IconUsers },
  { id: 'messaging', label: 'Şifreli Mesaj', icon: IconLock },
];

const BOARD_SAMPLE_ITEMS = [
  {
    code: 'Epic #1',
    title: 'Gözlemlenebilirlik Altyapısı',
    type: 'Epic',
    status: 'InProgress',
    statusLabel: 'Testing',
    points: null,
    Icon: IconEpic,
  },
  {
    code: 'Feature #4',
    title: 'API Log ve Denetim Hattı',
    type: 'Feature',
    status: 'New',
    statusLabel: 'New',
    points: null,
    Icon: IconFeature,
  },
  {
    code: 'Story #12',
    title: 'API Log İzleme',
    type: 'UserStory',
    status: 'Blocked',
    statusLabel: 'Block',
    points: '5 SP',
    Icon: IconUserStory,
    highlight: true,
  },
  {
    code: 'Task #27',
    title: 'ProblemDetails eşleme testi',
    type: 'Task',
    status: 'Closed',
    statusLabel: 'Closed',
    points: null,
    Icon: IconTask,
  },
];

const TRANSPARENCY_SAMPLE_TEAMS = [
  { name: 'Platform Çekirdek', assigned: 24, completed: 19, color: '#0078D4' },
  { name: 'Mobil Deneyim', assigned: 18, completed: 15, color: '#0EA5E9' },
  { name: 'Veri ve Güvenlik', assigned: 12, completed: 12, color: '#10B981' },
  { name: 'Entegrasyon Ekibi', assigned: 0, completed: 0, color: '#64748B', emptyLabel: 'Boş' },
];

const FEATURE_CHAPTERS = [
  {
    id: 'chapter-01',
    index: '01',
    title: 'Multi-Tenant İzolasyon & Dinamik RBAC',
    summary:
      'OrganizationId istemciden değil doğrulanmış JWT token içinden okunur; yabancı şirket sorgularında kaynak varlığını sızdırmamak için 404 Not Found döndürülür. Patron > Leader > Member hiyerarşisi koda gömülü değildir, UserPermissions tablosundan yönetilir.',
    meta: 'OrganizationId · JWT · UserPermissions · 404 Barrier',
    icon: IconShield,
  },
  {
    id: 'chapter-02',
    index: '02',
    title: 'Work Item Hiyerarşisi & Sprint Board',
    summary:
      'Epic, Feature, User Story, Task ve Bug ağaç yapısı tek tabloda ParentId (Self-Ref) ile tutulur; kullanıcıya iç veritabanı Id değeri yerine Story #12 gibi güvenli SequenceNumber gösterilir.',
    meta: 'Self-Ref ParentId · SequenceNumber · Optimistic UI',
    icon: IconLayers,
  },
  {
    id: 'chapter-03',
    index: '03',
    title: 'Şirket Geneli Şeffaflık & Dependency Lock',
    summary:
      'Tüm Ekipler ekranında aynı şirketteki ekipler Read-Only karşılaştırılır (Aktif Sprint / Son 7 Gün / Son 14 Gün); atanmış iş yoksa sıfıra bölme hatası üretmeden "Boş" veya "Limit Atanmadı" gösterilir. Dış bağımlılık bitmeden bir iş öğesi Closed yapılamaz.',
    meta: 'Read-Only · Aktif Sprint / 7G / 14G · Dependency Lock',
    icon: IconLink,
  },
  {
    id: 'chapter-04',
    index: '04',
    title: 'AES-256-GCM Şifreli Kurumsal Mesajlaşma',
    summary:
      'Outlook tarzı To / CC, @kişi ve #iş_öğesi etiketleme desteği. Mesaj başlık ve içerikleri 12-byte Nonce, 16-byte Auth Tag ve AAD = org:{OrganizationId} ile şifrelenir; Audit Logs yalnızca işlem meta verisi tutar.',
    meta: 'AES-256-GCM · 12B Nonce · 16B AuthTag · AAD',
    icon: IconLock,
  },
];

const KANBAN_STEPS = [
  { key: 'New', label: 'New', tone: 'neutral', desc: 'Sprint içine alındı, geliştirme bekliyor.' },
  { key: 'Testing', label: 'Testing', tone: 'info', desc: 'Kod doğrulama ve kabul testleri sürüyor.' },
  { key: 'Closed', label: 'Closed', tone: 'success', desc: 'Kriterler tamamlandı, puan sprinte işlendi.' },
];

const ARCHITECTURE_NODES = [
  {
    id: 'ui',
    step: '01',
    title: 'React + Vite (UI)',
    subtitle: 'Bellek İçi JWT · Optimistic UI',
    description:
      'İstemci erişim anahtarını yalnızca bellekte tutar, yerel depolamaya yazmaz ve tüm mutasyonları REST API kapısına iletir.',
    icon: IconLayers,
  },
  {
    id: 'gate',
    step: '02',
    title: 'Güvenlik Kapısı',
    subtitle: 'CORS · CSP · Rate Limit',
    description:
      'Her istek sıkı CORS doğrulamasından, HTTP güvenlik başlıklarından, CSP politikasından ve IP/hesap bazlı hız sınırından geçer.',
    icon: IconShield,
  },
  {
    id: 'api',
    step: '03',
    title: 'API & Servisler',
    subtitle: 'JWT · RBAC · AES-256-GCM',
    description:
      'JWT içindeki OrganizationId ve UserPermissions kuralları uygulanır; mesaj içerikleri serviste AES-256-GCM ile şifrelenir ve çözülür.',
    icon: IconKey,
  },
  {
    id: 'db',
    step: '04',
    title: 'SQLite / PostgreSQL Ready',
    subtitle: '12 İzole Tablo · Parametreli SQL',
    description:
      'Tüm sorgular parametreli olarak yürütülür; tenant anahtarı her tabloda zorunlu tutulur ve şema yönetilen PostgreSQL geçişine hazırdır.',
    icon: IconBuilding,
  },
];

function BrandMark({ size = 22 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3" y="3" width="8" height="8" rx="2" fill="#FFFFFF" />
      <rect x="13" y="3" width="8" height="8" rx="2" fill="#E0F2FE" fillOpacity="0.9" />
      <rect x="3" y="13" width="8" height="8" rx="2" fill="#7DD3FC" fillOpacity="0.9" />
      <rect x="13" y="13" width="8" height="8" rx="2" fill="#38BDF8" />
    </svg>
  );
}

function IconArrowUp({ width = 15, height = 15 }) {
  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={ICON_SW}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="12" y1="19" x2="12" y2="5" />
      <polyline points="5 12 12 5 19 12" />
    </svg>
  );
}

function IconArrowDown({ width = 14, height = 14 }) {
  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={ICON_SW}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <line x1="12" y1="5" x2="12" y2="19" />
      <polyline points="19 12 12 19 5 12" />
    </svg>
  );
}

function IconDatabase({ width = 18, height = 18 }) {
  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={ICON_SW}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <ellipse cx="12" cy="5" rx="9" ry="3" />
      <path d="M21 12c0 1.66-4 3-9 3s-9-1.34-9-3" />
      <path d="M3 5v14c0 1.66 4 3 9 3s9-1.34 9-3V5" />
    </svg>
  );
}

function IconAccessibility({ width = 18, height = 18 }) {
  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={ICON_SW}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="4.5" r="2" />
      <path d="M5 9.5h14" />
      <path d="M12 9.5v5.5" />
      <path d="M9 20l3-5 3 5" />
    </svg>
  );
}

function FeatureVisualPanel({ chapterIndex, kanbanStepIdx, onAdvanceKanban, depCompleted, onToggleDep, depShaking, depMessage, onTryCloseLocked, showCipherRaw, onToggleCipher }) {
  if (chapterIndex === 0) {
    return (
      <div className="ash-lp-sim ash-lp-sim--tenant" role="region" aria-label="Multi-Tenant izolasyon diyagramı">
        <div className="ash-lp-sim-head">
          <span className="ash-lp-sim-title">Tenant İzolasyon Bariyeri</span>
          <span className="ash-lp-sample-tag">Örnek Önizleme</span>
        </div>

        <div className="ash-lp-tenant-grid">
          <div className="ash-lp-tenant-box ash-lp-tenant-box--active">
            <div className="ash-lp-tenant-label">
              <IconBuilding width={15} height={15} strokeWidth={ICON_SW} />
              <span>Şirket A</span>
            </div>
            <div className="ash-lp-mono ash-lp-tenant-id">orgId: 101</div>
            <div className="ash-lp-tenant-rows">
              <div className="ash-lp-tenant-row">
                <span>Role</span>
                <span className="ash-lp-mono">Patron &gt; Leader</span>
              </div>
              <div className="ash-lp-tenant-row">
                <span>Kaynak</span>
                <span className="ash-lp-mono">Story #12</span>
              </div>
            </div>
          </div>

          <div className="ash-lp-barrier" aria-hidden="true">
            <span className="ash-lp-barrier-line" />
            <div className="ash-lp-barrier-shield">
              <IconShield width={16} height={16} strokeWidth={ICON_SW} />
              <span className="ash-lp-mono">404</span>
            </div>
            <span className="ash-lp-barrier-caption">Not Found</span>
            <span className="ash-lp-barrier-line" />
          </div>

          <div className="ash-lp-tenant-box">
            <div className="ash-lp-tenant-label">
              <IconBuilding width={15} height={15} strokeWidth={ICON_SW} />
              <span>Şirket B</span>
            </div>
            <div className="ash-lp-mono ash-lp-tenant-id">orgId: 204</div>
            <div className="ash-lp-tenant-rows">
              <div className="ash-lp-tenant-row">
                <span>Erişim</span>
                <span className="ash-lp-mono">İzole</span>
              </div>
              <div className="ash-lp-tenant-row">
                <span>Sorgu</span>
                <span className="ash-lp-mono">Reddedildi</span>
              </div>
            </div>
          </div>
        </div>

        <div className="ash-lp-sim-foot-note">
          <div className="ash-lp-onboarding-row">
            <IconUsers width={14} height={14} strokeWidth={ICON_SW} />
            <span className="ash-lp-mono">DailyLimit = null → UserConfigModal</span>
          </div>
          <p className="ash-lp-sim-desc">
            Yabancı şirketin kaydına gelen istekler 403 yerine 404 döndürür; varlık bilgisi sızdırılmaz.
          </p>
        </div>
      </div>
    );
  }

  if (chapterIndex === 1) {
    const activeStep = KANBAN_STEPS[kanbanStepIdx];
    const nextLabel = kanbanStepIdx === KANBAN_STEPS.length - 1 ? 'Başa Al (New)' : 'Durumu İlerlet';

    return (
      <div className="ash-lp-sim ash-lp-sim--kanban" role="region" aria-label="İnteraktif Sprint Board kartı">
        <div className="ash-lp-sim-head">
          <span className="ash-lp-sim-title">İnteraktif Sprint Board Kartı</span>
          <span className="ash-lp-sample-tag">Örnek Önizleme</span>
        </div>

        <div className="ash-lp-hierarchy-trail" aria-label="Üst öğe hiyerarşisi">
          <span className="ash-lp-trail-item">
            <IconEpic width={13} height={13} strokeWidth={ICON_SW} />
            <span>Epic #1</span>
          </span>
          <span className="ash-lp-trail-sep" aria-hidden="true">/</span>
          <span className="ash-lp-trail-item">
            <IconFeature width={13} height={13} strokeWidth={ICON_SW} />
            <span>Feature #4</span>
          </span>
          <span className="ash-lp-trail-sep" aria-hidden="true">/</span>
          <span className="ash-lp-trail-item ash-lp-trail-item--current">
            <IconUserStory width={13} height={13} strokeWidth={ICON_SW} />
            <span>Story #12</span>
          </span>
        </div>

        <div className="ash-lp-kanban-lanes" role="list" aria-label="Durum adımları">
          {KANBAN_STEPS.map((step, idx) => {
            const isCurrent = idx === kanbanStepIdx;
            const isPassed = idx < kanbanStepIdx;
            return (
              <div
                key={step.key}
                role="listitem"
                className={`ash-lp-kanban-lane ${isCurrent ? 'is-active' : ''} ${isPassed ? 'is-passed' : ''}`}
              >
                <span className="ash-lp-lane-label">{step.label}</span>
                {isCurrent && (
                  <div className={`ash-lp-mini-card ash-lp-mini-card--${step.tone}`}>
                    <div className="ash-lp-mini-card-top">
                      <span className="ash-lp-mono ash-lp-code">Story #12</span>
                      <span className="ash-lp-mono ash-lp-sp">5 SP</span>
                    </div>
                    <div className="ash-lp-mini-card-title">API Log İzleme</div>
                    <div className="ash-lp-mini-card-meta">Optimistic UI · SequenceNumber</div>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="ash-lp-sim-action-bar">
          <div className="ash-lp-sim-status-text">
            <span className={`ash-lp-state-text ash-lp-state-text--${activeStep.tone}`}>{activeStep.label}</span>
            <span className="ash-lp-sep" aria-hidden="true">·</span>
            <span>{activeStep.desc}</span>
          </div>
          <button
            type="button"
            className="ash-lp-sim-btn ash-lp-sim-btn--primary"
            onClick={onAdvanceKanban}
            aria-label="Story #12 durumunu ilerlet"
          >
            <span>{nextLabel}</span>
            <IconArrowRight width={14} height={14} strokeWidth={ICON_SW} />
          </button>
        </div>
      </div>
    );
  }

  if (chapterIndex === 2) {
    return (
      <div className="ash-lp-sim ash-lp-sim--lock" role="region" aria-label="Dependency Lock simülasyonu">
        <div className="ash-lp-sim-head">
          <span className="ash-lp-sim-title">Canlı Dependency Lock Simülasyonu</span>
          <span className="ash-lp-sample-tag">Örnek Önizleme</span>
        </div>

        <div className={`ash-lp-lock-card ${depShaking ? 'is-shaking' : ''} ${depCompleted ? 'is-unlocked' : ''}`}>
          <div className="ash-lp-lock-card-top">
            <div className="ash-lp-lock-title-group">
              {depCompleted ? (
                <IconUnlock width={16} height={16} strokeWidth={ICON_SW} className="ash-lp-icon-emerald" />
              ) : (
                <IconLock width={16} height={16} strokeWidth={ICON_SW} className="ash-lp-icon-amber" />
              )}
              <span className="ash-lp-mono ash-lp-code">Story #12</span>
              <span className="ash-lp-lock-name">API Log İzleme</span>
            </div>
            <span className="ash-lp-mono ash-lp-sp">5 SP</span>
          </div>

          <div className="ash-lp-dep-row">
            <div className="ash-lp-dep-info">
              <IconLink width={14} height={14} strokeWidth={ICON_SW} />
              <span>Bağlı Dış Görev: Güvenlik Ekibi — Task #19</span>
            </div>
            <button
              type="button"
              className={`ash-lp-dep-toggle ${depCompleted ? 'is-done' : ''}`}
              onClick={onToggleDep}
              aria-pressed={depCompleted}
            >
              {depCompleted ? (
                <>
                  <IconCheck width={13} height={13} strokeWidth={2} />
                  <span>Tamamlandı</span>
                </>
              ) : (
                <span>Dış Görevi Tamamla</span>
              )}
            </button>
          </div>

          <div className="ash-lp-lock-actions">
            <button
              type="button"
              className="ash-lp-sim-btn ash-lp-sim-btn--secondary"
              onClick={onTryCloseLocked}
            >
              <span>Closed Yap</span>
            </button>
            <span className="ash-lp-lock-hint">
              {depCompleted ? 'Kilit kalktı; durum güncellenebilir.' : 'Bağımlılık aktif — kilidi test edin.'}
            </span>
          </div>

          {depMessage && (
            <div
              className={`ash-lp-lock-alert ${depMessage.type === 'success' ? 'ash-lp-lock-alert--success' : 'ash-lp-lock-alert--amber'}`}
              role="status"
            >
              {depMessage.type === 'success' ? (
                <IconCheck width={15} height={15} strokeWidth={2} />
              ) : (
                <IconAlert width={15} height={15} strokeWidth={ICON_SW} />
              )}
              <span>{depMessage.text}</span>
            </div>
          )}
        </div>

        <div className="ash-lp-lock-metrics">
          <div className="ash-lp-metric-cell">
            <span className="ash-lp-metric-label">Dönemler</span>
            <span className="ash-lp-mono ash-lp-metric-val">Aktif / 7G / 14G</span>
          </div>
          <div className="ash-lp-metric-cell">
            <span className="ash-lp-metric-label">Sıfır İş Durumu</span>
            <span className="ash-lp-mono ash-lp-metric-val">&quot;Boş&quot;</span>
          </div>
          <div className="ash-lp-metric-cell">
            <span className="ash-lp-metric-label">Limit Yoksa</span>
            <span className="ash-lp-mono ash-lp-metric-val">Limit Atanmadı</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="ash-lp-sim ash-lp-sim--cipher" role="region" aria-label="AES-256-GCM şifreli zarf önizlemesi">
      <div className="ash-lp-sim-head">
        <span className="ash-lp-sim-title">AES-256-GCM Şifreli Zarf</span>
        <span className="ash-lp-sample-tag">Örnek Önizleme</span>
      </div>

      <div className="ash-lp-cipher-toggle" role="tablist" aria-label="Mesaj görünüm modu">
        <button
          type="button"
          role="tab"
          aria-selected={!showCipherRaw}
          className={`ash-lp-cipher-tab ${!showCipherRaw ? 'is-active' : ''}`}
          onClick={() => onToggleCipher(false)}
        >
          <IconEye width={14} height={14} strokeWidth={ICON_SW} />
          <span>Yetkili Kullanıcı Görünümü</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={showCipherRaw}
          className={`ash-lp-cipher-tab ${showCipherRaw ? 'is-active' : ''}`}
          onClick={() => onToggleCipher(true)}
        >
          <IconLock width={14} height={14} strokeWidth={ICON_SW} />
          <span>Veritabanında Saklanan Ham Veri</span>
        </button>
      </div>

      <div className="ash-lp-cipher-body" key={showCipherRaw ? 'raw' : 'plain'}>
        {!showCipherRaw ? (
          <div className="ash-lp-mail-view">
            <div className="ash-lp-mail-meta">
              <div>
                <span className="ash-lp-meta-k">To:</span> <span>güvenlik.ekibi@ornek.local</span>
              </div>
              <div>
                <span className="ash-lp-meta-k">CC:</span> <span>mimari.lider@ornek.local</span>
              </div>
              <div>
                <span className="ash-lp-meta-k">Konu:</span> <strong>Story #12 dağıtım onayı</strong>
              </div>
            </div>
            <p className="ash-lp-mail-text">
              <span className="ash-lp-inline-tag">
                <IconAtSign width={12} height={12} strokeWidth={ICON_SW} />
                ekip.lideri
              </span>{' '}
              doğrulama tamamlandı;{' '}
              <span className="ash-lp-inline-tag">
                <IconHash width={12} height={12} strokeWidth={ICON_SW} />
                Story #12
              </span>{' '}
              kayıtları Audit Logs üzerinde yalnızca meta veri olarak izleniyor.
            </p>
            <div className="ash-lp-mail-foot">
              <IconLock width={13} height={13} strokeWidth={ICON_SW} />
              <span>AES-256-GCM ile doğrulandı · AAD = org:101</span>
            </div>
          </div>
        ) : (
          <div className="ash-lp-raw-view ash-lp-mono">
            <div className="ash-lp-raw-row">
              <span className="ash-lp-raw-key">Ciphertext</span>
              <span className="ash-lp-raw-val">9fA2kP8xLmQ4vR7sT1wY6zB3cD5eH0jN...==</span>
            </div>
            <div className="ash-lp-raw-row">
              <span className="ash-lp-raw-key">Nonce (12B)</span>
              <span className="ash-lp-raw-val">k7M2p9Q1xR4tV8wA</span>
            </div>
            <div className="ash-lp-raw-row">
              <span className="ash-lp-raw-key">AuthTag (16B)</span>
              <span className="ash-lp-raw-val">c3N8yH2jL6pW0rT5vB1zXQ==</span>
            </div>
            <div className="ash-lp-raw-row">
              <span className="ash-lp-raw-key">KeyVersion</span>
              <span className="ash-lp-raw-val">1</span>
            </div>
            <div className="ash-lp-raw-row">
              <span className="ash-lp-raw-key">AAD</span>
              <span className="ash-lp-raw-val">org:101</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default function LandingPage() {
  const [scrollProgress, setScrollProgress] = useState(0);
  const [headerScrolled, setHeaderScrolled] = useState(false);
  const [activeNav, setActiveNav] = useState('ozellikler');
  const [heroTab, setHeroTab] = useState('board');
  const [activeChapter, setActiveChapter] = useState(0);
  const [activeArchNode, setActiveArchNode] = useState(0);

  // Interactive scrollytelling simulation states
  const [kanbanStepIdx, setKanbanStepIdx] = useState(0);
  const [depCompleted, setDepCompleted] = useState(false);
  const [depShaking, setDepShaking] = useState(false);
  const [depMessage, setDepMessage] = useState(null);
  const [showCipherRaw, setShowCipherRaw] = useState(false);

  const pageRef = useRef(null);
  const showcaseRef = useRef(null);
  const chapterRefs = useRef([]);
  const shakeTimerRef = useRef(null);

  // Scroll progress bar & sticky glass navbar transition
  useEffect(() => {
    let rafId = null;
    const handleScroll = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => {
        const scrollTop = window.scrollY || document.documentElement.scrollTop || 0;
        const docHeight = document.documentElement.scrollHeight - window.innerHeight;
        const ratio = docHeight > 0 ? Math.min(1, Math.max(0, scrollTop / docHeight)) : 0;
        setScrollProgress(ratio);
        setHeaderScrolled(scrollTop > 24);
        rafId = null;
      });
    };
    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', handleScroll);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  // Scroll-Spy for navbar anchor links
  useEffect(() => {
    const ids = NAV_LINKS.map((l) => l.id);
    const elements = ids.map((id) => document.getElementById(id)).filter(Boolean);
    if (!elements.length || typeof IntersectionObserver === 'undefined') return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        if (visible[0]?.target?.id) {
          setActiveNav(visible[0].target.id);
        }
      },
      { rootMargin: '-28% 0px -52% 0px', threshold: [0.1, 0.35, 0.6] }
    );

    elements.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  // Scrollytelling active chapter observer
  useEffect(() => {
    const els = chapterRefs.current.filter(Boolean);
    if (!els.length || typeof IntersectionObserver === 'undefined') return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        const hit = entries
          .filter((e) => e.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio);
        if (hit[0]) {
          const idx = Number(hit[0].target.getAttribute('data-chapter-index'));
          if (!Number.isNaN(idx)) setActiveChapter(idx);
        }
      },
      { rootMargin: '-32% 0px -38% 0px', threshold: [0.15, 0.45, 0.75] }
    );

    els.forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  // Safe Reveal observer with fallback timer so content never locks at opacity: 0
  useEffect(() => {
    const root = pageRef.current;
    if (!root) return undefined;
    const targets = Array.from(root.querySelectorAll('.ash-lp-reveal'));
    if (!targets.length) return undefined;

    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (reduced || typeof IntersectionObserver === 'undefined') {
      targets.forEach((el) => el.classList.add('is-visible'));
      return undefined;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12 }
    );

    targets.forEach((el) => observer.observe(el));

    const fallbackTimer = window.setTimeout(() => {
      targets.forEach((el) => el.classList.add('is-visible'));
    }, 900);

    return () => {
      observer.disconnect();
      window.clearTimeout(fallbackTimer);
    };
  }, []);

  useEffect(() => () => {
    if (shakeTimerRef.current) window.clearTimeout(shakeTimerRef.current);
  }, []);

  // Subtle max 3deg desktop 3D tilt + spotlight on hero showcase
  const handleShowcaseMove = useCallback((e) => {
    const el = showcaseRef.current;
    if (!el) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (window.matchMedia && !window.matchMedia('(hover: hover)').matches) return;

    const rect = el.getBoundingClientRect();
    const px = (e.clientX - rect.left) / rect.width;
    const py = (e.clientY - rect.top) / rect.height;
    const rotY = (px - 0.5) * 6;
    const rotX = (0.5 - py) * 6;

    el.style.setProperty('--ash-tilt-x', `${rotX.toFixed(2)}deg`);
    el.style.setProperty('--ash-tilt-y', `${rotY.toFixed(2)}deg`);
    el.style.setProperty('--mouse-x', `${(px * 100).toFixed(1)}%`);
    el.style.setProperty('--mouse-y', `${(py * 100).toFixed(1)}%`);
  }, []);

  const handleShowcaseLeave = useCallback(() => {
    const el = showcaseRef.current;
    if (!el) return;
    el.style.setProperty('--ash-tilt-x', '0deg');
    el.style.setProperty('--ash-tilt-y', '0deg');
  }, []);

  // Cursor spotlight for Bento cards (desktop hover only)
  const handleSpotlightMove = useCallback((e) => {
    if (window.matchMedia && !window.matchMedia('(hover: hover)').matches) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / rect.width) * 100;
    const y = ((e.clientY - rect.top) / rect.height) * 100;
    e.currentTarget.style.setProperty('--mouse-x', `${x.toFixed(1)}%`);
    e.currentTarget.style.setProperty('--mouse-y', `${y.toFixed(1)}%`);
  }, []);

  const handleAdvanceKanban = useCallback(() => {
    setKanbanStepIdx((prev) => (prev + 1) % KANBAN_STEPS.length);
  }, []);

  const handleToggleDep = useCallback(() => {
    setDepCompleted((prev) => {
      const next = !prev;
      setDepMessage(
        next
          ? { type: 'success', text: 'Dış bağımlılık tamamlandı. Artık Story #12 kapatılabilir.' }
          : null
      );
      return next;
    });
  }, []);

  const handleTryCloseLocked = useCallback(() => {
    if (depCompleted) {
      setDepMessage({
        type: 'success',
        text: 'Story #12 başarıyla Closed durumuna alındı (simülasyon).',
      });
      return;
    }
    setDepShaking(false);
    setDepMessage({
      type: 'amber',
      text: 'Bağımlılık çözülmeden kapatılamaz — önce bağlı dış görevi tamamlayın.',
    });
    window.requestAnimationFrame(() => {
      setDepShaking(true);
      if (shakeTimerRef.current) window.clearTimeout(shakeTimerRef.current);
      shakeTimerRef.current = window.setTimeout(() => setDepShaking(false), 420);
    });
  }, [depCompleted]);

  const scrollToTop = useCallback(() => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const selectedArch = ARCHITECTURE_NODES[activeArchNode];

  return (
    <div className="ash-lp-page" ref={pageRef}>
      {/* Top 2px Scroll Progress Bar */}
      <div className="ash-lp-progress-track" aria-hidden="true">
        <div
          className="ash-lp-progress-bar"
          style={{ transform: `scaleX(${scrollProgress.toFixed(4)})` }}
        />
      </div>

      {/* Smart Glass Navbar */}
      <header className={`ash-lp-header ${headerScrolled ? 'is-scrolled' : ''}`}>
        <div className="ash-lp-container ash-lp-header-inner">
          <Link to="/" className="ash-lp-brand" aria-label="ASHURE ana sayfa">
            <span className="ash-lp-brand-mark">
              <BrandMark size={20} />
            </span>
            <span className="ash-lp-brand-name">ASHURE</span>
          </Link>

          <nav className="ash-lp-nav" aria-label="Sayfa bölümleri">
            {NAV_LINKS.map((item) => (
              <a
                key={item.id}
                href={`#${item.id}`}
                className={`ash-lp-nav-link ${activeNav === item.id ? 'is-active' : ''}`}
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="ash-lp-header-actions">
            <Link to="/login" className="ash-lp-btn ash-lp-btn--ghost">
              Giriş Yap
            </Link>
            <Link to="/register" className="ash-lp-btn ash-lp-btn--primary">
              Şirketini Oluştur
            </Link>
          </div>
        </div>
      </header>

      <main>
        {/* B. HERO SECTION */}
        <section className="ash-lp-hero" id="top">
          <div className="ash-lp-aurora" aria-hidden="true" />
          <div className="ash-lp-blueprint-grid" aria-hidden="true" />

          <div className="ash-lp-container ash-lp-hero-inner">
            <div className="ash-lp-hero-copy">
              <div className="ash-lp-hero-badge">
                <span className="ash-lp-pulse-dot" aria-hidden="true" />
                <span>Multi-Tenant Enterprise Platform</span>
              </div>

              <h1 className="ash-lp-hero-title">
                Kurumsal iş takibi, şeffaflık ve şifreli iletişim tek merkezde.
              </h1>

              <p className="ash-lp-hero-subtitle">
                Azure DevOps&apos;un hiyerarşik disiplinini Trello&apos;nun görsel hızıyla birleştirin; her şirket kendi{' '}
                <code className="ash-lp-inline-code">OrganizationId</code> izolasyonunda güvenle çalışsın.
              </p>

              <div className="ash-lp-hero-ctas">
                <Link to="/register" className="ash-lp-btn ash-lp-btn--primary ash-lp-btn--lg">
                  <span>Şirketini Oluştur</span>
                  <IconArrowRight width={16} height={16} strokeWidth={ICON_SW} />
                </Link>
                <Link to="/login" className="ash-lp-btn ash-lp-btn--glass ash-lp-btn--lg">
                  <span>Giriş Yap</span>
                </Link>
                <a href="#mimari" className="ash-lp-hero-anchor">
                  <span>Mimariyi İncele</span>
                  <IconArrowDown width={14} height={14} />
                </a>
              </div>
            </div>

            {/* Interactive 3D-Tilt Hero Showcase */}
            <div className="ash-lp-showcase-stage">
              <div
                ref={showcaseRef}
                className="ash-lp-showcase"
                onMouseMove={handleShowcaseMove}
                onMouseLeave={handleShowcaseLeave}
              >
                <div className="ash-lp-showcase-spotlight" aria-hidden="true" />

                <div className="ash-lp-showcase-chrome">
                  <div className="ash-lp-chrome-dots" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </div>
                  <div className="ash-lp-chrome-address ash-lp-mono">ashure.app / workspace</div>
                  <span className="ash-lp-sample-tag ash-lp-sample-tag--dark">Örnek Önizleme</span>
                </div>

                <div className="ash-lp-showcase-tabs" role="tablist" aria-label="ASHURE önizleme sekmeleri">
                  {HERO_TABS.map((tab) => {
                    const TabIcon = tab.icon;
                    const active = heroTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        className={`ash-lp-showcase-tab ${active ? 'is-active' : ''}`}
                        onClick={() => setHeroTab(tab.id)}
                      >
                        <TabIcon width={14} height={14} strokeWidth={ICON_SW} />
                        <span>{tab.label}</span>
                      </button>
                    );
                  })}
                </div>

                <div className="ash-lp-showcase-body" key={heroTab} role="tabpanel">
                  {heroTab === 'board' && (
                    <div className="ash-lp-preview-board">
                      <div className="ash-lp-preview-head">
                        <span>Aktif Sprint — Work Item Kırılımı</span>
                        <span className="ash-lp-mono">ParentId · Self-Ref</span>
                      </div>
                      <div className="ash-lp-board-list">
                        {BOARD_SAMPLE_ITEMS.map((item) => {
                          const RowIcon = item.Icon;
                          return (
                            <div
                              key={item.code}
                              className={`ash-lp-board-row ash-lp-board-row--${item.type.toLowerCase()} ${item.highlight ? 'is-highlight' : ''}`}
                            >
                              <div className="ash-lp-board-row-main">
                                <RowIcon width={14} height={14} strokeWidth={ICON_SW} />
                                <span className="ash-lp-mono ash-lp-board-code">{item.code}</span>
                                <span className="ash-lp-board-title">{item.title}</span>
                              </div>
                              <div className="ash-lp-board-row-meta">
                                {item.points && <span className="ash-lp-mono ash-lp-board-sp">{item.points}</span>}
                                <span className={`ash-lp-status ash-lp-status--${item.status.toLowerCase()}`}>
                                  {item.statusLabel}
                                </span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {heroTab === 'transparency' && (
                    <div className="ash-lp-preview-transparency">
                      <div className="ash-lp-preview-head">
                        <span>Sarrafoğlu Aş — Ekip Çalışma Özeti</span>
                        <span className="ash-lp-mono">Read-Only</span>
                      </div>
                      <div className="ash-lp-bar-list">
                        {TRANSPARENCY_SAMPLE_TEAMS.map((team) => {
                          const ratio = team.assigned > 0 ? Math.round((team.completed / team.assigned) * 100) : 0;
                          return (
                            <div key={team.name} className="ash-lp-bar-item">
                              <div className="ash-lp-bar-top">
                                <span className="ash-lp-bar-name">{team.name}</span>
                                <span className="ash-lp-mono ash-lp-bar-stats">
                                  {team.assigned > 0 ? `${team.completed} / ${team.assigned} SP · %${ratio}` : team.emptyLabel}
                                </span>
                              </div>
                              <div className="ash-lp-bar-track">
                                <div
                                  className="ash-lp-bar-fill"
                                  style={{
                                    width: `${team.assigned > 0 ? Math.max(6, ratio) : 0}%`,
                                    backgroundColor: team.color,
                                  }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {heroTab === 'messaging' && (
                    <div className="ash-lp-preview-msg">
                      <div className="ash-lp-preview-head">
                        <span className="ash-lp-msg-subject">
                          <IconMessage width={14} height={14} strokeWidth={ICON_SW} />
                          <span>Konu: Story #12 Log Doğrulaması</span>
                        </span>
                        <span className="ash-lp-cipher-lock-label">
                          <IconLock width={12} height={12} strokeWidth={ICON_SW} />
                          <span>AES-256-GCM</span>
                        </span>
                      </div>
                      <div className="ash-lp-msg-bubble">
                        <div className="ash-lp-msg-sender">
                          <span>Platform Lideri</span>
                          <span className="ash-lp-mono">AAD = org:101</span>
                        </div>
                        <p>
                          <span className="ash-lp-dark-tag">@guvenlik.lideri</span> incelemesi tamamlandı.{' '}
                          <span className="ash-lp-dark-tag">#Story #12</span> üzerindeki ProblemDetails yanıtları doğrulandı.
                        </p>
                      </div>
                      <div className="ash-lp-msg-meta-row ash-lp-mono">
                        <span>Nonce: 12B</span>
                        <span aria-hidden="true">·</span>
                        <span>AuthTag: 16B</span>
                        <span aria-hidden="true">·</span>
                        <span>Audit Logs: Meta Veri</span>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* C. SCROLLYTELLING FEATURES SECTION */}
        <section className="ash-lp-section ash-lp-section--light" id="ozellikler">
          <div className="ash-lp-container">
            <div className="ash-lp-section-head ash-lp-reveal">
              <p className="ash-lp-kicker">Ürün Mimarisi</p>
              <h2 className="ash-lp-section-title">Kaydırarak dört temel yeteneği keşfedin</h2>
              <p className="ash-lp-section-desc">
                Her katman, çoklu şirket izolasyonundan şifreli mesajlaşmaya kadar tek bir veri modeli üzerinde birlikte çalışır.
              </p>
            </div>

            <div className="ash-lp-scrolly-layout">
              <div className="ash-lp-chapters">
                {FEATURE_CHAPTERS.map((chapter, idx) => {
                  const ChapterIcon = chapter.icon;
                  const isActive = activeChapter === idx;
                  return (
                    <article
                      key={chapter.id}
                      ref={(el) => {
                        chapterRefs.current[idx] = el;
                      }}
                      data-chapter-index={idx}
                      className={`ash-lp-chapter ${isActive ? 'is-active' : ''}`}
                      onClick={() => setActiveChapter(idx)}
                    >
                      <div className="ash-lp-chapter-head">
                        <span className="ash-lp-chapter-num ash-lp-mono">{chapter.index}</span>
                        <span className="ash-lp-chapter-icon" aria-hidden="true">
                          <ChapterIcon width={18} height={18} strokeWidth={ICON_SW} />
                        </span>
                        <h3>{chapter.title}</h3>
                      </div>
                      <p className="ash-lp-chapter-text">{chapter.summary}</p>
                      <div className="ash-lp-chapter-meta ash-lp-mono">{chapter.meta}</div>

                      {/* Inline visual shown only on mobile/tablet stacked view */}
                      <div className="ash-lp-chapter-inline-visual">
                        <FeatureVisualPanel
                          chapterIndex={idx}
                          kanbanStepIdx={kanbanStepIdx}
                          onAdvanceKanban={handleAdvanceKanban}
                          depCompleted={depCompleted}
                          onToggleDep={handleToggleDep}
                          depShaking={depShaking}
                          depMessage={depMessage}
                          onTryCloseLocked={handleTryCloseLocked}
                          showCipherRaw={showCipherRaw}
                          onToggleCipher={setShowCipherRaw}
                        />
                      </div>
                    </article>
                  );
                })}
              </div>

              {/* Sticky Simulation Stage (Desktop) */}
              <div className="ash-lp-sticky-stage">
                <div className="ash-lp-sticky-inner">
                  <div className="ash-lp-sticky-panel" key={activeChapter}>
                    <FeatureVisualPanel
                      chapterIndex={activeChapter}
                      kanbanStepIdx={kanbanStepIdx}
                      onAdvanceKanban={handleAdvanceKanban}
                      depCompleted={depCompleted}
                      onToggleDep={handleToggleDep}
                      depShaking={depShaking}
                      depMessage={depMessage}
                      onTryCloseLocked={handleTryCloseLocked}
                      showCipherRaw={showCipherRaw}
                      onToggleCipher={setShowCipherRaw}
                    />
                  </div>
                  <div className="ash-lp-chapter-dots" role="tablist" aria-label="Özellik bölümleri">
                    {FEATURE_CHAPTERS.map((c, idx) => (
                      <button
                        key={c.id}
                        type="button"
                        role="tab"
                        aria-selected={activeChapter === idx}
                        aria-label={`${c.index} — ${c.title}`}
                        className={`ash-lp-chapter-dot-btn ${activeChapter === idx ? 'is-active' : ''}`}
                        onClick={() => setActiveChapter(idx)}
                      />
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* D. SYSTEM ARCHITECTURE & DATA FLOW */}
        <section className="ash-lp-section ash-lp-section--dark" id="mimari">
          <div className="ash-lp-blueprint-grid ash-lp-blueprint-grid--subtle" aria-hidden="true" />
          <div className="ash-lp-container ash-lp-relative">
            <div className="ash-lp-section-head ash-lp-section-head--dark ash-lp-reveal">
              <p className="ash-lp-kicker ash-lp-kicker--dark">Veri Akışı</p>
              <h2 className="ash-lp-section-title ash-lp-section-title--dark">
                İstemciden veritabanına dört güvenlik halkası
              </h2>
              <p className="ash-lp-section-desc ash-lp-section-desc--dark">
                Düğümlere tıklayarak veya üzerine gelerek her katmanın görevini inceleyin.
              </p>
            </div>

            <div className="ash-lp-arch-wrap ash-lp-reveal">
              {/* Animated SVG Signal Flow Path (Desktop) */}
              <svg className="ash-lp-arch-svg" viewBox="0 0 1000 32" preserveAspectRatio="none" aria-hidden="true">
                <line x1="60" y1="16" x2="940" y2="16" stroke="rgba(148, 163, 184, 0.25)" strokeWidth="2" />
                <line
                  x1="60"
                  y1="16"
                  x2="940"
                  y2="16"
                  stroke="#38BDF8"
                  strokeWidth="2.5"
                  strokeDasharray="16 140"
                  className="ash-lp-signal-line"
                />
              </svg>

              <div className="ash-lp-arch-grid">
                {ARCHITECTURE_NODES.map((node, idx) => {
                  const NodeIcon = node.icon;
                  const active = activeArchNode === idx;
                  return (
                    <button
                      key={node.id}
                      type="button"
                      className={`ash-lp-arch-node ${active ? 'is-active' : ''}`}
                      onClick={() => setActiveArchNode(idx)}
                      onMouseEnter={() => setActiveArchNode(idx)}
                      aria-pressed={active}
                    >
                      <div className="ash-lp-arch-node-top">
                        <span className="ash-lp-arch-icon" aria-hidden="true">
                          <NodeIcon width={18} height={18} strokeWidth={ICON_SW} />
                        </span>
                        <span className="ash-lp-mono ash-lp-arch-step">{node.step}</span>
                      </div>
                      <span className="ash-lp-arch-title">{node.title}</span>
                      <span className="ash-lp-mono ash-lp-arch-sub">{node.subtitle}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="ash-lp-arch-detail" key={selectedArch.id} aria-live="polite">
              <span className="ash-lp-arch-detail-name">{selectedArch.title}:</span>
              <span>{selectedArch.description}</span>
            </div>

            <p className="ash-lp-arch-footnote">
              Veritabanına istemciden asla doğrudan erişilmez; her sorgu JWT içinden alınan{' '}
              <code className="ash-lp-inline-code">OrganizationId</code> filtresiyle servis katmanından geçer.
            </p>
          </div>
        </section>

        {/* E. SECURITY & DESIGN DISCIPLINE BENTO GRID */}
        <section className="ash-lp-section ash-lp-section--light" id="guvenlik">
          <div className="ash-lp-container">
            <div className="ash-lp-section-head ash-lp-reveal">
              <p className="ash-lp-kicker">Mühendislik Disiplini</p>
              <h2 className="ash-lp-section-title">Güvenlik ve sade tasarım varsayılan olarak gelir</h2>
              <p className="ash-lp-section-desc">
                Üretim güvenliği başlıklarından içeriksiz denetim kayıtlarına kadar tüm yapı sıfırdan disiplinli biçimde tasarlandı.
              </p>
            </div>

            <div className="ash-lp-bento-grid">
              <article
                className="ash-lp-bento-card ash-lp-bento-card--wide ash-lp-reveal"
                onMouseMove={handleSpotlightMove}
              >
                <div className="ash-lp-bento-spotlight" aria-hidden="true" />
                <div className="ash-lp-bento-icon" aria-hidden="true">
                  <IconShield width={20} height={20} strokeWidth={ICON_SW} />
                </div>
                <h3>Faz 5 Güvenlik Sertleştirme</h3>
                <p>
                  Uygulama genelinde sıkı HTTP güvenlik başlıkları, CSP politikası, önbellek engelleme (Cache-Control: no-store),
                  istek hız sınırlaması (Rate Limiting), XSS / ReDoS koruması ve stack trace gizleyen RFC 7807 ProblemDetails yanıtları uygulanır.
                </p>
                <div className="ash-lp-bento-specs ash-lp-mono">
                  <span>HTTP Security Headers</span>
                  <span aria-hidden="true">·</span>
                  <span>CSP</span>
                  <span aria-hidden="true">·</span>
                  <span>Rate Limiting</span>
                  <span aria-hidden="true">·</span>
                  <span>ProblemDetails</span>
                </div>
              </article>

              <article
                className="ash-lp-bento-card ash-lp-reveal"
                onMouseMove={handleSpotlightMove}
              >
                <div className="ash-lp-bento-spotlight" aria-hidden="true" />
                <div className="ash-lp-bento-icon" aria-hidden="true">
                  <IconHistory width={20} height={20} strokeWidth={ICON_SW} />
                </div>
                <h3>İçeriksiz Audit Logs</h3>
                <p>
                  Düz metin mesaj, parola, token veya anahtar asla loglanmaz; yalnızca işlem meta verisi saklanır.
                </p>
                <div className="ash-lp-bento-specs ash-lp-mono">
                  <span>Actor</span>
                  <span aria-hidden="true">·</span>
                  <span>Action</span>
                  <span aria-hidden="true">·</span>
                  <span>EntityType</span>
                  <span aria-hidden="true">·</span>
                  <span>CreatedAt</span>
                </div>
              </article>

              <article
                className="ash-lp-bento-card ash-lp-reveal"
                onMouseMove={handleSpotlightMove}
              >
                <div className="ash-lp-bento-spotlight" aria-hidden="true" />
                <div className="ash-lp-bento-icon" aria-hidden="true">
                  <IconDatabase width={20} height={20} />
                </div>
                <h3>12 Tablolu İzole Şema (ER Uyumu)</h3>
                <p>
                  Tüm tablolarda OrganizationId tenant anahtarı, MessageParticipants erişim kontrolü ve parametreli sorgular bulunur.
                </p>
                <div className="ash-lp-bento-specs ash-lp-mono">
                  <span>OrganizationId</span>
                  <span aria-hidden="true">·</span>
                  <span>MessageParticipants</span>
                </div>
              </article>

              <article
                className="ash-lp-bento-card ash-lp-bento-card--wide ash-lp-reveal"
                onMouseMove={handleSpotlightMove}
              >
                <div className="ash-lp-bento-spotlight" aria-hidden="true" />
                <div className="ash-lp-bento-icon" aria-hidden="true">
                  <IconAccessibility width={20} height={20} />
                </div>
                <h3>Sıfır Emoji &amp; Erişilebilir Arayüz</h3>
                <p>
                  Tutarlı Lucide vektör SVG ikon standardı, 12–16px oval köşeler, klavye kullanıcıları için belirgin :focus-visible
                  odak halkası, prefers-reduced-motion uyumu ve 768px–1280px+ responsive düzen korunur.
                </p>
                <div className="ash-lp-bento-specs ash-lp-mono">
                  <span>Lucide SVG</span>
                  <span aria-hidden="true">·</span>
                  <span>:focus-visible</span>
                  <span aria-hidden="true">·</span>
                  <span>prefers-reduced-motion</span>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* F. FINAL CTA */}
        <section className="ash-lp-cta-section" id="demo">
          <div className="ash-lp-container">
            <div className="ash-lp-cta-card ash-lp-reveal">
              <div className="ash-lp-cta-halo" aria-hidden="true" />
              <div className="ash-lp-cta-content">
                <h2 className="ash-lp-cta-title">
                  Ekibiniz için izole, şeffaf ve şifreli çalışma alanını bugün oluşturun.
                </h2>
                <p className="ash-lp-cta-desc">
                  Bir şirket hesabı açarak ilk Patron rolünü tanımlayın ve Sprint Board, Şeffaflık ile şifreli mesajlaşma deneyimini hemen test edin.
                </p>
                <div className="ash-lp-cta-actions">
                  <Link to="/register" className="ash-lp-btn ash-lp-btn--primary ash-lp-btn--lg">
                    <span>Şirketini Oluştur</span>
                    <IconArrowUpRight width={16} height={16} strokeWidth={ICON_SW} />
                  </Link>
                  <Link to="/login" className="ash-lp-btn ash-lp-btn--glass ash-lp-btn--lg">
                    <span>Giriş Yap</span>
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* MINIMAL CORPORATE FOOTER */}
      <footer className="ash-lp-footer">
        <div className="ash-lp-container ash-lp-footer-inner">
          <div className="ash-lp-footer-brand">
            <Link to="/" className="ash-lp-brand ash-lp-brand--footer">
              <span className="ash-lp-brand-mark ash-lp-brand-mark--sm">
                <BrandMark size={16} />
              </span>
              <span className="ash-lp-brand-name">ASHURE</span>
            </Link>
            <div className="ash-lp-footer-credit">
              <span>TASFAB</span>
              <span aria-hidden="true">·</span>
              <span>İstanbul Kültür Üniversitesi — Bilgisayar Mühendisliği</span>
              <span aria-hidden="true">·</span>
              <span>Bekir Sarrafoğlu</span>
            </div>
          </div>

          <div className="ash-lp-footer-links">
            {NAV_LINKS.map((item) => (
              <a key={item.id} href={`#${item.id}`} className="ash-lp-footer-link">
                {item.label}
              </a>
            ))}
            <button type="button" className="ash-lp-top-btn" onClick={scrollToTop} aria-label="Sayfanın üstüne dön">
              <IconArrowUp width={14} height={14} />
              <span>Yukarı Dön</span>
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
