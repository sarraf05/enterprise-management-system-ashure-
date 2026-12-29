import * as THREE from 'three';
import {
  createBrushedMetalMaps,
  createArchitecturalFloorTexture,
  createContactShadowTexture,
  createPlateLabelTexture,
  createDialRingTexture,
} from './ashureTextures';

export const THEME_PALETTES = {
  azure: {
    id: 'azure',
    label: 'Azure Studio',
    swatch: '#0078D4',
    bgHex: 0x07101e,
    fogDensity: 0.036,
    primaryHex: 0x0078d4,
    primaryAccentHex: 0x38bdf8,
    metalLightHex: 0xd0d8e4,
    metalDarkHex: 0x162235,
    plinthHex: 0x0e1929,
    keyColor: 0xfff3e0,
    keyIntensity: 2.35,
    hemiSky: 0x7dd3fc,
    hemiGround: 0x0a1322,
    hemiIntensity: 1.05,
    rimColor: 0x38bdf8,
    rimIntensity: 1.45,
    fillColor: 0x93c5fd,
    fillIntensity: 0.72,
    softboxColor: 0xdbeafe,
    softboxIntensity: 3.4,
    glassAttenuation: 0x0284c7,
    beadHex: 0x7dd3fc,
  },
  obsidian: {
    id: 'obsidian',
    label: 'Obsidian',
    swatch: '#1E293B',
    bgHex: 0x05070b,
    fogDensity: 0.04,
    primaryHex: 0x2563eb,
    primaryAccentHex: 0x93c5fd,
    metalLightHex: 0x94a3b8,
    metalDarkHex: 0x11151d,
    plinthHex: 0x0d1016,
    keyColor: 0xeff6ff,
    keyIntensity: 2.1,
    hemiSky: 0x64748b,
    hemiGround: 0x05070a,
    hemiIntensity: 0.85,
    rimColor: 0xe2e8f0,
    rimIntensity: 1.65,
    fillColor: 0x475569,
    fillIntensity: 0.65,
    softboxColor: 0xcbd5e1,
    softboxIntensity: 2.8,
    glassAttenuation: 0x334155,
    beadHex: 0xe2e8f0,
  },
  light: {
    id: 'light',
    label: 'Mimari Açık',
    swatch: '#E2E8F0',
    bgHex: 0xeef3f9,
    fogDensity: 0.032,
    primaryHex: 0x0078d4,
    primaryAccentHex: 0x0284c7,
    metalLightHex: 0xe2e8f0,
    metalDarkHex: 0x1e293b,
    plinthHex: 0xe6edf5,
    keyColor: 0xfff8ed,
    keyIntensity: 2.55,
    hemiSky: 0xffffff,
    hemiGround: 0xcbd5e1,
    hemiIntensity: 1.35,
    rimColor: 0x38bdf8,
    rimIntensity: 1.15,
    fillColor: 0xbfdbfe,
    fillIntensity: 0.85,
    softboxColor: 0xffffff,
    softboxIntensity: 3.1,
    glassAttenuation: 0x0284c7,
    beadHex: 0x0078d4,
  },
};

export const MODULE_META = [
  {
    id: 'tenant',
    index: '01',
    shortLabel: 'Tenant',
    title: 'Multi-Tenant İzolasyon',
    subtitle: 'OrganizationId · 404 Barrier · RBAC',
    accent: '#38bdf8',
    angle: Math.PI * 0.78,
    radius: 3.75,
    elevation: 1.18,
    cameraOffset: new THREE.Vector3(-4.1, 2.5, 4.9),
  },
  {
    id: 'sprint',
    index: '02',
    shortLabel: 'Sprint',
    title: 'Work Item Hiyerarşisi',
    subtitle: 'Epic · Feature · Story · Task',
    accent: '#0ea5e9',
    angle: Math.PI * 0.24,
    radius: 3.75,
    elevation: 1.24,
    cameraOffset: new THREE.Vector3(4.3, 2.6, 4.7),
  },
  {
    id: 'lock',
    index: '03',
    shortLabel: 'Kilit',
    title: 'Bağımlılık Kilidi & Şeffaflık',
    subtitle: 'Dependency Lock · Read-Only · Bonus',
    accent: '#f59e0b',
    angle: -Math.PI * 0.26,
    radius: 3.75,
    elevation: 1.15,
    cameraOffset: new THREE.Vector3(4.8, 2.4, -3.9),
  },
  {
    id: 'crypto',
    index: '04',
    shortLabel: 'Kripto',
    title: 'AES-256-GCM Şifreli Zarf',
    subtitle: '12B Nonce · 16B AuthTag · AAD',
    accent: '#10b981',
    angle: -Math.PI * 0.76,
    radius: 3.75,
    elevation: 1.26,
    cameraOffset: new THREE.Vector3(-4.6, 2.5, -4.1),
  },
];

function createBeveledSquareGeo(size, depth, radius = 0.14, bevelSize = 0.05) {
  const s = size / 2;
  const r = Math.min(radius, s * 0.45);
  const shape = new THREE.Shape();
  shape.moveTo(-s + r, -s);
  shape.lineTo(s - r, -s);
  shape.quadraticCurveTo(s, -s, s, -s + r);
  shape.lineTo(s, s - r);
  shape.quadraticCurveTo(s, s, s - r, s);
  shape.lineTo(-s + r, s);
  shape.quadraticCurveTo(-s, s, -s, s - r);
  shape.lineTo(-s, -s + r);
  shape.quadraticCurveTo(-s, -s, -s + r, -s);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: bevelSize,
    bevelSize,
    bevelSegments: 4,
    curveSegments: 16,
  });
  geo.center();
  return geo;
}

function createRoundedFrameGeo(outer, inner, depth) {
  const os = outer / 2;
  const is = inner / 2;
  const r = outer * 0.1;
  const ir = inner * 0.1;

  const shape = new THREE.Shape();
  shape.moveTo(-os + r, -os);
  shape.lineTo(os - r, -os);
  shape.quadraticCurveTo(os, -os, os, -os + r);
  shape.lineTo(os, os - r);
  shape.quadraticCurveTo(os, os, os - r, os);
  shape.lineTo(-os + r, os);
  shape.quadraticCurveTo(-os, os, -os, os - r);
  shape.lineTo(-os, -os + r);
  shape.quadraticCurveTo(-os, -os, -os + r, -os);

  const hole = new THREE.Path();
  hole.moveTo(-is + ir, -is);
  hole.lineTo(is - ir, -is);
  hole.quadraticCurveTo(is, -is, is, -is + ir);
  hole.lineTo(is, is - ir);
  hole.quadraticCurveTo(is, is, is - ir, is);
  hole.lineTo(-is + ir, is);
  hole.quadraticCurveTo(-is, is, -is, is - ir);
  hole.lineTo(-is, -is + ir);
  hole.quadraticCurveTo(-is, -is, -is + ir, -is);
  shape.holes.push(hole);

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.02,
    bevelSegments: 3,
    curveSegments: 14,
  });
  geo.center();
  return geo;
}

/**
 * Builds the entire composite ASHURE 3D showcase scene.
 */
export function buildAshureScene({ theme = 'azure', isSoftwareGl = false, maxAnisotropy = 4 }) {
  const palette = THEME_PALETTES[theme] || THEME_PALETTES.azure;
  const disposables = { geometries: [], materials: [], textures: [] };
  const trackGeo = (g) => {
    disposables.geometries.push(g);
    return g;
  };
  const trackMat = (m) => {
    disposables.materials.push(m);
    return m;
  };
  const trackTex = (t) => {
    disposables.textures.push(t);
    return t;
  };

  const root = new THREE.Group();

  // Procedural brushed metal textures
  const metalMaps = createBrushedMetalMaps(maxAnisotropy);
  trackTex(metalMaps.colorMap);
  trackTex(metalMaps.roughnessMap);
  trackTex(metalMaps.bumpMap);

  const contactTex = trackTex(createContactShadowTexture());
  const dialTex = trackTex(createDialRingTexture('#38bdf8', maxAnisotropy));

  // Shared PBR material library (deliberately contrasted roughness/metalness)
  const azureAnodizedMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: palette.primaryHex,
      metalness: 0.86,
      roughness: 0.24,
      roughnessMap: metalMaps.roughnessMap,
      bumpMap: metalMaps.bumpMap,
      bumpScale: 0.008,
      clearcoat: 0.72,
      clearcoatRoughness: 0.16,
      anisotropy: 0.65,
    })
  );

  const brushedTitaniumMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: palette.metalLightHex,
      metalness: 0.94,
      roughness: 0.22,
      map: metalMaps.colorMap,
      roughnessMap: metalMaps.roughnessMap,
      anisotropy: 0.8,
    })
  );

  const anodizedSlateMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: palette.metalDarkHex,
      metalness: 0.68,
      roughness: 0.56,
      bumpMap: metalMaps.bumpMap,
      bumpScale: 0.005,
    })
  );

  const sapphireGlassMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xbae6fd,
      metalness: 0.02,
      roughness: 0.06,
      transmission: isSoftwareGl ? 0 : 0.88,
      transparent: true,
      opacity: isSoftwareGl ? 0.36 : 0.96,
      ior: 1.65,
      thickness: 1.1,
      attenuationColor: new THREE.Color(palette.glassAttenuation),
      attenuationDistance: 1.8,
      clearcoat: 1.0,
      clearcoatRoughness: 0.05,
      depthWrite: !isSoftwareGl,
    })
  );

  const accentGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: palette.primaryAccentHex,
      emissive: palette.primaryAccentHex,
      emissiveIntensity: 0.85,
      metalness: 0.2,
      roughness: 0.28,
    })
  );

  const amberMetalMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0xf59e0b,
      metalness: 0.92,
      roughness: 0.22,
      clearcoat: 0.5,
      clearcoatRoughness: 0.18,
    })
  );

  const emeraldMetalMat = trackMat(
    new THREE.MeshPhysicalMaterial({
      color: 0x10b981,
      metalness: 0.78,
      roughness: 0.26,
      emissive: 0x059669,
      emissiveIntensity: 0.35,
      clearcoat: 0.65,
    })
  );

  const plinthMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: palette.plinthHex,
      metalness: 0.32,
      roughness: 0.76,
    })
  );

  // ── 1. Architectural Stage Floor & Stepped Plinth ────────────────────
  const floorTex = trackTex(createArchitecturalFloorTexture(theme, maxAnisotropy));
  const floorGeo = trackGeo(new THREE.CircleGeometry(28, 96));
  const floorMat = trackMat(
    new THREE.MeshStandardMaterial({
      map: floorTex,
      roughness: 0.82,
      metalness: 0.15,
    })
  );
  const floorMesh = new THREE.Mesh(floorGeo, floorMat);
  floorMesh.rotation.x = -Math.PI / 2;
  floorMesh.position.y = -0.26;
  floorMesh.receiveShadow = true;
  root.add(floorMesh);

  // Stepped circular base plinth seated flush above floor (offset >= 0.02 avoids Z-fighting)
  const plinthOuterGeo = trackGeo(new THREE.CylinderGeometry(5.1, 5.45, 0.24, 72));
  const plinthOuter = new THREE.Mesh(plinthOuterGeo, plinthMat);
  plinthOuter.position.y = -0.14;
  plinthOuter.receiveShadow = true;
  root.add(plinthOuter);

  const plinthTrimGeo = trackGeo(new THREE.TorusGeometry(5.09, 0.022, 16, 96));
  const plinthTrim = new THREE.Mesh(plinthTrimGeo, brushedTitaniumMat);
  plinthTrim.rotation.x = Math.PI / 2;
  plinthTrim.position.y = -0.02;
  root.add(plinthTrim);

  // Center raised pedestal ring
  const corePedestalGeo = trackGeo(new THREE.CylinderGeometry(1.95, 2.2, 0.22, 64));
  const corePedestal = new THREE.Mesh(corePedestalGeo, anodizedSlateMat);
  corePedestal.position.y = 0.09;
  corePedestal.receiveShadow = true;
  corePedestal.castShadow = true;
  root.add(corePedestal);

  // Radial dial overlay ring on pedestal
  const dialPlaneGeo = trackGeo(new THREE.PlaneGeometry(3.82, 3.82));
  const dialPlaneMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: dialTex,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  const dialPlane = new THREE.Mesh(dialPlaneGeo, dialPlaneMat);
  dialPlane.rotation.x = -Math.PI / 2;
  dialPlane.position.y = 0.21;
  root.add(dialPlane);

  // Soft contact shadow directly under hovering core
  const contactGeo = trackGeo(new THREE.PlaneGeometry(5.8, 5.8));
  const contactMat = trackMat(
    new THREE.MeshBasicMaterial({
      map: contactTex,
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    })
  );
  const contactShadow = new THREE.Mesh(contactGeo, contactMat);
  contactShadow.rotation.x = -Math.PI / 2;
  contactShadow.position.y = 0.22;
  root.add(contactShadow);

  // ── 2. Hero Centerpiece: ASHURE 2x2 Architectural Core (12+ parts) ──
  const heroCore = new THREE.Group();
  heroCore.position.set(0, 1.55, 0);
  root.add(heroCore);

  const coreParts = [];
  const blockSpecs = [
    { x: -0.62, z: -0.62, mat: brushedTitaniumMat, h: 0.56, lift: 0.14 },
    { x: 0.62, z: -0.62, mat: azureAnodizedMat, h: 0.66, lift: 0.24 },
    { x: -0.62, z: 0.62, mat: azureAnodizedMat, h: 0.48, lift: 0.06 },
    { x: 0.62, z: 0.62, mat: sapphireGlassMat, h: 0.6, lift: 0.3 },
  ];

  const tileGeoShared = trackGeo(createBeveledSquareGeo(1.06, 0.38, 0.16, 0.045));
  const frameGeoShared = trackGeo(createRoundedFrameGeo(1.16, 0.96, 0.06));
  const pinGeoShared = trackGeo(new THREE.CylinderGeometry(0.055, 0.055, 0.12, 16));

  blockSpecs.forEach((spec, idx) => {
    const sub = new THREE.Group();
    const basePos = new THREE.Vector3(spec.x, spec.lift, spec.z);
    sub.position.copy(basePos);

    // Primary beveled tile block (rotated flat)
    const tile = new THREE.Mesh(tileGeoShared, spec.mat);
    tile.rotation.x = Math.PI / 2;
    tile.scale.set(1, 1, spec.h / 0.38);
    tile.castShadow = true;
    tile.receiveShadow = true;
    if (idx === 3) tile.renderOrder = 4;
    sub.add(tile);

    // Secondary precision outer collar bezel
    const collar = new THREE.Mesh(frameGeoShared, idx === 0 ? anodizedSlateMat : brushedTitaniumMat);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = -spec.h * 0.22;
    collar.castShadow = true;
    sub.add(collar);

    // Accent corner dowel pin & light strip
    const pin = new THREE.Mesh(pinGeoShared, idx === 2 ? accentGlowMat : brushedTitaniumMat);
    pin.position.set(idx % 2 === 0 ? -0.34 : 0.34, spec.h * 0.52, idx < 2 ? -0.34 : 0.34);
    sub.add(pin);

    const glowStripGeo = trackGeo(new THREE.BoxGeometry(0.68, 0.025, 0.025));
    const glowStrip = new THREE.Mesh(glowStripGeo, accentGlowMat);
    glowStrip.position.set(0, -spec.h * 0.49, 0.49);
    sub.add(glowStrip);

    // Inner core jewel visible through glass quadrant
    if (idx === 3) {
      const jewelGeo = trackGeo(new THREE.OctahedronGeometry(0.24, 0));
      const jewel = new THREE.Mesh(jewelGeo, accentGlowMat);
      jewel.renderOrder = 1;
      sub.add(jewel);
      sub.userData.jewel = jewel;
    }

    // Raycast proxy tag
    sub.traverse((ch) => {
      ch.userData.moduleId = 'core';
      if (ch.isMesh) ch.layers.enable(1);
    });

    const explodeDir = new THREE.Vector3(spec.x * 1.15, 0.5 + idx * 0.24, spec.z * 1.15);
    coreParts.push({ group: sub, basePos, explodeDir });
    heroCore.add(sub);
  });

  // Lower chassis plate supporting the 2x2 grid
  const chassisGeo = trackGeo(createBeveledSquareGeo(2.55, 0.14, 0.26, 0.04));
  const chassis = new THREE.Mesh(chassisGeo, anodizedSlateMat);
  chassis.rotation.x = Math.PI / 2;
  chassis.position.y = -0.32;
  chassis.castShadow = true;
  chassis.receiveShadow = true;
  heroCore.add(chassis);
  coreParts.push({
    group: chassis,
    basePos: chassis.position.clone(),
    explodeDir: new THREE.Vector3(0, -0.58, 0),
  });

  // Upper floating precision gyroscope ring
  const upperHaloGeo = trackGeo(new THREE.TorusGeometry(1.78, 0.028, 16, 96));
  const upperHalo = new THREE.Mesh(upperHaloGeo, brushedTitaniumMat);
  upperHalo.rotation.x = Math.PI / 2;
  upperHalo.position.y = 0.02;
  heroCore.add(upperHalo);

  const tiltedHaloGeo = trackGeo(new THREE.TorusGeometry(2.12, 0.018, 14, 96));
  const tiltedHalo = new THREE.Mesh(tiltedHaloGeo, accentGlowMat);
  tiltedHalo.rotation.set(Math.PI * 0.42, 0.28, 0.12);
  tiltedHalo.position.y = 0.06;
  heroCore.add(tiltedHalo);

  // Subtle etched crown plate on chassis front
  const corePlateTex = trackTex(createPlateLabelTexture('CORE', 'ASHURE', '#38bdf8', maxAnisotropy));
  const corePlateGeo = trackGeo(new THREE.PlaneGeometry(1.1, 0.41));
  const corePlateMat = trackMat(new THREE.MeshBasicMaterial({ map: corePlateTex }));
  const corePlate = new THREE.Mesh(corePlateGeo, corePlateMat);
  corePlate.position.set(0, -0.3, 1.32);
  heroCore.add(corePlate);

  // ── 3. Four Interactive Composite Module Satellites ──────────────────
  const modules = [];
  const hitProxies = [];

  MODULE_META.forEach((meta, idx) => {
    const group = new THREE.Group();
    const basePos = new THREE.Vector3(
      Math.cos(meta.angle) * meta.radius,
      meta.elevation,
      Math.sin(meta.angle) * meta.radius
    );
    group.position.copy(basePos);
    root.add(group);

    // Pedestal stem connecting each module down toward plinth perimeter
    const stemGroup = new THREE.Group();
    const stemGeo = trackGeo(new THREE.CylinderGeometry(0.055, 0.09, 1.05, 16));
    const stem = new THREE.Mesh(stemGeo, anodizedSlateMat);
    stem.position.set(basePos.x, 0.45, basePos.z);
    stem.castShadow = true;
    stemGroup.add(stem);

    const footGeo = trackGeo(new THREE.CylinderGeometry(0.32, 0.4, 0.08, 24));
    const foot = new THREE.Mesh(footGeo, brushedTitaniumMat);
    foot.position.set(basePos.x, 0.02, basePos.z);
    foot.receiveShadow = true;
    stemGroup.add(foot);
    root.add(stemGroup);

    const moduleAccentMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: meta.accent,
        emissive: meta.accent,
        emissiveIntensity: 0.55,
        roughness: 0.25,
        metalness: 0.4,
      })
    );

    const satelliteParts = [];
    // Base housing disk
    const housingGeo = trackGeo(new THREE.CylinderGeometry(0.68, 0.78, 0.14, 32));
    const housing = new THREE.Mesh(housingGeo, anodizedSlateMat);
    housing.position.y = -0.34;
    housing.castShadow = true;
    housing.receiveShadow = true;
    group.add(housing);
    satelliteParts.push({ obj: housing, baseY: -0.34, explodeY: -0.45 });

    const housingRingGeo = trackGeo(new THREE.TorusGeometry(0.7, 0.024, 12, 48));
    const housingRing = new THREE.Mesh(housingRingGeo, moduleAccentMat);
    housingRing.rotation.x = Math.PI / 2;
    housingRing.position.y = -0.26;
    group.add(housingRing);

    if (meta.id === 'tenant') {
      // Twin isolated chambers separated by glowing 404 barrier plane
      const chamberGeo = trackGeo(createBeveledSquareGeo(0.46, 0.56, 0.08, 0.025));
      const leftChamber = new THREE.Mesh(chamberGeo, azureAnodizedMat);
      leftChamber.position.set(-0.34, 0.06, 0);
      leftChamber.castShadow = true;
      group.add(leftChamber);
      satelliteParts.push({ obj: leftChamber, baseX: -0.34, explodeX: -0.28, baseY: 0.06, explodeY: 0.12 });

      const rightChamber = new THREE.Mesh(chamberGeo, brushedTitaniumMat);
      rightChamber.position.set(0.34, 0.06, 0);
      rightChamber.castShadow = true;
      group.add(rightChamber);
      satelliteParts.push({ obj: rightChamber, baseX: 0.34, explodeX: 0.28, baseY: 0.06, explodeY: 0.12 });

      const barrierGeo = trackGeo(new THREE.BoxGeometry(0.055, 0.82, 0.76));
      const barrier = new THREE.Mesh(barrierGeo, sapphireGlassMat);
      barrier.position.set(0, 0.08, 0);
      barrier.renderOrder = 3;
      group.add(barrier);
      satelliteParts.push({ obj: barrier, baseY: 0.08, explodeY: 0.42 });
    } else if (meta.id === 'sprint') {
      // 4-tier cascading Epic -> Feature -> Story -> Task stepped stack
      const tierWidths = [0.92, 0.74, 0.56, 0.38];
      const tierMats = [anodizedSlateMat, azureAnodizedMat, brushedTitaniumMat, moduleAccentMat];
      tierWidths.forEach((w, tIdx) => {
        const tg = trackGeo(createBeveledSquareGeo(w, 0.14, 0.07, 0.02));
        const mesh = new THREE.Mesh(tg, tierMats[tIdx]);
        mesh.rotation.x = Math.PI / 2;
        const baseY = -0.14 + tIdx * 0.2;
        mesh.position.set((tIdx - 1.5) * 0.08, baseY, (1.5 - tIdx) * 0.06);
        mesh.castShadow = true;
        group.add(mesh);
        satelliteParts.push({ obj: mesh, baseY, explodeY: tIdx * 0.24 });
      });
    } else if (meta.id === 'lock') {
      // Machined interlocking clasp / dependency lock gate
      const shackleGeo = trackGeo(new THREE.TorusGeometry(0.3, 0.07, 16, 40, Math.PI));
      const shackle = new THREE.Mesh(shackleGeo, brushedTitaniumMat);
      shackle.position.set(0, 0.22, 0);
      shackle.castShadow = true;
      group.add(shackle);
      satelliteParts.push({ obj: shackle, baseY: 0.22, explodeY: 0.38 });

      const bodyGeo = trackGeo(createBeveledSquareGeo(0.72, 0.5, 0.12, 0.035));
      const body = new THREE.Mesh(bodyGeo, amberMetalMat);
      body.position.set(0, -0.02, 0);
      body.scale.set(1, 0.85, 0.68);
      body.castShadow = true;
      group.add(body);
      satelliteParts.push({ obj: body, baseY: -0.02, explodeY: 0.05 });

      const keyholeGeo = trackGeo(new THREE.CylinderGeometry(0.085, 0.085, 0.42, 20));
      const keyhole = new THREE.Mesh(keyholeGeo, anodizedSlateMat);
      keyhole.rotation.x = Math.PI / 2;
      keyhole.position.set(0, -0.02, 0.02);
      group.add(keyhole);
    } else {
      // Nested concentric AES-256-GCM cryptographic gimbal rings + emerald core
      const outerRingGeo = trackGeo(new THREE.TorusGeometry(0.54, 0.042, 16, 56));
      const outerRing = new THREE.Mesh(outerRingGeo, brushedTitaniumMat);
      outerRing.position.y = 0.12;
      group.add(outerRing);

      const innerRingGeo = trackGeo(new THREE.TorusGeometry(0.38, 0.032, 16, 48));
      const innerRing = new THREE.Mesh(innerRingGeo, azureAnodizedMat);
      innerRing.rotation.set(Math.PI / 3, 0, Math.PI / 4);
      innerRing.position.y = 0.12;
      group.add(innerRing);

      const coreGeo = trackGeo(new THREE.IcosahedronGeometry(0.22, 0));
      const vaultCore = new THREE.Mesh(coreGeo, emeraldMetalMat);
      vaultCore.position.y = 0.12;
      vaultCore.castShadow = true;
      group.add(vaultCore);

      satelliteParts.push({ obj: outerRing, baseY: 0.12, explodeY: 0.34, spinAxis: 'y', spinSpeed: 0.45 });
      satelliteParts.push({ obj: innerRing, baseY: 0.12, explodeY: 0.16, spinAxis: 'x', spinSpeed: -0.65 });
      satelliteParts.push({ obj: vaultCore, baseY: 0.12, explodeY: 0.04, spinAxis: 'y', spinSpeed: 0.85 });
    }

    // Etched angled nameplate facing outward
    const plateTex = trackTex(createPlateLabelTexture(meta.index, meta.shortLabel.toUpperCase(), meta.accent, maxAnisotropy));
    const plateGeo = trackGeo(new THREE.PlaneGeometry(0.95, 0.35));
    const plateMat = trackMat(new THREE.MeshBasicMaterial({ map: plateTex }));
    const plate = new THREE.Mesh(plateGeo, plateMat);
    plate.position.set(0, -0.58, 0.72);
    plate.rotation.x = -0.35;
    plate.lookAt(basePos.x * 2, 0.55, basePos.z * 2);
    group.add(plate);

    // Invisible simplified proxy collider for super-fast raycasting (layer 1)
    const proxyGeo = trackGeo(new THREE.CylinderGeometry(0.92, 0.92, 1.35, 16));
    const proxyMat = trackMat(new THREE.MeshBasicMaterial({ visible: false }));
    const proxy = new THREE.Mesh(proxyGeo, proxyMat);
    proxy.userData.moduleId = meta.id;
    proxy.layers.set(1);
    group.add(proxy);
    hitProxies.push(proxy);

    // Signal conduit arc linking satellite to center ASHURE Core
    const midPoint = new THREE.Vector3(basePos.x * 0.5, 0.86 + idx * 0.06, basePos.z * 0.5);
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(basePos.x * 0.28, 1.35, basePos.z * 0.28),
      midPoint,
      new THREE.Vector3(basePos.x * 0.82, basePos.y - 0.15, basePos.z * 0.82),
    ]);
    const tubeGeo = trackGeo(new THREE.TubeGeometry(curve, 32, 0.022, 8, false));
    const tubeMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: meta.accent,
        emissive: meta.accent,
        emissiveIntensity: 0.25,
        metalness: 0.7,
        roughness: 0.3,
      })
    );
    const conduit = new THREE.Mesh(tubeGeo, tubeMat);
    root.add(conduit);

    // Animated signal pulse bead gliding along conduit
    const beadGeo = trackGeo(new THREE.SphereGeometry(0.065, 12, 12));
    const beadMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: palette.beadHex,
      })
    );
    const bead = new THREE.Mesh(beadGeo, beadMat);
    root.add(bead);

    modules.push({
      meta,
      group,
      basePos,
      housingRingMat: moduleAccentMat,
      conduitMat: tubeMat,
      curve,
      bead,
      beadMat,
      parts: satelliteParts,
      phase: idx * 1.4,
    });
  });

  // ── 4. InstancedMesh Architectural Micro-Nodes Constellation ─────────
  const nodeCount = 132;
  const pinGeo = trackGeo(new THREE.OctahedronGeometry(0.042, 0));
  const pinMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: palette.primaryAccentHex,
      emissive: palette.primaryAccentHex,
      emissiveIntensity: 0.45,
      roughness: 0.35,
      metalness: 0.7,
    })
  );
  const instancedNodes = new THREE.InstancedMesh(pinGeo, pinMat, nodeCount);
  const dummy = new THREE.Object3D();
  const tmpColor = new THREE.Color();
  const instancedSeeds = [];

  for (let i = 0; i < nodeCount; i += 1) {
    const r = 4.6 + Math.random() * 5.8;
    const angle = Math.random() * Math.PI * 2;
    const y = 0.25 + Math.random() * 4.2;
    const scale = 0.55 + Math.random() * 0.9;
    instancedSeeds.push({ r, angle, y, scale, speed: 0.04 + Math.random() * 0.08, bob: Math.random() * Math.PI * 2 });
    dummy.position.set(Math.cos(angle) * r, y, Math.sin(angle) * r);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    instancedNodes.setMatrixAt(i, dummy.matrix);

    const tintMix = i % 3 === 0 ? 0x38bdf8 : i % 3 === 1 ? 0x94a3b8 : 0x0078d4;
    tmpColor.setHex(tintMix);
    instancedNodes.setColorAt(i, tmpColor);
  }
  instancedNodes.instanceMatrix.needsUpdate = true;
  if (instancedNodes.instanceColor) instancedNodes.instanceColor.needsUpdate = true;
  instancedNodes.computeBoundingSphere();
  instancedNodes.frustumCulled = false;
  root.add(instancedNodes);

  // Subtle architectural outer perimeter frame arcs (no floating box walls)
  const outerRingGeo = trackGeo(new THREE.TorusGeometry(6.8, 0.015, 8, 120));
  const outerRingMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: palette.primaryAccentHex,
      transparent: true,
      opacity: 0.22,
    })
  );
  const outerRing = new THREE.Mesh(outerRingGeo, outerRingMat);
  outerRing.rotation.x = Math.PI / 2;
  outerRing.position.y = -0.22;
  root.add(outerRing);

  function applyTheme(nextTheme) {
    const p = THEME_PALETTES[nextTheme] || THEME_PALETTES.azure;
    azureAnodizedMat.color.setHex(p.primaryHex);
    brushedTitaniumMat.color.setHex(p.metalLightHex);
    anodizedSlateMat.color.setHex(p.metalDarkHex);
    plinthMat.color.setHex(p.plinthHex);
    accentGlowMat.color.setHex(p.primaryAccentHex);
    accentGlowMat.emissive.setHex(p.primaryAccentHex);
    sapphireGlassMat.attenuationColor.setHex(p.glassAttenuation);
    pinMat.color.setHex(p.primaryAccentHex);
    pinMat.emissive.setHex(p.primaryAccentHex);
    outerRingMat.color.setHex(p.primaryAccentHex);
    modules.forEach((m) => m.beadMat.color.setHex(p.beadHex));

    const newFloorTex = createArchitecturalFloorTexture(nextTheme, maxAnisotropy);
    const oldTex = floorMat.map;
    floorMat.map = newFloorTex;
    floorMat.needsUpdate = true;
    if (oldTex) oldTex.dispose();
    trackTex(newFloorTex);
  }

  function dispose() {
    disposables.geometries.forEach((g) => g.dispose());
    disposables.materials.forEach((m) => m.dispose());
    disposables.textures.forEach((t) => t.dispose());
  }

  return {
    root,
    heroCore,
    coreParts,
    upperHalo,
    tiltedHalo,
    modules,
    hitProxies,
    instancedNodes,
    instancedSeeds,
    applyTheme,
    dispose,
  };
}
