import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { buildOrnament } from './ornaments.js';

/* ==========================================================================
   The 3D scene: one rotating tree, fairy lights, snow, ground, ornaments.
   Ornaments are stored as (a, h): angle around the tree and height 0..1.
   treePoint(a, h) is the single source of truth for where they hang.
   ========================================================================== */

const TAU = Math.PI * 2;
const GOLDEN = 2.399963229728653;

export const TREE = { yBase: 0.95, yTop: 6.35, radius: 2.15 };

/** Radius of the tree's outer surface at normalised height t (0 bottom … 1 tip). */
export const envelope = (t) => TREE.radius * Math.pow(Math.max(0, 1 - t), 0.92);

export function treePoint(a, h) {
  const r = envelope(h) * 0.97 + 0.05;
  return {
    x: Math.cos(a) * r,
    y: TREE.yBase + h * (TREE.yTop - TREE.yBase),
    z: Math.sin(a) * r,
    yaw: Math.PI / 2 - a, // makes the ornament's +Z face outward
  };
}

function mulberry32(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const easeOutBack = (k) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(k - 1, 3) + c1 * Math.pow(k - 1, 2);
};

function radialTexture(stops, size = 128) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  stops.forEach(([o, col]) => g.addColorStop(o, col));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** Greyscale radial gradient for use as an alphaMap (three.js reads the GREEN channel only). */
function radialAlphaTexture(size = 256) {
  const c = document.createElement('canvas');
  c.width = c.height = size;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, '#fff');
  g.addColorStop(0.5, '#e8e8e8');
  g.addColorStop(1, '#000');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  return new THREE.CanvasTexture(c);
}

/* ---------- shaders ---------- */
const LIGHTS_VERT = /* glsl */ `
  attribute float aSize; attribute float aPhase; attribute vec3 aColor;
  uniform float uTime; uniform float uScale;
  varying vec3 vColor; varying float vGlow;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    float tw = 0.72 + 0.28 * sin(uTime * 1.7 + aPhase * 6.2831);
    vGlow = tw; vColor = aColor;
    gl_PointSize = aSize * uScale * (0.9 + 0.25 * tw) / -mv.z;
    gl_Position = projectionMatrix * mv;
  }`;
const LIGHTS_FRAG = /* glsl */ `
  varying vec3 vColor; varying float vGlow;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    float halo = pow(1.0 - d, 2.4);
    float core = smoothstep(0.3, 0.0, d);
    vec3 col = mix(vColor, vec3(1.0, 0.96, 0.86), core * 0.85);
    gl_FragColor = vec4(col, (halo * 0.9 + core) * vGlow);
  }`;

const SNOW_VERT = /* glsl */ `
  attribute float aSeed; attribute float aSize;
  uniform float uTime; uniform float uScale; uniform float uHeight;
  varying float vA;
  void main() {
    float speed = 0.35 + aSeed * 0.55;
    float y = mod(position.y - uTime * speed, uHeight);
    vec3 p = vec3(position.x + sin(uTime * 0.4 + aSeed * 20.0) * 0.35, y, position.z + cos(uTime * 0.3 + aSeed * 13.0) * 0.25);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = aSize * uScale / -mv.z;
    vA = 0.4 + 0.6 * aSeed;
    gl_Position = projectionMatrix * mv;
  }`;
const SNOW_FRAG = /* glsl */ `
  varying float vA;
  void main() {
    float d = length(gl_PointCoord - 0.5) * 2.0;
    if (d > 1.0) discard;
    gl_FragColor = vec4(1.0, 1.0, 1.0, smoothstep(1.0, 0.25, d) * vA);
  }`;

const BURST_VERT = /* glsl */ `
  attribute vec3 aDir; attribute float aSize; attribute float aSeed;
  uniform float uProgress; uniform float uScale;
  varying float vA; varying float vSeed;
  void main() {
    float k = uProgress * (0.55 + aSeed * 0.6);
    vec3 p = position + aDir * k * 1.1 + vec3(0.0, -uProgress * uProgress * 0.35, 0.0);
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vA = 1.0 - uProgress; vSeed = aSeed;
    gl_PointSize = aSize * uScale * (1.0 - uProgress * 0.6) / -mv.z;
    gl_Position = projectionMatrix * mv;
  }`;
const BURST_FRAG = /* glsl */ `
  varying float vA; varying float vSeed;
  void main() {
    vec2 p = gl_PointCoord - 0.5;
    float d = length(p) * 2.0;
    if (d > 1.0) discard;
    float arms = max(0.0, 1.0 - abs(p.x) * 9.0) * max(0.0, 1.0 - abs(p.y) * 2.2) + max(0.0, 1.0 - abs(p.y) * 9.0) * max(0.0, 1.0 - abs(p.x) * 2.2);
    float core = smoothstep(0.5, 0.0, d);
    vec3 col = mix(vec3(1.0, 0.78, 0.25), vec3(1.0, 0.97, 0.88), step(0.5, vSeed));
    gl_FragColor = vec4(col, (core + arms * 0.9) * vA);
  }`;

/* ==========================================================================
   createScene
   ========================================================================== */
export function createScene(container, opts = {}) {
  const reduced = !!opts.reducedMotion;
  const isMobile = window.matchMedia('(pointer: coarse)').matches || Math.min(window.innerWidth, window.innerHeight) < 600;

  /* ----- renderer ----- */
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobile ? 2 : 2));
  renderer.setClearColor(0x000000, 0);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  const canvas = renderer.domElement;
  container.appendChild(canvas);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.62;

  const camera = new THREE.PerspectiveCamera(36, 1, 0.1, 80);
  const TARGET_Y = 3.15;
  const controls = new OrbitControls(camera, canvas);
  controls.enablePan = false;
  controls.enableDamping = true;
  controls.dampingFactor = 0.06;
  controls.rotateSpeed = 0.55;
  controls.zoomSpeed = 0.7;
  controls.minPolarAngle = 1.0;
  controls.maxPolarAngle = 1.62;
  controls.target.set(0, TARGET_Y, 0);

  /* ----- lights ----- */
  scene.add(new THREE.HemisphereLight(0xbcd2ff, 0x1a2a52, 0.7));
  const key = new THREE.DirectionalLight(0xfff0dc, 2.1);
  key.position.set(5, 8, 7);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0x6f9dff, 1.3);
  rim.position.set(-6, 4, -6);
  scene.add(rim);
  const warm = new THREE.PointLight(0xffc27a, 26, 11, 2);
  warm.position.set(0, 2.6, 4.6);
  scene.add(warm);

  /* ----- tree ----- */
  const treeGroup = new THREE.Group();
  scene.add(treeGroup);

  const rng = mulberry32(20261225);

  // trunk
  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.2, 0.34, 1.6, 18),
    new THREE.MeshStandardMaterial({ color: 0x4a2e1c, roughness: 0.95 }),
  );
  trunk.position.y = 0.8;
  treeGroup.add(trunk);

  // dark inner core to fill gaps between boughs
  const corePts = [];
  for (let k = 0; k <= 24; k++) {
    const t = -0.04 + (k / 24) * 1.04;
    corePts.push(new THREE.Vector2(Math.max(0.001, envelope(Math.min(1, t)) * 0.66), TREE.yBase + t * (TREE.yTop - TREE.yBase)));
  }
  const core = new THREE.Mesh(
    new THREE.LatheGeometry(corePts, 40),
    new THREE.MeshStandardMaterial({ color: 0x0b2418, roughness: 1, side: THREE.DoubleSide }),
  );
  treeGroup.add(core);

  // boughs (instanced)
  const BRANCHES = isMobile ? 2300 : 3600;
  const cone = new THREE.ConeGeometry(0.5, 1, 6, 1, true);
  cone.translate(0, 0.5, 0); // base at y=0, tip at y=1
  {
    const pos = cone.attributes.position;
    const root = new THREE.Color('#0a2c1a');
    const tip = new THREE.Color('#3a9a58');
    const c = new THREE.Color();
    const arr = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      c.copy(root).lerp(tip, Math.pow(Math.min(1, Math.max(0, pos.getY(i))), 0.85));
      arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b;
    }
    cone.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  }
  const boughs = new THREE.InstancedMesh(
    cone,
    new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.92, metalness: 0 }),
    BRANCHES,
  );
  {
    const m = new THREE.Matrix4();
    const col = new THREE.Color();
    const dir = new THREE.Vector3();
    const xAx = new THREE.Vector3();
    const zAx = new THREE.Vector3();
    const tangent = new THREE.Vector3();
    const range = TREE.yTop - TREE.yBase;
    for (let i = 0; i < BRANCHES; i++) {
      const u = ((i + rng()) / BRANCHES) * 0.997;
      const t = 1 - Math.sqrt(1 - u);
      const a = i * GOLDEN + (rng() - 0.5) * 0.5;
      const tier = 0.93 + 0.07 * (0.5 + 0.5 * Math.cos(t * TAU * 6.5));
      const tipR = envelope(t) * tier * (0.95 + 0.08 * rng());
      const tipY = TREE.yBase + t * range + (rng() - 0.5) * 0.16;
      const droop = (0.28 + 0.5 * (1 - t)) * (0.7 + 0.6 * rng());
      const rootR = 0.1 + 0.2 * rng();
      const rootY = Math.min(TREE.yTop + 0.25, tipY + droop);
      const aTip = a + (rng() - 0.5) * 0.22;

      dir.set(tipR * Math.cos(aTip) - rootR * Math.cos(a), tipY - rootY, tipR * Math.sin(aTip) - rootR * Math.sin(a));
      const L = dir.length();
      dir.divideScalar(L);

      tangent.set(-Math.sin(a), 0, Math.cos(a));
      xAx.copy(tangent).addScaledVector(dir, -tangent.dot(dir)).normalize();
      zAx.crossVectors(xAx, dir).normalize();

      const w = (0.3 + 0.16 * L) * (0.6 + 0.55 * rng());
      xAx.multiplyScalar(w);
      zAx.multiplyScalar(w * 0.42);
      m.makeBasis(xAx, dir.clone().multiplyScalar(L), zAx);
      m.setPosition(rootR * Math.cos(a), rootY, rootR * Math.sin(a));
      boughs.setMatrixAt(i, m);

      const b = 0.72 + 0.5 * rng() + 0.14 * t;
      col.setRGB(b * (0.92 + 0.08 * rng()), b, b * (0.88 + 0.12 * rng()));
      boughs.setColorAt(i, col);
    }
    boughs.instanceMatrix.needsUpdate = true;
    boughs.instanceColor.needsUpdate = true;
  }
  boughs.frustumCulled = false;
  treeGroup.add(boughs);

  // invisible picking surface that matches treePoint()
  const proxyPts = [];
  for (let k = 0; k <= 32; k++) {
    const t = k / 32;
    proxyPts.push(new THREE.Vector2(Math.max(0.001, envelope(t) * 0.97 + 0.05), TREE.yBase + t * (TREE.yTop - TREE.yBase)));
  }
  const proxy = new THREE.Mesh(new THREE.LatheGeometry(proxyPts, 48), new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, visible: false }));
  treeGroup.add(proxy);

  // star topper
  const topper = new THREE.Group();
  topper.position.y = TREE.yTop + 0.28;
  {
    const shape = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const rad = i % 2 ? 0.17 : 0.4;
      const ang = Math.PI / 2 + (i * Math.PI) / 5;
      if (i) shape.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad); else shape.moveTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
    }
    shape.closePath();
    const sg = new THREE.ExtrudeGeometry(shape, { depth: 0.06, bevelEnabled: true, bevelThickness: 0.1, bevelSize: 0.05, bevelSegments: 2 });
    sg.translate(0, 0, -0.03);
    const star = new THREE.Mesh(sg, new THREE.MeshStandardMaterial({ color: 0xfbad18, emissive: 0xffa520, emissiveIntensity: 1.05, metalness: 0.7, roughness: 0.25 }));
    topper.add(star);
    const glowTex = radialTexture([[0, 'rgba(255,214,120,1)'], [0.25, 'rgba(255,190,70,0.55)'], [1, 'rgba(255,170,40,0)']], 128);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.9 }));
    glow.scale.setScalar(3.4);
    glow.name = 'glow';
    topper.add(glow);
    const topLight = new THREE.PointLight(0xffc766, 5, 5, 2);
    topLight.position.y = 0.2;
    topper.add(topLight);
  }
  treeGroup.add(topper);

  // fairy lights
  const lightsMat = new THREE.ShaderMaterial({
    vertexShader: LIGHTS_VERT,
    fragmentShader: LIGHTS_FRAG,
    uniforms: { uTime: { value: 0 }, uScale: { value: 600 } },
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  {
    const N = isMobile ? 260 : 420;
    const pos = new Float32Array(N * 3);
    const size = new Float32Array(N);
    const phase = new Float32Array(N);
    const colr = new Float32Array(N * 3);
    const palette = [new THREE.Color('#ffd58a'), new THREE.Color('#ffe9b8'), new THREE.Color('#ffb84d'), new THREE.Color('#ffd58a')];
    for (let i = 0; i < N; i++) {
      const u = i / (N - 1);
      const t = 0.035 + u * 0.92;
      const ang = u * TAU * 9.5 + rng() * 0.1;
      const r = envelope(t) * (0.99 + 0.04 * rng()) + 0.03;
      pos[i * 3] = Math.cos(ang) * r;
      pos[i * 3 + 1] = TREE.yBase + t * (TREE.yTop - TREE.yBase) + Math.sin(ang * 2.0) * 0.04;
      pos[i * 3 + 2] = Math.sin(ang) * r;
      size[i] = 0.13 + rng() * 0.09;
      phase[i] = rng();
      const c = palette[i % palette.length];
      colr[i * 3] = c.r; colr[i * 3 + 1] = c.g; colr[i * 3 + 2] = c.b;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    g.setAttribute('aColor', new THREE.BufferAttribute(colr, 3));
    const pts = new THREE.Points(g, lightsMat);
    pts.frustumCulled = false;
    treeGroup.add(pts);
  }

  // gifts at the foot of the tree
  {
    const specs = [
      ['#c1272d', 2.45, 0.6, 1.9], ['#143980', 2.7, 1.65, 2.3], ['#fbad18', 2.55, 2.7, 1.7],
      ['#1e8a55', 2.75, 3.75, 2.1], ['#d6dce8', 2.5, 4.7, 1.8], ['#c1272d', 2.8, 5.6, 2.2],
    ];
    for (const [color, radius, ang, s] of specs) {
      const gift = buildOrnament('gift', color, { loop: false });
      gift.scale.setScalar(s);
      gift.position.set(Math.cos(ang) * radius, 0.33 * s, Math.sin(ang) * radius);
      gift.rotation.y = rng() * TAU;
      treeGroup.add(gift);
    }
  }

  /* ----- ground (static, does not rotate) ----- */
  const groundTex = radialAlphaTexture(256);
  const ground = new THREE.Mesh(
    new THREE.CircleGeometry(6.4, 72),
    new THREE.MeshStandardMaterial({ color: 0xe6efff, roughness: 1, metalness: 0, alphaMap: groundTex, transparent: true, depthWrite: false }),
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = 0.002;
  ground.renderOrder = 0;
  scene.add(ground);

  const shadowTex = radialTexture([[0, 'rgba(6,16,46,0.7)'], [0.6, 'rgba(6,16,46,0.28)'], [1, 'rgba(6,16,46,0)']], 128);
  const shadow = new THREE.Mesh(
    new THREE.PlaneGeometry(6.2, 6.2),
    new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.012;
  shadow.renderOrder = 1;
  scene.add(shadow);

  /* ----- snow ----- */
  const SNOW_H = 11;
  const snowMat = new THREE.ShaderMaterial({
    vertexShader: SNOW_VERT,
    fragmentShader: SNOW_FRAG,
    uniforms: { uTime: { value: 0 }, uScale: { value: 600 }, uHeight: { value: SNOW_H } },
    transparent: true,
    depthWrite: false,
  });
  {
    const N = isMobile ? 380 : 700;
    const pos = new Float32Array(N * 3);
    const seed = new Float32Array(N);
    const size = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      pos[i * 3] = (rng() - 0.5) * 17;
      pos[i * 3 + 1] = rng() * SNOW_H;
      pos[i * 3 + 2] = (rng() - 0.5) * 14;
      seed[i] = rng();
      size[i] = 0.035 + rng() * 0.06;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    const snow = new THREE.Points(g, snowMat);
    snow.frustumCulled = false;
    snow.renderOrder = 3;
    scene.add(snow);
  }

  /* ----- ornaments ----- */
  const entries = new Map(); // id -> entry
  const hitMeshes = [];
  const hitGeo = new THREE.SphereGeometry(0.3, 10, 8);
  const hitMat = new THREE.MeshBasicMaterial({ visible: false });
  const glowTexSmall = radialTexture([[0, 'rgba(255,220,140,1)'], [0.4, 'rgba(251,173,24,0.45)'], [1, 'rgba(251,173,24,0)']], 64);

  let clock = 0;

  function placeHolder(holder, a, h) {
    const p = treePoint(a, h);
    holder.position.set(p.x, p.y, p.z);
    holder.rotation.y = p.yaw;
  }

  function addOrnament(o, { animate = false, delay = 0, burst = false } = {}) {
    if (entries.has(o.id)) return;
    const holder = new THREE.Group();
    const swing = new THREE.Group();
    holder.add(swing);
    swing.add(buildOrnament(o.type, o.color));
    const hit = new THREE.Mesh(hitGeo, hitMat);
    hit.position.y = -0.2;
    hit.userData.ornamentId = o.id;
    swing.add(hit);
    placeHolder(holder, o.a, o.h);
    const entry = {
      id: o.id, data: o, holder, swing, hit,
      phase: rng() * TAU,
      born: animate && !reduced ? clock + delay : null,
      burst, burstDone: !burst,
      focus: false, scale: 1,
    };
    if (entry.born !== null) holder.scale.setScalar(0.0001);
    treeGroup.add(holder);
    hitMeshes.push(hit);
    entries.set(o.id, entry);
  }

  function removeOrnament(id) {
    const e = entries.get(id);
    if (!e) return;
    treeGroup.remove(e.holder);
    const i = hitMeshes.indexOf(e.hit);
    if (i >= 0) hitMeshes.splice(i, 1);
    entries.delete(id);
  }

  function clearOrnaments() {
    [...entries.keys()].forEach(removeOrnament);
  }

  function setFocus(id) {
    entries.forEach((e) => { e.focus = e.id === id; });
  }

  /* ----- placement ghost ----- */
  let ghost = null;
  function disposeGhost() {
    if (!ghost) return;
    treeGroup.remove(ghost.holder);
    ghost.model.userData.dispose?.();
    ghost.glow.material.dispose();
    ghost = null;
  }
  function setGhost(spec) {
    if (!spec) { disposeGhost(); return; }
    const key = `${spec.type}|${spec.color}`;
    if (!ghost || ghost.key !== key) {
      disposeGhost();
      const holder = new THREE.Group();
      const swing = new THREE.Group();
      holder.add(swing);
      const model = buildOrnament(spec.type, spec.color, { ghost: true });
      swing.add(model);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexSmall, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.9 }));
      glow.scale.setScalar(0.8);
      glow.position.set(0, -0.12, 0.05);
      holder.add(glow);
      treeGroup.add(holder);
      ghost = { key, holder, swing, model, glow, born: clock };
    }
    placeHolder(ghost.holder, spec.a, spec.h);
  }

  /* ----- sparkle burst ----- */
  const bursts = [];
  function burstAt(a, h) {
    if (reduced) return;
    const p = treePoint(a, h);
    const N = 26;
    const dir = new Float32Array(N * 3);
    const size = new Float32Array(N);
    const seed = new Float32Array(N);
    const pos = new Float32Array(N * 3);
    for (let i = 0; i < N; i++) {
      const th = rng() * TAU;
      const ph = Math.acos(2 * rng() - 1);
      dir[i * 3] = Math.sin(ph) * Math.cos(th);
      dir[i * 3 + 1] = Math.sin(ph) * Math.sin(th);
      dir[i * 3 + 2] = Math.cos(ph);
      size[i] = 0.1 + rng() * 0.16;
      seed[i] = rng();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aDir', new THREE.BufferAttribute(dir, 3));
    g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
    const m = new THREE.ShaderMaterial({
      vertexShader: BURST_VERT,
      fragmentShader: BURST_FRAG,
      uniforms: { uProgress: { value: 0 }, uScale: { value: lightsMat.uniforms.uScale.value } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const pts = new THREE.Points(g, m);
    pts.position.set(p.x, p.y - 0.2, p.z);
    pts.frustumCulled = false;
    pts.renderOrder = 4;
    treeGroup.add(pts);
    bursts.push({ pts, g, m, start: clock });
  }

  /* ----- picking ----- */
  const ray = new THREE.Raycaster();
  const ndc = new THREE.Vector2();
  function setRay(cx, cy) {
    const r = canvas.getBoundingClientRect();
    ndc.set(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ndc, camera);
  }

  function pickTree(cx, cy) {
    setRay(cx, cy);
    const hit = ray.intersectObject(proxy, false)[0];
    if (!hit) return null;
    const p = treeGroup.worldToLocal(hit.point.clone());
    const a = ((Math.atan2(p.z, p.x) % TAU) + TAU) % TAU;
    const h = (p.y - TREE.yBase) / (TREE.yTop - TREE.yBase);
    return { a, h: Math.min(0.94, Math.max(0.06, h)) };
  }

  function pickOrnament(cx, cy) {
    if (!hitMeshes.length) return null;
    setRay(cx, cy);
    const hit = ray.intersectObjects(hitMeshes, false)[0];
    if (!hit) return null;
    const surf = ray.intersectObject(proxy, false)[0];
    if (surf && hit.distance > surf.distance + 0.4) return null; // hidden behind the tree
    return hit.object.userData.ornamentId || null;
  }

  /** Screen position (px) of an ornament, or null. */
  function screenPosition(id) {
    const e = entries.get(id);
    if (!e) return null;
    const v = new THREE.Vector3();
    e.holder.getWorldPosition(v);
    v.project(camera);
    const r = canvas.getBoundingClientRect();
    return { x: r.left + ((v.x + 1) / 2) * r.width, y: r.top + ((1 - v.y) / 2) * r.height };
  }

  /* ----- camera fit / resize ----- */
  let baseDist = 12;
  let zoomFactor = 1;
  let insetTarget = 0;
  let insetCur = 0;
  let width = 1;
  let height = 1;

  function resize() {
    width = Math.max(1, container.clientWidth);
    height = Math.max(1, container.clientHeight);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    const tanHalf = Math.tan((camera.fov * Math.PI) / 360);
    const distV = 5.5 / tanHalf;
    const distH = 3.9 / (tanHalf * camera.aspect);
    baseDist = Math.max(distV, distH);
    controls.minDistance = baseDist * 0.5;
    controls.maxDistance = baseDist * 1.35;
    const dir = camera.position.clone().sub(controls.target);
    if (dir.lengthSq() < 1e-4) dir.set(0, 1.2, 10);
    dir.setLength(baseDist * zoomFactor);
    camera.position.copy(controls.target).add(dir);
    camera.updateProjectionMatrix();
    const scale = renderer.domElement.height / (2 * tanHalf);
    lightsMat.uniforms.uScale.value = scale;
    snowMat.uniforms.uScale.value = scale;
    bursts.forEach((b) => { b.m.uniforms.uScale.value = scale; });
  }
  camera.position.set(0, TARGET_Y + 1.3, 12);
  controls.update();
  const ro = new ResizeObserver(resize);
  ro.observe(container);
  resize();

  controls.addEventListener('change', () => {
    zoomFactor = camera.position.distanceTo(controls.target) / baseDist;
  });

  /* ----- interaction state ----- */
  let userActive = false;
  let resumeAt = 0;
  let autoRotate = !reduced;
  let focusTarget = null;
  const SPEED = 0.13; // rad/s  ≈ 48 s per turn

  controls.addEventListener('start', () => { userActive = true; focusTarget = null; });
  controls.addEventListener('end', () => { userActive = false; resumeAt = performance.now() + 3000; });

  function azimuth() {
    return Math.atan2(camera.position.x - controls.target.x, camera.position.z - controls.target.z);
  }

  /** Turn the tree so the given ornament angle faces the camera. */
  function focusAngle(a) {
    focusTarget = a - Math.PI / 2 + azimuth();
  }

  /** The ornament angle (a) that currently faces the camera. */
  function facingAngle() {
    const a = treeGroup.rotation.y + Math.PI / 2 - azimuth();
    return ((a % TAU) + TAU) % TAU;
  }

  function nudgeYaw(delta) {
    focusTarget = null;
    treeGroup.rotation.y += delta;
    resumeAt = performance.now() + 3000;
  }

  /* ----- frame loop ----- */
  let last = performance.now();
  let firstFrame = false;
  const onFirstFrame = [];

  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    clock += dt;

    // auto-rotate / focus
    if (focusTarget !== null) {
      let d = focusTarget - treeGroup.rotation.y;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      if (Math.abs(d) < 0.004) { treeGroup.rotation.y = focusTarget; focusTarget = null; resumeAt = now + 3500; }
      else treeGroup.rotation.y += d * Math.min(1, dt * 4.5);
    } else if (autoRotate && !userActive && now > resumeAt) {
      treeGroup.rotation.y += SPEED * dt;
    }

    // shader time
    const t = reduced ? 0 : clock;
    lightsMat.uniforms.uTime.value = reduced ? 1.3 : clock;
    snowMat.uniforms.uTime.value = t;

    // topper pulse
    const glow = topper.getObjectByName('glow');
    if (glow) glow.material.opacity = 0.78 + 0.18 * Math.sin(clock * 2.1);

    // ornaments
    entries.forEach((e) => {
      let s = 1;
      if (e.born !== null) {
        const k = (clock - e.born) / 0.9;
        if (k < 0) s = 0.0001;
        else {
          if (!e.burstDone) { e.burstDone = true; burstAt(e.data.a, e.data.h); }
          s = k >= 1 ? 1 : Math.max(0.0001, easeOutBack(k));
          if (k >= 1) e.born = null;
        }
      }
      const target = e.focus ? 1.3 : 1;
      e.scale += (target - e.scale) * Math.min(1, dt * 8);
      e.holder.scale.setScalar(s * e.scale);
      if (!reduced) {
        const sw = Math.sin(clock * 1.15 + e.phase);
        e.swing.rotation.z = sw * 0.05;
        e.swing.rotation.x = Math.sin(clock * 0.9 + e.phase * 1.7) * 0.03;
      }
    });

    // ghost
    if (ghost) {
      const k = Math.min(1, (clock - ghost.born) / 0.4);
      ghost.holder.scale.setScalar(Math.max(0.0001, easeOutBack(k)));
      if (!reduced) {
        ghost.swing.position.y = Math.sin(clock * 3) * 0.015;
        ghost.glow.material.opacity = 0.65 + 0.3 * Math.sin(clock * 4);
      }
    }

    // bursts
    for (let i = bursts.length - 1; i >= 0; i--) {
      const b = bursts[i];
      const p = (clock - b.start) / 1.15;
      if (p >= 1) {
        treeGroup.remove(b.pts);
        b.g.dispose();
        b.m.dispose();
        bursts.splice(i, 1);
      } else {
        b.m.uniforms.uProgress.value = p;
      }
    }

    // bottom inset (keeps the tree clear of the open sheet)
    if (Math.abs(insetTarget - insetCur) > 0.25) {
      insetCur += (insetTarget - insetCur) * Math.min(1, dt * 7);
      if (insetCur < 0.5 && insetTarget === 0) { camera.clearViewOffset(); insetCur = 0; }
      else camera.setViewOffset(width, height, 0, insetCur / 2, width, height);
    }

    controls.update();
    renderer.render(scene, camera);

    if (!firstFrame) {
      firstFrame = true;
      onFirstFrame.forEach((fn) => fn());
    }
  }
  let frameFailed = false;
  renderer.setAnimationLoop((now) => {
    try {
      frame(now);
    } catch (err) {
      if (!frameFailed) { frameFailed = true; console.error('Render loop error:', err); }
      if (!firstFrame) { firstFrame = true; onFirstFrame.forEach((fn) => fn()); } // never trap the splash screen
    }
  });

  return {
    canvas,
    renderer,
    addOrnament,
    removeOrnament,
    clearOrnaments,
    setFocus,
    setGhost,
    pickTree,
    pickOrnament,
    screenPosition,
    focusAngle,
    facingAngle,
    nudgeYaw,
    setAutoRotate(v) { autoRotate = !!v && !reduced; },
    setInset(px) { insetTarget = Math.max(0, px); if (insetCur === 0 && insetTarget > 0) insetCur = 0.3; },
    zoomBy(f) {
      const d = camera.position.distanceTo(controls.target) * f;
      const dd = Math.min(controls.maxDistance, Math.max(controls.minDistance, d));
      camera.position.sub(controls.target).setLength(dd).add(controls.target);
      zoomFactor = dd / baseDist;
    },
    hasOrnament: (id) => entries.has(id),
    ornamentCount: () => entries.size,
    onFirstFrame(fn) { if (firstFrame) fn(); else onFirstFrame.push(fn); },
    dispose() {
      renderer.setAnimationLoop(null);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
    },
  };
}
