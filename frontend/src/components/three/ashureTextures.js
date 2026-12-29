import * as THREE from 'three';

/**
 * Generates all procedural CanvasTextures for the ASHURE 3D showcase.
 * Zero external image dependencies — guarantees zero 404s and crisp grazing angles.
 */
export function createBrushedMetalMaps(maxAnisotropy = 4) {
  const size = 512;

  // Color / albedo subtle streak map
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = size;
  colorCanvas.height = size;
  const cctx = colorCanvas.getContext('2d');
  cctx.fillStyle = '#e5e9ef';
  cctx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y += 1) {
    const tone = 220 + Math.round(Math.sin(y * 0.43) * 8 + (Math.random() - 0.5) * 14);
    cctx.fillStyle = `rgb(${tone}, ${tone + 2}, ${tone + 6})`;
    cctx.fillRect(0, y, size, 1);
  }

  // Roughness micro-variation map (linear space)
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rctx = roughCanvas.getContext('2d');
  rctx.fillStyle = '#707070';
  rctx.fillRect(0, 0, size, size);

  for (let y = 0; y < size; y += 1) {
    const v = 90 + Math.round(Math.sin(y * 0.71) * 18 + (Math.random() - 0.5) * 32);
    const c = Math.max(40, Math.min(200, v));
    rctx.fillStyle = `rgb(${c}, ${c}, ${c})`;
    rctx.fillRect(0, y, size, 1);
  }

  // Fine hairline bump map (linear space)
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = size;
  bumpCanvas.height = size;
  const bctx = bumpCanvas.getContext('2d');
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, size, size);
  for (let y = 0; y < size; y += 1) {
    const b = 112 + Math.round((Math.random() - 0.5) * 36);
    bctx.fillStyle = `rgb(${b}, ${b}, ${b})`;
    bctx.fillRect(0, y, size, 1);
  }

  const colorMap = new THREE.CanvasTexture(colorCanvas);
  colorMap.colorSpace = THREE.SRGBColorSpace;
  colorMap.wrapS = THREE.RepeatWrapping;
  colorMap.wrapT = THREE.RepeatWrapping;
  colorMap.anisotropy = maxAnisotropy;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.colorSpace = THREE.NoColorSpace;
  roughnessMap.wrapS = THREE.RepeatWrapping;
  roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.anisotropy = maxAnisotropy;

  const bumpMap = new THREE.CanvasTexture(bumpCanvas);
  bumpMap.colorSpace = THREE.NoColorSpace;
  bumpMap.wrapS = THREE.RepeatWrapping;
  bumpMap.wrapT = THREE.RepeatWrapping;
  bumpMap.anisotropy = maxAnisotropy;

  return { colorMap, roughnessMap, bumpMap };
}

export function createArchitecturalFloorTexture(theme = 'azure', maxAnisotropy = 4) {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;

  const isLight = theme === 'light';
  const baseGrad = ctx.createRadialGradient(cx, cy, 40, cx, cy, size * 0.5);
  if (isLight) {
    baseGrad.addColorStop(0, '#f4f7fb');
    baseGrad.addColorStop(0.55, '#e8eef5');
    baseGrad.addColorStop(1, '#dce4ee');
  } else if (theme === 'obsidian') {
    baseGrad.addColorStop(0, '#131720');
    baseGrad.addColorStop(0.6, '#0b0e14');
    baseGrad.addColorStop(1, '#06080c');
  } else {
    baseGrad.addColorStop(0, '#122238');
    baseGrad.addColorStop(0.55, '#0b1626');
    baseGrad.addColorStop(1, '#07101e');
  }
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, size, size);

  // Subtle concentric architectural rings
  const ringColor = isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(125, 211, 252, 0.14)';
  const faintRing = isLight ? 'rgba(15, 23, 42, 0.045)' : 'rgba(148, 163, 184, 0.08)';
  const radii = [120, 210, 305, 400, 485];
  radii.forEach((r, idx) => {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = idx % 2 === 0 ? ringColor : faintRing;
    ctx.lineWidth = idx === 2 ? 2 : 1.1;
    ctx.stroke();
  });

  // Precision radial degree tick marks around middle ring
  ctx.save();
  ctx.translate(cx, cy);
  for (let i = 0; i < 72; i += 1) {
    const angle = (i / 72) * Math.PI * 2;
    const isMajor = i % 6 === 0;
    const r0 = isMajor ? 290 : 298;
    const r1 = 306;
    ctx.beginPath();
    ctx.moveTo(Math.cos(angle) * r0, Math.sin(angle) * r0);
    ctx.lineTo(Math.cos(angle) * r1, Math.sin(angle) * r1);
    ctx.strokeStyle = isMajor ? ringColor : faintRing;
    ctx.lineWidth = isMajor ? 1.8 : 1;
    ctx.stroke();
  }

  // Orthogonal crosshairs
  ctx.strokeStyle = faintRing;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-485, 0);
  ctx.lineTo(485, 0);
  ctx.moveTo(0, -485);
  ctx.lineTo(0, 485);
  ctx.stroke();
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createContactShadowTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size / 2;
  const grad = ctx.createRadialGradient(cx, cx, 12, cx, cx, cx);
  grad.addColorStop(0, 'rgba(2, 6, 18, 0.58)');
  grad.addColorStop(0.42, 'rgba(2, 6, 18, 0.24)');
  grad.addColorStop(0.75, 'rgba(2, 6, 18, 0.06)');
  grad.addColorStop(1, 'rgba(2, 6, 18, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createPlateLabelTexture(code, title, accent = '#38bdf8', maxAnisotropy = 4) {
  const width = 512;
  const height = 192;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');

  // Deep anodized slate plate
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#0f1c2e');
  bg.addColorStop(1, '#09121f');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, width, height);

  // Hairline inner frame
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
  ctx.lineWidth = 3;
  ctx.strokeRect(12, 12, width - 24, height - 24);

  // Accent bar top-left
  ctx.fillStyle = accent;
  ctx.fillRect(28, 30, 56, 6);

  // Code
  ctx.font = '600 28px "JetBrains Mono", monospace';
  ctx.fillStyle = accent;
  ctx.fillText(code, 28, 78);

  // Title
  ctx.font = '700 38px "Plus Jakarta Sans", sans-serif';
  ctx.fillStyle = '#f8fafc';
  ctx.fillText(title, 28, 138);

  // Subtle corner precision marks
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(width - 42, 28);
  ctx.lineTo(width - 28, 28);
  ctx.lineTo(width - 28, 42);
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createDialRingTexture(accent = '#38bdf8', maxAnisotropy = 4) {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const cx = size / 2;
  const cy = size / 2;

  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.translate(cx, cy);

  ctx.beginPath();
  ctx.arc(0, 0, 215, 0, Math.PI * 2);
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.lineWidth = 2;
  ctx.stroke();

  for (let i = 0; i < 60; i += 1) {
    const a = (i / 60) * Math.PI * 2;
    const major = i % 5 === 0;
    const r0 = major ? 190 : 202;
    const r1 = 214;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * r0, Math.sin(a) * r0);
    ctx.lineTo(Math.cos(a) * r1, Math.sin(a) * r1);
    ctx.strokeStyle = major ? accent : 'rgba(203, 213, 225, 0.42)';
    ctx.lineWidth = major ? 3 : 1.5;
    ctx.stroke();
  }
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = maxAnisotropy;
  return tex;
}
