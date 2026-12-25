import React from 'react';
import { Link } from 'react-router-dom';
import {
  IconLayers,
  IconColumns,
  IconShield,
  IconLink,
  IconEpic,
  IconFeature,
  IconUserStory,
  IconTask,
  IconBuilding,
  IconArrowRight,
} from '../components/Icons';
import './LandingPage.css';

const FEATURES = [
  {
    icon: IconLayers,
    title: 'Hiyerarşik Backlog',
    description:
      'Epic, Feature, User Story ve Task kırılımıyla tüm işleri bağlamını koparmadan kademeli olarak yönetin.',
  },
  {
    icon: IconColumns,
    title: 'Sprint ve Pano Yönetimi',
    description:
      'Kompakt akordiyon liste ve görsel pano görünümleri arasında hızla geçiş yapın; Story Points kapasitesini takip edin.',
  },
  {
    icon: IconShield,
    title: 'Rol Bazlı Güvenlik',
    description:
      'Yönetici (Admin), Takım Lideri ve Ekip Üyesi rolleriyle şirket içi erişim ve iş öğesi yetkilerini güvenle kontrol edin.',
  },
  {
    icon: IconLink,
    title: 'Birimler Arası Bağımlılıklar',
    description:
      'Dış ekip bağımlılıklarını ve bloklanan işleri net şekilde işaretleyerek teslimat risklerini erken görün.',
  },
];

export default function LandingPage() {
  return (
    <div className="landing-page">
      <header className="landing-header">
        <div className="landing-header-inner">
          <Link to="/" className="landing-brand">
            <div className="landing-brand-icon" aria-hidden="true">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none">
                <rect x="3" y="3" width="8" height="8" rx="2" fill="#FFFFFF" />
                <rect x="13" y="3" width="8" height="8" rx="2" fill="#E0F2FE" fillOpacity="0.85" />
                <rect x="3" y="13" width="8" height="8" rx="2" fill="#7DD3FC" fillOpacity="0.85" />
                <rect x="13" y="13" width="8" height="8" rx="2" fill="#38BDF8" />
              </svg>
            </div>
            <div>
              <div className="landing-brand-name">ASHURE</div>
              <div className="landing-brand-sub">Kurumsal Proje ve Sprint Yönetimi</div>
            </div>
          </Link>

          <nav className="landing-nav-actions" aria-label="Hesap işlemleri">
            <Link to="/login" className="landing-btn landing-btn--secondary">
              Giriş Yap
            </Link>
            <Link to="/register" className="landing-btn landing-btn--primary">
              Kaydol
            </Link>
          </nav>
        </div>
      </header>

      <main className="landing-main">
        <section className="landing-hero">
          <div>
            <div className="landing-eyebrow">
              <IconBuilding width={15} height={15} />
              <span>Çoklu Şirket Destekli Çalışma Alanı</span>
            </div>
            <h1 className="landing-title">
              Kurumsal disiplinle planlayın, sade bir panoyla yönetin.
            </h1>
            <p className="landing-subtitle">
              ASHURE, yapılandırılmış iş kırılım hiyerarşisini yalın bir sprint deneyimiyle birleştirir.
              Her şirket kendi izole organizasyon alanında ekiplerini, backlog’unu ve sprintlerini güvenle yürütür.
            </p>

            <div className="landing-cta-group">
              <Link to="/register" className="landing-btn landing-btn--primary landing-btn--lg">
                <span>Kaydol</span>
                <IconArrowRight width={16} height={16} />
              </Link>
              <Link to="/login" className="landing-btn landing-btn--secondary landing-btn--lg">
                <span>Giriş Yap</span>
              </Link>
            </div>

            <div className="landing-trust-line">
              <IconShield width={15} height={15} style={{ color: '#0078D4', flexShrink: 0 }} />
              <span>
                Mevcut bir ekibe katılmak için yöneticinizin sağladığı bilgilerle{' '}
                <Link to="/login" className="landing-trust-link">
                  Giriş Yapın
                </Link>
                .
              </span>
            </div>
          </div>

          <div className="landing-preview" aria-label="İş kırılım hiyerarşisi örneği">
            <div className="preview-header">
              <span className="preview-title">
                <IconLayers width={16} height={16} style={{ color: '#0078D4' }} />
                <span>Hiyerarşik İş Kırılımı</span>
              </span>
              <span className="preview-subtitle">Bağlam Korunur</span>
            </div>
            <div className="preview-tree">
              <div className="preview-node preview-node--epic">
                <IconEpic width={16} height={16} />
                <span>Dijital Dönüşüm Programı</span>
                <span className="preview-node-type">Epic</span>
              </div>
              <div className="preview-node preview-node--feature">
                <IconFeature width={16} height={16} />
                <span>Ödeme ve Sipariş Altyapısı</span>
                <span className="preview-node-type">Feature</span>
              </div>
              <div className="preview-node preview-node--story">
                <IconUserStory width={16} height={16} />
                <span>3D Secure Ödeme Akışı</span>
                <span className="preview-node-type">User Story</span>
              </div>
              <div className="preview-node preview-node--task">
                <IconTask width={16} height={16} />
                <span>Callback Doğrulama Katmanı</span>
                <span className="preview-node-type">Task</span>
              </div>
            </div>
          </div>
        </section>

        <section aria-labelledby="features-heading">
          <div className="landing-section-head">
            <h2 id="features-heading" className="landing-section-title">
              Büyük resmi koruyan dört temel yapı
            </h2>
            <p className="landing-section-desc">
              Ekiplerin karmaşık projelerde yönünü kaybetmeden odaklanmasını sağlayan sade ve kurumsal yetenekler.
            </p>
          </div>

          <div className="landing-features">
            {FEATURES.map((feature) => {
              const IconComp = feature.icon;
              return (
                <article key={feature.title} className="feature-card">
                  <div className="feature-icon" aria-hidden="true">
                    <IconComp width={20} height={20} />
                  </div>
                  <h3>{feature.title}</h3>
                  <p>{feature.description}</p>
                </article>
              );
            })}
          </div>
        </section>

        <section className="landing-callout">
          <div>
            <h2>Şirketinize özel çalışma alanınızı hemen başlatın</h2>
            <p>
              Yeni bir çalışma alanı oluşturarak yönetici hesabınızı açın; ekiplerinizi ve takım üyelerinizi içeriden yönetin.
            </p>
          </div>
          <div className="landing-callout-actions">
            <Link to="/login" className="landing-btn landing-btn--secondary">
              Giriş Yap
            </Link>
            <Link to="/register" className="landing-btn landing-btn--primary">
              Kaydol
            </Link>
          </div>
        </section>
      </main>

      <footer className="landing-footer">
        <div className="landing-footer-inner">
          <span>ASHURE — Kurumsal Proje ve Sprint Yönetim Platformu</span>
          <span>Organizasyon verileri birbirinden tamamen izole tutulur.</span>
        </div>
      </footer>
    </div>
  );
}
