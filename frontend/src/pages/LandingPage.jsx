import React, { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  IconChevronDown,
  IconChevronUp,
  IconMenu,
  IconClose,
  IconSliders,
} from '../components/Icons';
import { MODULE_META, THEME_PALETTES } from '../components/three/ashureSceneBuilder';
import './LandingPage.css';

const AshureHeroScene = lazy(() => import('../components/three/AshureHeroScene'));

const ICON_SW = 1.75;

const NAV_LINKS = [
  { id: 'sahne', label: '3D Sahne' },
  { id: 'ozellikler', label: 'Özellikler' },
  { id: 'mimari', label: 'Mimari' },
  { id: 'guvenlik', label: 'Güvenlik' },
];

const CAMERA_TABS = [
  { id: 'overview', label: 'Genel' },
  { id: 'core', label: 'Çekirdek' },
  { id: 'tenant', label: 'Tenant' },
  { id: 'sprint', label: 'Sprint' },
  { id: 'lock', label: 'Kilit' },
  { id: 'crypto', label: 'Kripto' },
  { id: 'top', label: 'Üstten' },
];

const THEME_OPTIONS = Object.values(THEME_PALETTES);

const INITIAL_BOARD_ITEMS = [
  {
    id: 'epic-1',
    code: 'Epic #1',
    title: 'Gözlemlenebilirlik Altyapısı',
    status: 'InProgress',
    points: null,
    Icon: IconEpic,
  },
  {
    id: 'feat-4',
    code: 'Feature #4',
    title: 'API Log ve Denetim Hattı',
    status: 'New',
    points: null,
    Icon: IconFeature,
  },
  {
    id: 'story-12',
    code: 'Story #12',
    title: 'Şirket İçi Şeffaflık API',
    status: 'New',
    points: 3,
    Icon: IconUserStory,
  },
  {
    id: 'story-14',
    code: 'Story #14',
    title: 'AES-256-GCM Zarf Doğrulama',
    status: 'InProgress',
    points: 5,
    Icon: IconUserStory,
  },
  {
    id: 'task-27',
    code: 'Task #27',
    title: 'JWT Claim İzolasyon Testi',
    status: 'Closed',
    points: 2,
    Icon: IconTask,
  },
];

const BOARD_COLUMNS = [
  { id: 'New', label: 'New' },
  { id: 'InProgress', label: 'Testing' },
  { id: 'Closed', label: 'Closed' },
];

const NEXT_STATUS = {
  New: 'InProgress',
  InProgress: 'Closed',
  Closed: 'New',
};

const ARCHITECTURE_NODES = [
  {
    id: 'client',
    step: '01',
    title: 'React + Vite Arayüz',
    subtitle: 'SPA · 3D Sahne · Optimistic UI',
    Icon: IconColumns,
    description:
      'Kullanıcı deneyimi modüler React bileşenleriyle çalışır. Kanban durum geçişleri optimistic UI ve hata anında rollback ile yürütülür; kurumsal hiyerarşi ve WebGL sahne ayrı chunk olarak yüklenir.',
    specs: ['React Router SPA koruması', 'WebGL lazy chunk & SVG fallback', 'Zero-dependency SVG grafikler'],
  },
  {
    id: 'gateway',
    step: '02',
    title: 'Güvenlik Kapısı',
    subtitle: 'JWT · CORS · HTTP Headers',
    Icon: IconShield,
    description:
      'Her API isteği önce kimlik doğrulama ve şirket bağlamı kontrolünden geçer. OrganizationId istemciden değil imzalı JWT claim içinden okunur; çapraz kiracı denemeleri 404 bariyeriyle kesilir.',
    specs: ['İmzalı JWT claim doğrulama', 'Strict CORS ve güvenli başlıklar', 'Rate-limit ve payload sınırı'],
  },
  {
    id: 'services',
    step: '03',
    title: 'API & İş Kuralları',
    subtitle: 'REST · RBAC · Crypto Engine',
    Icon: IconLayers,
    description:
      'Hiyerarşik rol yetkileri (Patron = 100), bağımlılık kilidi (Dependency Lock), etiket bazlı bonus puan hesaplaması ve AES-256-GCM mesaj şifreleme servis katmanında atomik olarak uygulanır.',
    specs: ['Atomic Dependency Lock kontrolü', 'AES-256-GCM + AAD zarflama', 'Immutable Audit Log kaydı'],
  },
  {
    id: 'storage',
    step: '04',
    title: 'Veri Katmanı',
    subtitle: 'SQLite · PostgreSQL Ready',
    Icon: IconBuilding,
    description:
      'Tüm kayıtlar ilişkisel bütünlük ve şirket bazlı indekslerle saklanır. Mesaj gövdeleri diskte düz metin yerine yalnızca Nonce, AuthTag ve Ciphertext bileşenleriyle şifreli tutulur.',
    specs: ['OrganizationId kapsamlı sorgular', 'Şifreli Messages.Body depolama', 'İlişkisel göç uyumluluğu'],
  },
];

const MODULE_SECTION_MAP = {
  tenant: 'mod-tenant',
  sprint: 'mod-sprint',
  lock: 'mod-lock',
  crypto: 'mod-crypto',
};

const CORE_META = {
  id: 'core',
  index: '00',
  title: 'ASHURE Çekirdeği',
  subtitle: 'Multi-Tenant · Work Graph · Zero-Trust Crypto',
};

function BrandMark() {
  return (
    <svg width="24" height="24" viewBox="0 0 28 28" fill="none" aria-hidden="true">
      <rect x="2" y="2" width="10.5" height="10.5" rx="2.8" fill="currentColor" opacity="0.92" />
      <rect x="15.5" y="2" width="10.5" height="10.5" rx="2.8" fill="#0078D4" />
      <rect x="2" y="15.5" width="10.5" height="10.5" rx="2.8" fill="#0EA5E9" opacity="0.9" />
      <rect x="15.5" y="15.5" width="10.5" height="10.5" rx="2.8" fill="#38BDF8" opacity="0.55" />
    </svg>
  );
}

function StageLoadingFallback({ theme }) {
  return (
    <div className={`lp-stage-fallback lp-stage-fallback--${theme}`} aria-hidden="true">
      <div className="lp-stage-fallback-grid" />
      <div className="lp-stage-fallback-core">
        <BrandMark />
      </div>
    </div>
  );
}

export default function LandingPage() {
  // Interactive 3D Hero state
  const [activePreset, setActivePreset] = useState('overview');
  const [hoveredModule, setHoveredModule] = useState(null);
  const [explodeAmount, setExplodeAmount] = useState(0);
  const [theme, setTheme] = useState('azure');
  const [autoRotate, setAutoRotate] = useState(true);
  const [controlsOpen, setControlsOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth > 768 : true
  );
  const [hasInteracted, setHasInteracted] = useState(false);

  // Header & Navigation state
  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Interactive micro-simulation states (Sections 01–04)
  const [selectedTenant, setSelectedTenant] = useState('org-a');
  const [boardItems, setBoardItems] = useState(INITIAL_BOARD_ITEMS);
  const [depResolved, setDepResolved] = useState(false);
  const [lockAttemptMsg, setLockAttemptMsg] = useState('');
  const [lockShake, setLockShake] = useState(false);
  const [storyClosed, setStoryClosed] = useState(false);
  const [showCipherRaw, setShowCipherRaw] = useState(false);
  const [activeArchNode, setActiveArchNode] = useState('gateway');

  const shakeTimerRef = useRef(null);

  useEffect(() => {
    const onScroll = () => {
      setScrolled(window.scrollY > 36);
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    onScroll();
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  // Keyboard shortcut: 'H' toggles 3D control dock (Zen mode)
  useEffect(() => {
    const onKeyDown = (e) => {
      const tag = e.target?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'h' || e.key === 'H') {
        setControlsOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    return () => {
      if (shakeTimerRef.current) window.clearTimeout(shakeTimerRef.current);
    };
  }, []);

  const activeModuleInfo = useMemo(() => {
    const lookupId = hoveredModule || activePreset;
    if (lookupId === 'core') return CORE_META;
    return MODULE_META.find((m) => m.id === lookupId) || null;
  }, [hoveredModule, activePreset]);

  const scrollToId = useCallback((id) => {
    setMobileMenuOpen(false);
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const handleInspectIn3D = useCallback(
    (presetId) => {
      setActivePreset(presetId);
      setHasInteracted(true);
      setControlsOpen(true);
      scrollToId('sahne');
    },
    [scrollToId]
  );

  const handleSelectModule3D = useCallback((moduleId) => {
    setHasInteracted(true);
    setActivePreset(moduleId);
  }, []);

  const handleCycleBoardItem = useCallback((itemId) => {
    setBoardItems((prev) =>
      prev.map((item) =>
        item.id === itemId ? { ...item, status: NEXT_STATUS[item.status] } : item
      )
    );
  }, []);

  const handleAttemptCloseStory = useCallback(() => {
    if (!depResolved) {
      setStoryClosed(false);
      setLockAttemptMsg('Kilit Aktif: Önce bağlı Story #11 tamamlanmalıdır.');
      setLockShake(false);
      if (shakeTimerRef.current) window.clearTimeout(shakeTimerRef.current);
      window.requestAnimationFrame(() => {
        setLockShake(true);
        shakeTimerRef.current = window.setTimeout(() => setLockShake(false), 480);
      });
      return;
    }
    setStoryClosed((prev) => !prev);
    setLockAttemptMsg('');
  }, [depResolved]);

  const handleToggleDependency = useCallback((resolved) => {
    setDepResolved(resolved);
    setLockAttemptMsg('');
    if (!resolved) {
      setStoryClosed(false);
    }
  }, []);

  const activeArch = useMemo(
    () => ARCHITECTURE_NODES.find((n) => n.id === activeArchNode) || ARCHITECTURE_NODES[1],
    [activeArchNode]
  );

  const isLightTheme = theme === 'light';
  const tenantMatches = selectedTenant === 'org-a';
  const explodePercent = Math.round(explodeAmount * 100);

  return (
    <div className={`lp-root lp-theme--${theme}`}>
      {/* Fixed Minimal 3-Zone Top Navigation Bar */}
      <header className={`lp-nav ${scrolled ? 'is-scrolled' : ''} ${isLightTheme ? 'is-light' : ''}`}>
        <div className="lp-nav-inner">
          <a
            href="#sahne"
            className="lp-brand"
            onClick={(e) => {
              e.preventDefault();
              scrollToId('sahne');
            }}
            aria-label="ASHURE ana sayfa"
          >
            <BrandMark />
            <span className="lp-brand-wordmark">ASHURE</span>
          </a>

          <nav className="lp-nav-links" aria-label="Ana menü">
            {NAV_LINKS.map((link) => (
              <a
                key={link.id}
                href={`#${link.id}`}
                className="lp-nav-link"
                onClick={(e) => {
                  e.preventDefault();
                  scrollToId(link.id);
                }}
              >
                {link.label}
              </a>
            ))}
          </nav>

          <div className="lp-nav-actions">
            <Link to="/register" className="lp-btn lp-btn--primary lp-btn--sm">
              Şirketini Oluştur
            </Link>
            <button
              type="button"
              className="lp-nav-mobile-toggle"
              aria-label={mobileMenuOpen ? 'Menüyü kapat' : 'Menüyü aç'}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((v) => !v)}
            >
              {mobileMenuOpen ? (
                <IconClose width={20} height={20} strokeWidth={ICON_SW} />
              ) : (
                <IconMenu width={20} height={20} strokeWidth={ICON_SW} />
              )}
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className="lp-mobile-drawer">
            <div className="lp-mobile-drawer-links">
              {NAV_LINKS.map((link) => (
                <a
                  key={link.id}
                  href={`#${link.id}`}
                  className="lp-mobile-drawer-link"
                  onClick={(e) => {
                    e.preventDefault();
                    scrollToId(link.id);
                  }}
                >
                  {link.label}
                </a>
              ))}
            </div>
            <div className="lp-mobile-drawer-actions">
              <Link
                to="/login"
                className="lp-btn lp-btn--secondary lp-btn--full"
                onClick={() => setMobileMenuOpen(false)}
              >
                Giriş Yap
              </Link>
              <Link
                to="/register"
                className="lp-btn lp-btn--primary lp-btn--full"
                onClick={() => setMobileMenuOpen(false)}
              >
                Şirketini Oluştur
              </Link>
            </div>
          </div>
        )}
      </header>

      {/* Full-Viewport Interactive 3D Hero */}
      <section
        id="sahne"
        className={`lp-hero ${isLightTheme ? 'is-light-theme' : ''}`}
        aria-label="ASHURE 3D Etkileşimli Sahne"
      >
        <div
          className="lp-hero-canvas-layer"
          onPointerDown={() => {
            if (!hasInteracted) setHasInteracted(true);
          }}
        >
          <Suspense fallback={<StageLoadingFallback theme={theme} />}>
            <AshureHeroScene
              activePreset={activePreset}
              explodeAmount={explodeAmount}
              theme={theme}
              autoRotate={autoRotate}
              onSelectModule={handleSelectModule3D}
              onHoverModule={setHoveredModule}
            />
          </Suspense>
        </div>

        {/* Directional contrast scrim for WCAG AA copy readability */}
        <div className="lp-hero-scrim" aria-hidden="true" />

        {/* Editorial Overlay (pointer-events: none wrapper) */}
        <div className="lp-hero-overlay">
          <div className="lp-hero-copy">
            <p className="lp-hero-eyebrow">
              <span>Multi-Tenant</span>
              <span aria-hidden="true">·</span>
              <span>Bağımlılık Kilidi</span>
              <span aria-hidden="true">·</span>
              <span>AES-256-GCM</span>
            </p>
            <h1 className="lp-hero-title">Kurumsal iş akışını üç boyutta keşfet.</h1>
            <p className="lp-hero-subtitle">
              Şirket izolasyonunu, sprint bağımlılık kilidini ve şifreli mesaj çekirdeğini
              gerçek zamanlı 3D sahnede döndür, yaklaştır ve katmanlarına ayır.
            </p>
            <div className="lp-hero-cta-row">
              <Link to="/register" className="lp-btn lp-btn--primary lp-btn--lg">
                <span>Şirketini Oluştur</span>
                <IconArrowRight width={16} height={16} strokeWidth={ICON_SW} />
              </Link>
              <Link to="/login" className="lp-btn lp-btn--ghost lp-btn--lg">
                Giriş Yap
              </Link>
            </div>

            {activeModuleInfo && (
              <div className="lp-hero-readout" role="status" aria-live="polite">
                <span className="lp-readout-index">{activeModuleInfo.index}</span>
                <span className="lp-readout-sep" aria-hidden="true">·</span>
                <span className="lp-readout-title">{activeModuleInfo.title}</span>
                <span className="lp-readout-sub">{activeModuleInfo.subtitle}</span>
                {MODULE_SECTION_MAP[activeModuleInfo.id] && (
                  <button
                    type="button"
                    className="lp-readout-link"
                    onClick={() => scrollToId(MODULE_SECTION_MAP[activeModuleInfo.id])}
                  >
                    <span>Detayı İncele</span>
                    <IconArrowUpRight width={14} height={14} strokeWidth={ICON_SW} />
                  </button>
                )}
              </div>
            )}
          </div>

          <div className={`lp-hero-hint ${hasInteracted ? 'is-muted' : ''}`} aria-hidden="true">
            Sürükle: Döndür · Tekerlek: Yakınlaş · Tıkla: Odakla
          </div>
        </div>

        {/* Single Collapsible Bottom Control Dock (NO backdrop-filter over WebGL) */}
        <div
          className={`lp-dock-shell ${controlsOpen ? 'is-open' : 'is-collapsed'} ${
            isLightTheme ? 'is-light' : ''
          }`}
        >
          <button
            type="button"
            className="lp-dock-toggle"
            onClick={() => setControlsOpen((prev) => !prev)}
            aria-expanded={controlsOpen}
          >
            <IconSliders width={14} height={14} strokeWidth={ICON_SW} />
            <span>{controlsOpen ? 'Kontrolleri Gizle' : '3D Kontrolleri'}</span>
            <kbd className="lp-dock-kbd">H</kbd>
            {controlsOpen ? (
              <IconChevronDown width={14} height={14} strokeWidth={ICON_SW} />
            ) : (
              <IconChevronUp width={14} height={14} strokeWidth={ICON_SW} />
            )}
          </button>

          {controlsOpen && (
            <div className="lp-dock-panel" role="toolbar" aria-label="3D sahne kontrolleri">
              <div className="lp-dock-group">
                <span className="lp-dock-label">Kamera</span>
                <div className="lp-dock-tabs">
                  {CAMERA_TABS.map((tab) => (
                    <button
                      key={tab.id}
                      type="button"
                      className={`lp-dock-tab ${activePreset === tab.id ? 'is-active' : ''}`}
                      onClick={() => {
                        setActivePreset(tab.id);
                        setHasInteracted(true);
                      }}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="lp-dock-divider" aria-hidden="true" />

              <div className="lp-dock-group lp-dock-group--slider">
                <div className="lp-dock-label-row">
                  <label htmlFor="lp-explode-range" className="lp-dock-label">
                    Patlatılmış
                  </label>
                  <span className="lp-dock-value">{explodePercent}%</span>
                </div>
                <input
                  id="lp-explode-range"
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={explodeAmount}
                  onChange={(e) => {
                    setExplodeAmount(parseFloat(e.target.value));
                    setHasInteracted(true);
                  }}
                  className="lp-dock-slider"
                />
              </div>

              <div className="lp-dock-divider" aria-hidden="true" />

              <div className="lp-dock-group">
                <span className="lp-dock-label">Yüzey</span>
                <div className="lp-dock-swatches">
                  {THEME_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      className={`lp-dock-swatch ${theme === opt.id ? 'is-active' : ''}`}
                      title={opt.label}
                      aria-label={`${opt.label} teması`}
                      onClick={() => setTheme(opt.id)}
                    >
                      <span
                        className="lp-swatch-dot"
                        style={{ backgroundColor: opt.swatch }}
                      />
                    </button>
                  ))}
                </div>
              </div>

              <button
                type="button"
                className={`lp-dock-rotate-btn ${autoRotate ? 'is-active' : ''}`}
                onClick={() => setAutoRotate((v) => !v)}
                aria-pressed={autoRotate}
              >
                {autoRotate ? 'Dönüş Açık' : 'Dönüş Kapalı'}
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Below-the-Fold Crisp Editorial Architecture */}
      <main className="lp-main">
        {/* Section: 4 Interactive Feature Chapters */}
        <section id="ozellikler" className="lp-section">
          <div className="lp-container">
            <div className="lp-section-head">
              <p className="lp-kicker">Çekirdek Yetkinlikler · 01–04</p>
              <h2 className="lp-h2">3D sahnedeki her uydu gerçek bir sistem sözleşmesidir.</h2>
              <p className="lp-lead">
                Aşağıdaki modüllerin her birini doğrudan deneyin veya tek tıkla 3D sahnede
                ilgili bileşene odaklanın.
              </p>
            </div>

            <div className="lp-chapters">
              {/* Chapter 01: Multi-Tenant Isolation */}
              <article id="mod-tenant" className="lp-chapter">
                <div className="lp-chapter-copy">
                  <p className="lp-chapter-meta">
                    <span>01</span>
                    <span aria-hidden="true">·</span>
                    <span>OrganizationId</span>
                    <span aria-hidden="true">·</span>
                    <span>404 Barrier</span>
                  </p>
                  <h3 className="lp-h3">Multi-Tenant İzolasyon</h3>
                  <p className="lp-body">
                    Her şirket kendi mantıksal veri alanında yaşar. Sorgularda şirket kimliği
                    istemciden alınmaz, imzalı JWT claim üzerinden zorunlu olarak eklenir.
                    Başka bir şirkete ait kayıt sorulduğunda 403 yerine varlık bilgisini
                    gizleyen <strong>404 Not Found</strong> döndürülür.
                  </p>
                  <button
                    type="button"
                    className="lp-inline-action"
                    onClick={() => handleInspectIn3D('tenant')}
                  >
                    <span>3D Sahnede Tenant Modülünü İncele</span>
                    <IconArrowUpRight width={15} height={15} strokeWidth={ICON_SW} />
                  </button>
                </div>

                <div className="lp-demo-card">
                  <div className="lp-demo-bar">
                    <span className="lp-demo-title">GET /api/workitems/1042</span>
                    <div className="lp-segmented">
                      <button
                        type="button"
                        className={selectedTenant === 'org-a' ? 'is-active' : ''}
                        onClick={() => setSelectedTenant('org-a')}
                      >
                        Tenant A (Sahibi)
                      </button>
                      <button
                        type="button"
                        className={selectedTenant === 'org-b' ? 'is-active' : ''}
                        onClick={() => setSelectedTenant('org-b')}
                      >
                        Tenant B (Yabancı)
                      </button>
                    </div>
                  </div>
                  <div className="lp-code-panel">
                    <div className="lp-code-row">
                      <span className="lp-code-key">JWT Claim</span>
                      <span className="lp-code-val">
                        orgId: {selectedTenant === 'org-a' ? '101' : '204'}
                      </span>
                    </div>
                    <div className="lp-code-row">
                      <span className="lp-code-key">Target Row</span>
                      <span className="lp-code-val">WorkItem #1042 (orgId: 101)</span>
                    </div>
                    <div className="lp-code-divider" />
                    <div
                      className={`lp-status-line ${
                        tenantMatches ? 'is-ok' : 'is-blocked'
                      }`}
                    >
                      {tenantMatches ? (
                        <IconCheck width={16} height={16} strokeWidth={ICON_SW} />
                      ) : (
                        <IconShield width={16} height={16} strokeWidth={ICON_SW} />
                      )}
                      <span>
                        {tenantMatches
                          ? '200 OK · Kayıt doğrulandı ve döndürüldü.'
                          : '404 Not Found · Kayıt varlığı sızdırılmadan engellendi.'}
                      </span>
                    </div>
                  </div>
                </div>
              </article>

              {/* Chapter 02: Work Item Hierarchy & Interactive Kanban */}
              <article id="mod-sprint" className="lp-chapter is-reverse">
                <div className="lp-chapter-copy">
                  <p className="lp-chapter-meta">
                    <span>02</span>
                    <span aria-hidden="true">·</span>
                    <span>Epic → Feature → Story → Task</span>
                  </p>
                  <h3 className="lp-h3">Hiyerarşik Planlama & Sprint Board</h3>
                  <p className="lp-body">
                    İş öğeleri gerçek kurumsal ağaç yapısıyla bağlanır.{' '}
                    <strong>SequenceNumber</strong>{' '}
                    kimlikleri, puanlama kuralları ve sürüm geçmişi her aşamada korunur.
                    Aşağıdaki panoda herhangi bir karta tıklayarak durum geçişini test
                    edebilirsiniz.
                  </p>
                  <div className="lp-hierarchy-line" aria-label="İş öğesi hiyerarşisi">
                    <span>
                      <IconEpic width={14} height={14} strokeWidth={ICON_SW} /> Epic
                    </span>
                    <IconArrowRight width={12} height={12} strokeWidth={ICON_SW} />
                    <span>
                      <IconFeature width={14} height={14} strokeWidth={ICON_SW} /> Feature
                    </span>
                    <IconArrowRight width={12} height={12} strokeWidth={ICON_SW} />
                    <span>
                      <IconUserStory width={14} height={14} strokeWidth={ICON_SW} /> Story
                    </span>
                    <IconArrowRight width={12} height={12} strokeWidth={ICON_SW} />
                    <span>
                      <IconTask width={14} height={14} strokeWidth={ICON_SW} /> Task
                    </span>
                  </div>
                  <button
                    type="button"
                    className="lp-inline-action"
                    onClick={() => handleInspectIn3D('sprint')}
                  >
                    <span>3D Sahnede Sprint Modülünü İncele</span>
                    <IconArrowUpRight width={15} height={15} strokeWidth={ICON_SW} />
                  </button>
                </div>

                <div className="lp-demo-card">
                  <div className="lp-demo-bar">
                    <span className="lp-demo-title">Sprint #14 · Etkileşimli Önizleme</span>
                    <span className="lp-demo-hint">İlerletmek için karta tıkla</span>
                  </div>
                  <div className="lp-mini-board">
                    {BOARD_COLUMNS.map((col) => {
                      const colItems = boardItems.filter((item) => item.status === col.id);
                      return (
                        <div key={col.id} className="lp-mini-col">
                          <div className="lp-mini-col-head">
                            <span>{col.label}</span>
                            <span className="lp-num">{colItems.length}</span>
                          </div>
                          <div className="lp-mini-col-body">
                            {colItems.length === 0 ? (
                              <div className="lp-mini-empty">Öğe yok</div>
                            ) : (
                              colItems.map((item) => {
                                const ItemIcon = item.Icon;
                                return (
                                  <button
                                    key={item.id}
                                    type="button"
                                    className="lp-mini-card"
                                    onClick={() => handleCycleBoardItem(item.id)}
                                  >
                                    <span className="lp-mini-card-code">
                                      <ItemIcon width={13} height={13} strokeWidth={ICON_SW} />
                                      <span>{item.code}</span>
                                    </span>
                                    <span className="lp-mini-card-title">{item.title}</span>
                                    {item.points !== null && (
                                      <span className="lp-mini-card-pts">{item.points} Puan</span>
                                    )}
                                  </button>
                                );
                              })
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </article>

              {/* Chapter 03: Dependency Lock & Transparency */}
              <article id="mod-lock" className="lp-chapter">
                <div className="lp-chapter-copy">
                  <p className="lp-chapter-meta">
                    <span>03</span>
                    <span aria-hidden="true">·</span>
                    <span>Dependency Lock</span>
                    <span aria-hidden="true">·</span>
                    <span>Read-Only Şeffaflık</span>
                  </p>
                  <h3 className="lp-h3">Bağımlılık Kilidi & Şirket Şeffaflığı</h3>
                  <p className="lp-body">
                    Bir ekip üyesinin işi başka bir etikete veya göreve bağlıysa, ön koşul
                    tamamlanmadan kart kapatılamaz. Ayrıca şirket içindeki tüm ekipler
                    birbirlerinin sprint yükünü <strong>salt-okunur</strong> olarak şeffaf
                    biçimde izleyebilir (4/4 · %100 Tamamlandı).
                  </p>
                  <button
                    type="button"
                    className="lp-inline-action"
                    onClick={() => handleInspectIn3D('lock')}
                  >
                    <span>3D Sahnede Kilit Modülünü İncele</span>
                    <IconArrowUpRight width={15} height={15} strokeWidth={ICON_SW} />
                  </button>
                </div>

                <div className={`lp-demo-card ${lockShake ? 'is-shaking' : ''}`}>
                  <div className="lp-demo-bar">
                    <span className="lp-demo-title">Bağımlılık Doğrulama</span>
                    <span className={`lp-inline-state ${depResolved ? 'is-ok' : 'is-warn'}`}>
                      {depResolved ? (
                        <IconUnlock width={14} height={14} strokeWidth={ICON_SW} />
                      ) : (
                        <IconLock width={14} height={14} strokeWidth={ICON_SW} />
                      )}
                      <span>{depResolved ? 'Kilit Açık' : 'Kilitli'}</span>
                    </span>
                  </div>

                  <div className="lp-lock-flow">
                    <div className="lp-lock-node">
                      <div>
                        <span className="lp-lock-code">Ön Koşul · Story #11</span>
                        <p className="lp-lock-name">API Auth Sözleşmesi</p>
                      </div>
                      <button
                        type="button"
                        className={`lp-btn lp-btn--sm ${
                          depResolved ? 'lp-btn--secondary' : 'lp-btn--primary'
                        }`}
                        onClick={() => handleToggleDependency(!depResolved)}
                      >
                        {depResolved ? 'Geri Aç' : 'Tamamlandı İşaretle'}
                      </button>
                    </div>

                    <div className="lp-lock-connector" aria-hidden="true">
                      <IconLink width={14} height={14} strokeWidth={ICON_SW} />
                      <span>{depResolved ? 'Bağımlılık çözüldü' : 'Story #18 bu kaydı bekliyor'}</span>
                    </div>

                    <div className={`lp-lock-node ${storyClosed ? 'is-done' : ''}`}>
                      <div>
                        <span className="lp-lock-code">Bağımlı · Story #18</span>
                        <p className="lp-lock-name">
                          Mobil Giriş Ekranı {storyClosed ? '· Kapatıldı' : ''}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="lp-btn lp-btn--secondary lp-btn--sm"
                        onClick={handleAttemptCloseStory}
                      >
                        {storyClosed ? 'Tekrar Aç' : 'Story’yi Kapat'}
                      </button>
                    </div>

                    {lockAttemptMsg && (
                      <div className="lp-lock-alert" role="alert">
                        <IconAlert width={15} height={15} strokeWidth={ICON_SW} />
                        <span>{lockAttemptMsg}</span>
                      </div>
                    )}

                    <div className="lp-progress-summary">
                      <div className="lp-progress-meta">
                        <span>Şirket Geneli Şeffaflık Örneği (Salt-Okunur)</span>
                        <span className="lp-num">4 / 4 · %100</span>
                      </div>
                      <div className="lp-progress-track">
                        <div className="lp-progress-fill" style={{ width: '100%' }} />
                      </div>
                    </div>
                  </div>
                </div>
              </article>

              {/* Chapter 04: AES-256-GCM Encrypted Messaging */}
              <article id="mod-crypto" className="lp-chapter is-reverse">
                <div className="lp-chapter-copy">
                  <p className="lp-chapter-meta">
                    <span>04</span>
                    <span aria-hidden="true">·</span>
                    <span>12B Nonce</span>
                    <span aria-hidden="true">·</span>
                    <span>16B AuthTag</span>
                    <span aria-hidden="true">·</span>
                    <span>AAD</span>
                  </p>
                  <h3 className="lp-h3">AES-256-GCM Şifreli Mesajlaşma</h3>
                  <p className="lp-body">
                    Ekip içi konu ve thread bazlı yazışmalar veritabanında asla düz metin
                    saklanmaz. Her mesaj benzersiz 12 byte nonce, 16 byte bütünlük etiketi
                    ve şirket/thread bağlamına kilitlenmiş AAD verisiyle şifrelenir.
                  </p>
                  <button
                    type="button"
                    className="lp-inline-action"
                    onClick={() => handleInspectIn3D('crypto')}
                  >
                    <span>3D Sahnede Kripto Modülünü İncele</span>
                    <IconArrowUpRight width={15} height={15} strokeWidth={ICON_SW} />
                  </button>
                </div>

                <div className="lp-demo-card">
                  <div className="lp-demo-bar">
                    <span className="lp-demo-title">
                      <IconMessage width={14} height={14} strokeWidth={ICON_SW} />
                      <span>Mesaj Zarfı</span>
                    </span>
                    <div className="lp-segmented">
                      <button
                        type="button"
                        className={!showCipherRaw ? 'is-active' : ''}
                        onClick={() => setShowCipherRaw(false)}
                      >
                        Düz Metin
                      </button>
                      <button
                        type="button"
                        className={showCipherRaw ? 'is-active' : ''}
                        onClick={() => setShowCipherRaw(true)}
                      >
                        Veritabanı Zarfı
                      </button>
                    </div>
                  </div>

                  {!showCipherRaw ? (
                    <div className="lp-msg-preview">
                      <div className="lp-msg-head">
                        <span>Konu: Sprint #14 Güvenlik Gözden Geçirmesi</span>
                        <span className="lp-msg-enc">
                          <IconLock width={13} height={13} strokeWidth={ICON_SW} /> Şifreli Kanal
                        </span>
                      </div>
                      <p className="lp-msg-body">
                        API anahtar rotasyonu tamamlandı. Bağımlılık testleri geçtikten
                        sonra canlıya alma onayını paylaşacağım.
                      </p>
                    </div>
                  ) : (
                    <div className="lp-code-panel lp-mono">
                      <div className="lp-code-row">
                        <span className="lp-code-key">Algorithm</span>
                        <span className="lp-code-val">AES-256-GCM</span>
                      </div>
                      <div className="lp-code-row">
                        <span className="lp-code-key">Nonce (12B)</span>
                        <span className="lp-code-val">9f3a81c4d20be7615a402c18</span>
                      </div>
                      <div className="lp-code-row">
                        <span className="lp-code-key">AuthTag (16B)</span>
                        <span className="lp-code-val">c81d4e72a903f1b67e5d2049ab81c30f</span>
                      </div>
                      <div className="lp-code-row">
                        <span className="lp-code-key">AAD</span>
                        <span className="lp-code-val">org:101:thread:42</span>
                      </div>
                      <div className="lp-code-divider" />
                      <div className="lp-cipher-blob">
                        v1:9f3a81c4d20b:c81d4e72a903:kQ7mP9x2Lp8vT4nR1zW6cF3jB0yH...
                      </div>
                    </div>
                  )}
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* Section: 4-Step System Architecture */}
        <section id="mimari" className="lp-section lp-section--muted">
          <div className="lp-container">
            <div className="lp-section-head">
              <p className="lp-kicker">Sistem Mimarisi · 4 Katman</p>
              <h2 className="lp-h2">İstekten veritabanına tek yönlü güvenlik hattı.</h2>
              <p className="lp-lead">
                Katmanlara tıklayarak her bileşenin sorumluluk sınırını ve veri sözleşmesini
                inceleyin.
              </p>
            </div>

            <div className="lp-arch-pipeline" role="tablist" aria-label="Mimari katmanlar">
              {ARCHITECTURE_NODES.map((node, idx) => {
                const NodeIcon = node.Icon;
                const active = activeArchNode === node.id;
                return (
                  <React.Fragment key={node.id}>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={active}
                      className={`lp-arch-node ${active ? 'is-active' : ''}`}
                      onClick={() => setActiveArchNode(node.id)}
                    >
                      <span className="lp-arch-step">{node.step}</span>
                      <span className="lp-arch-icon">
                        <NodeIcon width={18} height={18} strokeWidth={ICON_SW} />
                      </span>
                      <span className="lp-arch-title">{node.title}</span>
                      <span className="lp-arch-sub">{node.subtitle}</span>
                    </button>
                    {idx < ARCHITECTURE_NODES.length - 1 && (
                      <div className="lp-arch-link" aria-hidden="true">
                        <IconArrowRight width={16} height={16} strokeWidth={ICON_SW} />
                      </div>
                    )}
                  </React.Fragment>
                );
              })}
            </div>

            <div className="lp-arch-detail" role="tabpanel">
              <div>
                <p className="lp-arch-detail-kicker">
                  Katman {activeArch.step} · {activeArch.subtitle}
                </p>
                <h3 className="lp-h3">{activeArch.title}</h3>
                <p className="lp-body">{activeArch.description}</p>
              </div>
              <ul className="lp-arch-specs">
                {activeArch.specs.map((spec) => (
                  <li key={spec}>
                    <IconCheck width={15} height={15} strokeWidth={ICON_SW} />
                    <span>{spec}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        {/* Section: Security Bento Grid */}
        <section id="guvenlik" className="lp-section">
          <div className="lp-container">
            <div className="lp-section-head">
              <p className="lp-kicker">Güvenlik & Yönetişim</p>
              <h2 className="lp-h2">Varsayılan olarak izole, denetlenebilir ve şeffaf.</h2>
            </div>

            <div className="lp-bento">
              <div className="lp-bento-card lp-bento-card--wide">
                <div className="lp-bento-icon">
                  <IconShield width={20} height={20} strokeWidth={ICON_SW} />
                </div>
                <h3 className="lp-bento-title">Zero-Trust Multi-Tenant Bariyeri</h3>
                <p className="lp-bento-text">
                  İstemciden gönderilen hiçbir şirket parametresine güvenilmez. Tüm okuma,
                  yazma ve raporlama sorguları imzalı JWT içindeki <code>OrganizationId</code>{' '}
                  ile filtrelenir. Hiyerarşik rol yapısı (Patron = 100, yönetici, lider ve
                  uzman kademeleri) yetki sınırlarını deterministik biçimde uygular.
                </p>
                <div className="lp-bento-stats">
                  <div>
                    <span className="lp-stat-num">404</span>
                    <span className="lp-stat-label">Çapraz kiracı yanıtı</span>
                  </div>
                  <div>
                    <span className="lp-stat-num">100</span>
                    <span className="lp-stat-label">Patron yetki tavanı</span>
                  </div>
                  <div>
                    <span className="lp-stat-num">0</span>
                    <span className="lp-stat-label">Düz metin mesaj</span>
                  </div>
                </div>
              </div>

              <div className="lp-bento-card">
                <div className="lp-bento-icon">
                  <IconKey width={20} height={20} strokeWidth={ICON_SW} />
                </div>
                <h3 className="lp-bento-title">AES-256-GCM at Rest</h3>
                <p className="lp-bento-text">
                  Her mesaj 12B rastgele nonce, 16B authentication tag ve bağlama özel AAD
                  ile şifrelenerek diskte korunur.
                </p>
              </div>

              <div className="lp-bento-card">
                <div className="lp-bento-icon">
                  <IconEye width={20} height={20} strokeWidth={ICON_SW} />
                </div>
                <h3 className="lp-bento-title">Şirket İçi Salt-Okunur Şeffaflık</h3>
                <p className="lp-bento-text">
                  Aynı şirket altındaki ekipler birbirinin kapasitesini ve iş dağılımını
                  değişiklik riski olmadan izleyebilir.
                </p>
              </div>

              <div className="lp-bento-card">
                <div className="lp-bento-icon">
                  <IconHistory width={20} height={20} strokeWidth={ICON_SW} />
                </div>
                <h3 className="lp-bento-title">Değiştirilemez Denetim İzi</h3>
                <p className="lp-bento-text">
                  Kullanıcı transferi, rol değişimi, ekip devri ve sprint kapanışları
                  zaman damgalı Audit Log kaydında saklanır.
                </p>
              </div>

              <div className="lp-bento-card">
                <div className="lp-bento-icon">
                  <IconUsers width={20} height={20} strokeWidth={ICON_SW} />
                </div>
                <h3 className="lp-bento-title">Sektöre Özgü Organizasyon</h3>
                <p className="lp-bento-text">
                  Şirket türüne bağlı departman şablonları ve sayısal hiyerarşili rol
                  tanımlarıyla hızlı kurumsal kurulum.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Final Conversion CTA */}
        <section id="demo" className="lp-section lp-section--cta">
          <div className="lp-container">
            <div className="lp-cta-panel">
              <div>
                <p className="lp-cta-kicker">Kurumsal Çalışma Alanı</p>
                <h2 className="lp-cta-title">Şirketini dakikalar içinde güvenli olarak kur.</h2>
                <p className="lp-cta-sub">
                  Kendi sektörüne uygun departmanlarla başla, ekiplerini oluştur ve tüm iş
                  akışını tek izole ortamda yönet.
                </p>
              </div>
              <div className="lp-cta-actions">
                <Link to="/register" className="lp-btn lp-btn--primary lp-btn--lg">
                  <span>Şirketini Oluştur</span>
                  <IconArrowRight width={16} height={16} strokeWidth={ICON_SW} />
                </Link>
                <Link to="/login" className="lp-btn lp-btn--cta-ghost lp-btn--lg">
                  Giriş Yap
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Corporate Footer */}
      <footer className="lp-footer">
        <div className="lp-container lp-footer-inner">
          <div className="lp-footer-brand">
            <div className="lp-brand lp-brand--footer">
              <BrandMark />
              <span className="lp-brand-wordmark">ASHURE</span>
            </div>
            <p className="lp-footer-credit">
              TASFAB · İstanbul Kültür Üniversitesi — Bilgisayar Mühendisliği · Bekir Sarrafoğlu
            </p>
          </div>
          <div className="lp-footer-links">
            <Link to="/login">Giriş Yap</Link>
            <Link to="/register">Şirketini Oluştur</Link>
            <button
              type="button"
              className="lp-footer-top"
              onClick={() => scrollToId('sahne')}
            >
              <span>Yukarı Dön</span>
              <IconChevronUp width={14} height={14} strokeWidth={ICON_SW} />
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
