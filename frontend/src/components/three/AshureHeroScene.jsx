import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { buildAshureScene, MODULE_META, THEME_PALETTES } from './ashureSceneBuilder';
import './AshureHeroScene.css';

// Pre-allocated math helpers outside the render loop (zero GC churn)
const _camGoalPos = new THREE.Vector3();
const _camGoalTarget = new THREE.Vector3();
const _beadPos = new THREE.Vector3();
const _mouseNdc = new THREE.Vector2();
const _dummy = new THREE.Object3D();

const CAMERA_PRESETS = {
  overview: {
    pos: new THREE.Vector3(6.4, 4.3, 8.6),
    target: new THREE.Vector3(-1.1, 1.15, 0),
  },
  top: {
    pos: new THREE.Vector3(0.01, 10.6, 2.2),
    target: new THREE.Vector3(-0.3, 0.8, 0),
  },
  core: {
    pos: new THREE.Vector3(2.9, 2.85, 4.2),
    target: new THREE.Vector3(-0.25, 1.45, 0),
  },
};

MODULE_META.forEach((m) => {
  const bx = Math.cos(m.angle) * m.radius;
  const bz = Math.sin(m.angle) * m.radius;
  const target = new THREE.Vector3(bx, m.elevation - 0.1, bz);
  const radial = new THREE.Vector3(bx, 0, bz).normalize();
  const tangent = new THREE.Vector3(-radial.z, 0, radial.x);
  const pos = target
    .clone()
    .addScaledVector(radial, 3.2)
    .addScaledVector(tangent, 1.15)
    .add(new THREE.Vector3(0, 1.4, 0));
  CAMERA_PRESETS[m.id] = { pos, target };
});

function detectSoftwareGl() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

export default function AshureHeroScene({
  activePreset = 'overview',
  explodeAmount = 0,
  theme = 'azure',
  autoRotate = true,
  onSelectModule,
  onHoverModule,
}) {
  const mountRef = useRef(null);
  const [webglFailed, setWebglFailed] = useState(false);

  // Store dynamic props in refs so React updates never tear down the WebGL context
  const stateRef = useRef({
    activePreset,
    explodeAmount,
    explodeCurrent: explodeAmount,
    theme,
    autoRotate,
    transitionActive: false,
    hoveredId: null,
  });
  const callbacksRef = useRef({ onSelectModule, onHoverModule });
  const sceneApiRef = useRef(null);

  useEffect(() => {
    callbacksRef.current = { onSelectModule, onHoverModule };
  }, [onSelectModule, onHoverModule]);

  useEffect(() => {
    const preset = CAMERA_PRESETS[activePreset] || CAMERA_PRESETS.overview;
    _camGoalPos.copy(preset.pos);
    _camGoalTarget.copy(preset.target);
    stateRef.current.activePreset = activePreset;
    stateRef.current.transitionActive = true;
  }, [activePreset]);

  useEffect(() => {
    stateRef.current.explodeAmount = explodeAmount;
  }, [explodeAmount]);

  useEffect(() => {
    stateRef.current.autoRotate = autoRotate;
    if (sceneApiRef.current?.controls) {
      sceneApiRef.current.controls.autoRotate = autoRotate && !sceneApiRef.current.isSoftwareGl;
    }
  }, [autoRotate]);

  useEffect(() => {
    stateRef.current.theme = theme;
    sceneApiRef.current?.applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return undefined;

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const isSoftwareGl = detectSoftwareGl();

    let renderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
        alpha: false,
      });
    } catch {
      setWebglFailed(true);
      return undefined;
    }

    const palette = THEME_PALETTES[stateRef.current.theme] || THEME_PALETTES.azure;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;
    renderer.setSize(width, height);
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.setAttribute('aria-label', 'ASHURE etkileşimli 3D mimari sahne');
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(palette.bgHex);
    scene.fog = new THREE.FogExp2(palette.bgHex, palette.fogDensity);

    // Mandatory Studio Environment Reflections (RoomEnvironment) on every device
    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTarget = pmremGenerator.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.1, 80);
    const startPreset = CAMERA_PRESETS[stateRef.current.activePreset] || CAMERA_PRESETS.overview;
    camera.position.copy(startPreset.pos);
    _camGoalPos.copy(startPreset.pos);
    _camGoalTarget.copy(startPreset.target);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(startPreset.target);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.055;
    controls.enablePan = false;
    controls.minDistance = 3.2;
    controls.maxDistance = 16.5;
    controls.minPolarAngle = 0.18;
    controls.maxPolarAngle = Math.PI * 0.475;
    controls.autoRotate = stateRef.current.autoRotate && !isSoftwareGl && !prefersReducedMotion;
    controls.autoRotateSpeed = 0.45;
    controls.update();

    // Cancel camera preset transitions the instant the user interacts
    const onControlStart = () => {
      stateRef.current.transitionActive = false;
    };
    controls.addEventListener('start', onControlStart);

    // Balanced 3-Point Warm/Cool Studio Lighting Rig (same intensities on all devices)
    const hemiLight = new THREE.HemisphereLight(palette.hemiSky, palette.hemiGround, palette.hemiIntensity);
    hemiLight.position.set(0, 14, 0);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(palette.keyColor, palette.keyIntensity);
    keyLight.position.set(6.5, 11.5, 7.5);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.width = 1024;
    keyLight.shadow.mapSize.height = 1024;
    keyLight.shadow.camera.near = 2;
    keyLight.shadow.camera.far = 30;
    const d = 7.5;
    keyLight.shadow.camera.left = -d;
    keyLight.shadow.camera.right = d;
    keyLight.shadow.camera.top = d;
    keyLight.shadow.camera.bottom = -d;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(palette.rimColor, palette.rimIntensity);
    rimLight.position.set(-7.5, 6.2, -7.2);
    scene.add(rimLight);

    const fillLight = new THREE.DirectionalLight(palette.fillColor, palette.fillIntensity);
    fillLight.position.set(-6.0, 4.0, 6.5);
    scene.add(fillLight);

    // Studio softbox reflections on hardware GPUs (skipped on software WebGL)
    let softboxLeft = null;
    let softboxRight = null;
    if (!isSoftwareGl) {
      RectAreaLightUniformsLib.init();
      softboxLeft = new THREE.RectAreaLight(palette.softboxColor, palette.softboxIntensity, 5.5, 3.2);
      softboxLeft.position.set(-5.8, 4.6, 3.2);
      softboxLeft.lookAt(0, 1.4, 0);
      scene.add(softboxLeft);

      softboxRight = new THREE.RectAreaLight(palette.softboxColor, palette.softboxIntensity * 0.72, 4.5, 2.8);
      softboxRight.position.set(5.4, 5.2, -2.5);
      softboxRight.lookAt(0, 1.4, 0);
      scene.add(softboxRight);
    }

    const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy() || 1);
    const built = buildAshureScene({
      theme: stateRef.current.theme,
      isSoftwareGl,
      maxAnisotropy: maxAniso,
    });
    scene.add(built.root);

    function applyTheme(nextTheme) {
      const p = THEME_PALETTES[nextTheme] || THEME_PALETTES.azure;
      scene.background.setHex(p.bgHex);
      scene.fog.color.setHex(p.bgHex);
      scene.fog.density = p.fogDensity;
      hemiLight.color.setHex(p.hemiSky);
      hemiLight.groundColor.setHex(p.hemiGround);
      hemiLight.intensity = p.hemiIntensity;
      keyLight.color.setHex(p.keyColor);
      keyLight.intensity = p.keyIntensity;
      rimLight.color.setHex(p.rimColor);
      rimLight.intensity = p.rimIntensity;
      fillLight.color.setHex(p.fillColor);
      fillLight.intensity = p.fillIntensity;
      if (softboxLeft) {
        softboxLeft.color.setHex(p.softboxColor);
        softboxLeft.intensity = p.softboxIntensity;
      }
      if (softboxRight) {
        softboxRight.color.setHex(p.softboxColor);
        softboxRight.intensity = p.softboxIntensity * 0.72;
      }
      built.applyTheme(nextTheme);
    }

    sceneApiRef.current = { applyTheme, controls, isSoftwareGl };

    // Pre-warm shaders on GPU devices
    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    // Raycaster strictly targeting layer 1 simplified collision proxies
    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    let lastHoverTime = 0;
    let pointerDownPos = { x: 0, y: 0 };

    const updateMouseNdc = (ev) => {
      const rect = renderer.domElement.getBoundingClientRect();
      _mouseNdc.x = ((ev.clientX - rect.left) / rect.width) * 2 - 1;
      _mouseNdc.y = -((ev.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const onPointerDown = (ev) => {
      pointerDownPos = { x: ev.clientX, y: ev.clientY };
    };

    const onPointerMove = (ev) => {
      const now = performance.now();
      if (now - lastHoverTime < 45) return;
      lastHoverTime = now;
      updateMouseNdc(ev);
      raycaster.setFromCamera(_mouseNdc, camera);
      const hits = raycaster.intersectObjects(built.hitProxies, false);
      const nextId = hits.length > 0 ? hits[0].object.userData.moduleId : null;
      if (nextId !== stateRef.current.hoveredId) {
        stateRef.current.hoveredId = nextId;
        renderer.domElement.style.cursor = nextId ? 'pointer' : 'grab';
        callbacksRef.current.onHoverModule?.(nextId);
      }
    };

    const onPointerUp = (ev) => {
      const dist = Math.hypot(ev.clientX - pointerDownPos.x, ev.clientY - pointerDownPos.y);
      if (dist > 6) return; // Ignore orbit drags
      updateMouseNdc(ev);
      raycaster.setFromCamera(_mouseNdc, camera);
      const hits = raycaster.intersectObjects(built.hitProxies, false);
      if (hits.length > 0) {
        const modId = hits[0].object.userData.moduleId;
        if (modId) {
          callbacksRef.current.onSelectModule?.(modId);
        }
      }
    };

    renderer.domElement.style.cursor = 'grab';
    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);

    // WebGL context loss/restore safety
    const onContextLost = (ev) => {
      ev.preventDefault();
      setWebglFailed(true);
    };
    const onContextRestored = () => {
      setWebglFailed(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored, false);

    // Responsive ResizeObserver
    const handleResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const resizeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    if (resizeObserver) resizeObserver.observe(container);
    window.addEventListener('resize', handleResize);

    // Animation loop with software WebGL afterDraw pacing
    let frameId = 0;
    let disposed = false;
    let lastTime = performance.now();
    let elapsed = 0;

    function afterDraw(cb) {
      const gl = renderer.getContext();
      if (!gl || typeof gl.fenceSync !== 'function') {
        frameId = window.setTimeout(cb, 80);
        return;
      }
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function stepScene(dt) {
      const motionScale = prefersReducedMotion ? 0 : 1;
      elapsed += dt * motionScale;

      // Smooth damped camera preset transitions
      if (stateRef.current.transitionActive) {
        const lambda = prefersReducedMotion ? 16 : 4.6;
        camera.position.x = THREE.MathUtils.damp(camera.position.x, _camGoalPos.x, lambda, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, _camGoalPos.y, lambda, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, _camGoalPos.z, lambda, dt);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, _camGoalTarget.x, lambda, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, _camGoalTarget.y, lambda, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, _camGoalTarget.z, lambda, dt);
        if (
          camera.position.distanceToSquared(_camGoalPos) < 0.002 &&
          controls.target.distanceToSquared(_camGoalTarget) < 0.002
        ) {
          stateRef.current.transitionActive = false;
        }
      }

      // Smooth damped exploded architecture separation
      const targetExplode = stateRef.current.explodeAmount;
      stateRef.current.explodeCurrent = THREE.MathUtils.damp(
        stateRef.current.explodeCurrent,
        targetExplode,
        5.5,
        dt
      );
      const exp = stateRef.current.explodeCurrent;

      // Gentle core hover + halo rotation
      built.heroCore.position.y = 1.55 + Math.sin(elapsed * 0.9) * 0.08 + exp * 0.25;
      built.upperHalo.rotation.z = elapsed * 0.14;
      built.tiltedHalo.rotation.z = -elapsed * 0.21;

      built.coreParts.forEach((part) => {
        part.group.position.x = part.basePos.x + part.explodeDir.x * exp * 0.95;
        part.group.position.y = part.basePos.y + part.explodeDir.y * exp * 0.95;
        part.group.position.z = part.basePos.z + part.explodeDir.z * exp * 0.95;
        if (part.group.userData.jewel) {
          part.group.userData.jewel.rotation.y = elapsed * 0.85;
          part.group.userData.jewel.rotation.x = elapsed * 0.4;
        }
      });

      // Satellite modules & conduit pulse beads
      const activeId = stateRef.current.activePreset;
      const hoveredId = stateRef.current.hoveredId;

      built.modules.forEach((mod) => {
        const isHighlighted = mod.meta.id === activeId || mod.meta.id === hoveredId;
        const bob = Math.sin(elapsed * 1.15 + mod.phase) * 0.055;
        mod.group.position.y = mod.basePos.y + bob + exp * 0.22;

        // Emphasize active/hovered ring and conduit glow
        const targetGlow = isHighlighted ? 1.45 : 0.48;
        mod.housingRingMat.emissiveIntensity = THREE.MathUtils.damp(
          mod.housingRingMat.emissiveIntensity,
          targetGlow,
          7,
          dt
        );
        mod.conduitMat.emissiveIntensity = THREE.MathUtils.damp(
          mod.conduitMat.emissiveIntensity,
          isHighlighted ? 0.95 : 0.22,
          7,
          dt
        );

        // Explode internal sub-parts & gimbal spin
        mod.parts.forEach((part) => {
          if (part.baseY !== undefined) {
            part.obj.position.y = part.baseY + (part.explodeY - part.baseY) * exp;
          }
          if (part.baseX !== undefined) {
            part.obj.position.x = part.baseX + (part.explodeX - part.baseX) * exp;
          }
          if (part.spinAxis) {
            part.obj.rotation[part.spinAxis] += dt * part.spinSpeed * (isHighlighted ? 1.8 : 1) * motionScale;
          }
        });

        // Signal pulse bead sliding along orbital tube curve
        const t = ((elapsed * (isHighlighted ? 0.42 : 0.24) + mod.phase * 0.2) % 1 + 1) % 1;
        mod.curve.getPointAt(t, _beadPos);
        mod.bead.position.copy(_beadPos);
      });

      // Gentle constellation drift (single InstancedMesh update)
      if (motionScale > 0) {
        const seeds = built.instancedSeeds;
        for (let i = 0; i < seeds.length; i += 1) {
          const s = seeds[i];
          const a = s.angle + elapsed * s.speed * 0.35;
          const yy = s.y + Math.sin(elapsed * 0.75 + s.bob) * 0.14;
          _dummy.position.set(Math.cos(a) * s.r, yy, Math.sin(a) * s.r);
          _dummy.rotation.y = elapsed * 0.4 + s.bob;
          _dummy.scale.setScalar(s.scale * (1 + exp * 0.18));
          _dummy.updateMatrix();
          built.instancedNodes.setMatrixAt(i, _dummy.matrix);
        }
        built.instancedNodes.instanceMatrix.needsUpdate = true;
      }

      controls.update();
    }

    function tick() {
      if (disposed) return;
      const now = performance.now();
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;
      stepScene(dt);
      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = window.requestAnimationFrame(tick);
      }
    }

    tick();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      window.removeEventListener('resize', handleResize);
      if (resizeObserver) resizeObserver.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      built.dispose();
      envTarget.dispose();
      renderer.dispose();
      sceneApiRef.current = null;
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  if (webglFailed) {
    return (
      <div className={`ash-3d-fallback ash-3d-fallback--${theme}`} role="img" aria-label="ASHURE 3D mimari önizleme">
        <div className="ash-3d-fallback-grid" />
        <svg viewBox="0 0 240 240" width="220" height="220" fill="none" aria-hidden="true">
          <rect x="42" y="42" width="68" height="68" rx="14" fill="#CBD5E1" fillOpacity="0.92" />
          <rect x="130" y="42" width="68" height="68" rx="14" fill="#0078D4" />
          <rect x="42" y="130" width="68" height="68" rx="14" fill="#0EA5E9" fillOpacity="0.9" />
          <rect x="130" y="130" width="68" height="68" rx="14" fill="#38BDF8" fillOpacity="0.55" stroke="#BAE6FD" strokeWidth="2" />
          <circle cx="120" cy="120" r="106" stroke="#38BDF8" strokeOpacity="0.35" strokeDasharray="6 8" />
        </svg>
      </div>
    );
  }

  return <div ref={mountRef} className="ash-3d-mount" />;
}
