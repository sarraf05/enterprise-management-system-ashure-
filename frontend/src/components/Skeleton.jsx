import React from 'react';
import './Skeleton.css';

export function SkeletonLine({ width = '100%', height = '14px', radius = '6px', className = '' }) {
  return (
    <span
      className={`ash-skel-block ${className}`.trim()}
      style={{ width, height, borderRadius: radius }}
      aria-hidden="true"
    />
  );
}

export function SkeletonCardGrid({ count = 4 }) {
  return (
    <div className="ash-skel-grid" role="status" aria-label="İçerik yükleniyor">
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="ash-skel-card">
          <SkeletonLine width="100%" height="5px" radius="0" className="ash-skel-top-bar" />
          <div className="ash-skel-card-body">
            <div className="ash-skel-row">
              <SkeletonLine width="12px" height="12px" radius="50%" />
              <SkeletonLine width="58%" height="18px" />
            </div>
            <SkeletonLine width="92%" height="13px" />
            <SkeletonLine width="74%" height="13px" />
            <div className="ash-skel-footer">
              <SkeletonLine width="34%" height="14px" />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

export function SkeletonPage({ label = 'Sayfa yükleniyor...' }) {
  return (
    <div className="ash-skel-page" role="status" aria-label={label}>
      <div className="ash-skel-header">
        <SkeletonLine width="240px" height="28px" radius="8px" />
        <SkeletonLine width="380px" height="14px" />
      </div>
      <div className="ash-skel-panel">
        <div className="ash-skel-row">
          <SkeletonLine width="120px" height="34px" radius="10px" />
          <SkeletonLine width="120px" height="34px" radius="10px" />
          <SkeletonLine width="120px" height="34px" radius="10px" />
        </div>
        <SkeletonLine width="100%" height="54px" radius="12px" />
        <SkeletonLine width="100%" height="54px" radius="12px" />
        <SkeletonLine width="88%" height="54px" radius="12px" />
      </div>
      <span className="sr-only">{label}</span>
    </div>
  );
}

export function SkeletonSection({ rows = 4, label = 'Bölüm yükleniyor...' }) {
  return (
    <div className="ash-skel-panel" role="status" aria-label={label}>
      {Array.from({ length: rows }).map((_, idx) => (
        <SkeletonLine
          key={idx}
          width={idx === rows - 1 ? '72%' : '100%'}
          height="46px"
          radius="10px"
        />
      ))}
      <span className="sr-only">{label}</span>
    </div>
  );
}
