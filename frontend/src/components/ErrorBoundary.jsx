import React from 'react';
import { IconAlert } from './Icons';
import './ErrorBoundary.css';

export default class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
    this.handleReload = this.handleReload.bind(this);
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch() {
    // Intentionally suppress raw stack/component details in UI
  }

  handleReload() {
    this.setState({ hasError: false });
    if (typeof this.props.onReset === 'function') {
      this.props.onReset();
    } else {
      window.location.reload();
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="eb-fallback" role="alert">
          <div className="eb-card">
            <div className="eb-icon-wrap" aria-hidden="true">
              <IconAlert width={28} height={28} />
            </div>
            <h1 className="eb-title">Beklenmeyen Bir Arayüz Hatası Oluştu</h1>
            <p className="eb-desc">
              Sayfa görüntülenirken geçici bir sorun yaşandı. Çalışma alanınıza devam etmek için sayfayı yenileyebilirsiniz.
            </p>
            <div className="eb-actions">
              <button type="button" className="btn-primary" onClick={this.handleReload}>
                Sayfayı Yenile
              </button>
              <a href="/" className="btn-secondary">
                Ana Sayfaya Dön
              </a>
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
