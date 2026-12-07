import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

/* ==========================================================================
   Ornament catalogue + procedural 3D models.
   Every model hangs from its origin (0,0,0) and faces +Z.
   Geometries and materials are cached and shared, so hundreds of ornaments are cheap.
   ========================================================================== */

export const PALETTE = [
  { hex: '#c1272d', label: 'Red' },
  { hex: '#fbad18', label: 'School gold' },
  { hex: '#d6dce8', label: 'Silver' },
  { hex: '#1e8a55', label: 'Emerald' },
  { hex: '#143980', label: 'School blue' },
  { hex: '#e0507f', label: 'Rose' },
  { hex: '#7fb5ff', label: 'Ice blue' },
];

export const TYPES = [
  { id: 'bauble',    label: 'Bauble',     colorable: true,  defaultColor: '#c1272d' },
  { id: 'star',      label: 'Star',       colorable: true,  defaultColor: '#fbad18' },
  { id: 'candycane', label: 'Candy cane', colorable: false, defaultColor: '#c1272d' },
  { id: 'gift',      label: 'Gift',       colorable: true,  defaultColor: '#143980' },
  { id: 'bell',      label: 'Bell',       colorable: true,  defaultColor: '#fbad18' },
  { id: 'snowflake', label: 'Snowflake',  colorable: false, defaultColor: '#ffffff' },
  { id: 'bow',       label: 'Bow',        colorable: true,  defaultColor: '#c1272d' },
  { id: 'heart',     label: 'Heart',      colorable: true,  defaultColor: '#e0507f' },
];

export const typeInfo = (id) => TYPES.find((t) => t.id === id) || TYPES[0];

/* ---------- caches ---------- */
const geoCache = new Map();
const matCache = new Map();
const geo = (key, make) => {
  let g = geoCache.get(key);
  if (!g) { g = make(); geoCache.set(key, g); }
  return g;
};
const mat = (key, make) => {
  let m = matCache.get(key);
  if (!m) { m = make(); matCache.set(key, m); }
  return m;
};

const goldMat = () => mat('gold', () => new THREE.MeshPhysicalMaterial({ color: 0xfbad18, metalness: 1, roughness: 0.24, clearcoat: 0.3 }));
const loopGeo = () => geo('loop', () => new THREE.TorusGeometry(0.036, 0.009, 8, 20));

function addLoop(group, y) {
  const m = new THREE.Mesh(loopGeo(), goldMat());
  m.position.y = y;
  group.add(m);
}

/* ---------- shapes ---------- */
function starShape(R, r, n = 5) {
  const s = new THREE.Shape();
  for (let i = 0; i < n * 2; i++) {
    const rad = i % 2 ? r : R;
    const ang = Math.PI / 2 + (i * Math.PI) / n;
    const x = Math.cos(ang) * rad;
    const y = Math.sin(ang) * rad;
    if (i) s.lineTo(x, y); else s.moveTo(x, y);
  }
  s.closePath();
  return s;
}

function heartShape() {
  const s = new THREE.Shape();
  s.moveTo(0.25, 0.25);
  s.bezierCurveTo(0.25, 0.25, 0.2, 0, 0, 0);
  s.bezierCurveTo(-0.3, 0, -0.3, 0.35, -0.3, 0.35);
  s.bezierCurveTo(-0.3, 0.55, -0.1, 0.77, 0.25, 0.95);
  s.bezierCurveTo(0.6, 0.77, 0.8, 0.55, 0.8, 0.35);
  s.bezierCurveTo(0.8, 0.35, 0.8, 0, 0.5, 0);
  s.bezierCurveTo(0.35, 0, 0.25, 0.25, 0.25, 0.25);
  return s;
}

/* ---------- builders ---------- */
const BUILDERS = {
  bauble(color) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(
      geo('bauble.body', () => new THREE.SphereGeometry(0.2, 40, 28)),
      mat('bauble:' + color, () => new THREE.MeshPhysicalMaterial({ color, metalness: 0.4, roughness: 0.16, clearcoat: 1, clearcoatRoughness: 0.05 })),
    );
    body.position.y = -0.25;
    const cap = new THREE.Mesh(geo('bauble.cap', () => new THREE.CylinderGeometry(0.062, 0.074, 0.07, 20)), goldMat());
    cap.position.y = -0.043;
    g.add(body, cap);
    return { group: g, loopY: 0.02 };
  },

  star(color) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(
      geo('star.body', () => {
        const e = new THREE.ExtrudeGeometry(starShape(0.25, 0.11), { depth: 0.04, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.02, bevelSegments: 2 });
        e.translate(0, 0, -0.02);
        return e;
      }),
      mat('star:' + color, () => new THREE.MeshPhysicalMaterial({ color, metalness: 0.75, roughness: 0.24, emissive: color, emissiveIntensity: 0.22, clearcoat: 0.5 })),
    );
    body.position.y = -0.235;
    g.add(body);
    return { group: g, loopY: 0.022 };
  },

  candycane() {
    const g = new THREE.Group();
    const body = new THREE.Mesh(
      geo('cane.body', () => {
        const pts = [new THREE.Vector3(0, -0.55, 0), new THREE.Vector3(0, -0.32, 0), new THREE.Vector3(0, -0.12, 0)];
        for (let i = 1; i <= 10; i++) {
          const th = Math.PI - (i / 10) * Math.PI;
          pts.push(new THREE.Vector3(0.1 + 0.1 * Math.cos(th), -0.12 + 0.1 * Math.sin(th), 0));
        }
        pts.push(new THREE.Vector3(0.2, -0.2, 0));
        const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
        const tubular = 72;
        const radial = 12;
        const t = new THREE.TubeGeometry(curve, tubular, 0.036, radial, false);
        const red = new THREE.Color('#c8202a');
        const white = new THREE.Color('#fbf7f3');
        const colors = new Float32Array(t.attributes.position.count * 3);
        for (let i = 0; i <= tubular; i++) {
          for (let j = 0; j <= radial; j++) {
            const stripe = Math.floor(i * 0.5 + (j / radial) * 2.2) % 2;
            const c = stripe ? red : white;
            const idx = (i * (radial + 1) + j) * 3;
            colors[idx] = c.r; colors[idx + 1] = c.g; colors[idx + 2] = c.b;
          }
        }
        t.setAttribute('color', new THREE.BufferAttribute(colors, 3));
        t.translate(0, 0.03, 0);
        return t;
      }),
      mat('cane', () => new THREE.MeshPhysicalMaterial({ vertexColors: true, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.1 })),
    );
    g.add(body);
    return { group: g, loopY: null };
  },

  gift(color) {
    const g = new THREE.Group();
    const light = ['#fbad18', '#d6dce8', '#7fb5ff', '#ffffff'].includes(color.toLowerCase());
    const ribbonColor = light ? '#c1272d' : '#fbad18';
    const body = new THREE.Mesh(
      geo('gift.body', () => {
        const a = new THREE.BoxGeometry(0.3, 0.26, 0.3).translate(0, -0.2, 0);
        const b = new THREE.BoxGeometry(0.33, 0.07, 0.33).translate(0, -0.105, 0);
        return mergeGeometries([a, b]);
      }),
      mat('gift:' + color, () => new THREE.MeshStandardMaterial({ color, roughness: 0.42, metalness: 0.12 })),
    );
    const ribbon = new THREE.Mesh(
      geo('gift.ribbon', () => {
        const parts = [
          new THREE.BoxGeometry(0.07, 0.268, 0.308).translate(0, -0.2, 0),
          new THREE.BoxGeometry(0.308, 0.268, 0.07).translate(0, -0.2, 0),
          new THREE.BoxGeometry(0.07, 0.074, 0.338).translate(0, -0.105, 0),
          new THREE.BoxGeometry(0.338, 0.074, 0.07).translate(0, -0.105, 0),
          new THREE.SphereGeometry(0.055, 14, 10).scale(1.5, 0.7, 0.7).rotateZ(0.5).translate(-0.065, -0.058, 0),
          new THREE.SphereGeometry(0.055, 14, 10).scale(1.5, 0.7, 0.7).rotateZ(-0.5).translate(0.065, -0.058, 0),
        ];
        return mergeGeometries(parts);
      }),
      mat('ribbon:' + ribbonColor, () => new THREE.MeshPhysicalMaterial({ color: ribbonColor, roughness: 0.35, metalness: ribbonColor === '#fbad18' ? 0.7 : 0.1, sheen: 1, sheenColor: new THREE.Color('#ffffff') })),
    );
    g.add(body, ribbon);
    return { group: g, loopY: 0.02 };
  },

  bell(color) {
    const g = new THREE.Group();
    const shell = new THREE.Mesh(
      geo('bell.shell', () => {
        const prof = [[0.0, 0.0], [0.035, -0.005], [0.07, -0.03], [0.105, -0.08], [0.13, -0.15], [0.15, -0.22], [0.178, -0.275], [0.205, -0.31], [0.212, -0.322], [0.19, -0.327], [0.0, -0.3]]
          .map(([x, y]) => new THREE.Vector2(x, y));
        return new THREE.LatheGeometry(prof, 32);
      }),
      mat('bell:' + color, () => new THREE.MeshPhysicalMaterial({ color, metalness: 1, roughness: 0.2, clearcoat: 0.35, side: THREE.DoubleSide })),
    );
    const clapper = new THREE.Mesh(
      geo('bell.clapper', () => new THREE.SphereGeometry(0.045, 16, 12)),
      mat('bell.clapper', () => new THREE.MeshPhysicalMaterial({ color: 0xb26a1a, metalness: 1, roughness: 0.3 })),
    );
    clapper.position.y = -0.325;
    g.add(shell, clapper);
    return { group: g, loopY: 0.02 };
  },

  snowflake() {
    const g = new THREE.Group();
    const flake = new THREE.Mesh(
      geo('flake', () => {
        const parts = [];
        const hex = new THREE.CylinderGeometry(0.034, 0.034, 0.014, 6).rotateX(Math.PI / 2);
        parts.push(hex);
        for (let k = 0; k < 6; k++) {
          const rot = (k * Math.PI) / 3;
          const arm = [];
          arm.push(new THREE.BoxGeometry(0.018, 0.25, 0.014).translate(0, 0.125, 0));
          for (const [y, len] of [[0.17, 0.09], [0.1, 0.06]]) {
            for (const s of [-1, 1]) {
              const ang = s * 0.9;
              arm.push(new THREE.BoxGeometry(0.013, len, 0.012)
                .translate(0, len / 2, 0)
                .rotateZ(-ang)
                .translate(0, y, 0));
            }
          }
          for (const part of arm) parts.push(part.rotateZ(rot));
        }
        return mergeGeometries(parts);
      }),
      mat('flake', () => new THREE.MeshStandardMaterial({ color: 0xf4faff, emissive: 0xaed8ff, emissiveIntensity: 0.6, roughness: 0.3, metalness: 0.1 })),
    );
    flake.position.y = -0.27;
    g.add(flake);
    return { group: g, loopY: 0.022 };
  },

  bow(color) {
    const g = new THREE.Group();
    const bow = new THREE.Mesh(
      geo('bow.body', () => {
        const mkLoop = (s) => new THREE.TorusGeometry(0.075, 0.025, 10, 28).scale(1, 1.3, 0.9).rotateZ(s * 0.22).translate(s * 0.095, 0, 0);
        const knot = new THREE.SphereGeometry(0.05, 18, 14).scale(1, 1.05, 0.9);
        const tail = (s) => new THREE.BoxGeometry(0.062, 0.21, 0.016).rotateZ(s * 0.28).translate(s * 0.05, -0.15, 0);
        const merged = mergeGeometries([mkLoop(-1), mkLoop(1), knot, tail(-1), tail(1)]);
        merged.translate(0, -0.115, 0);
        return merged;
      }),
      mat('bow:' + color, () => new THREE.MeshPhysicalMaterial({ color, roughness: 0.38, metalness: 0.1, sheen: 1, sheenRoughness: 0.4, sheenColor: new THREE.Color('#ffffff'), side: THREE.DoubleSide })),
    );
    g.add(bow);
    return { group: g, loopY: 0.02 };
  },

  heart(color) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(
      geo('heart.body', () => {
        const e = new THREE.ExtrudeGeometry(heartShape(), { depth: 0.22, bevelEnabled: true, bevelThickness: 0.08, bevelSize: 0.06, bevelSegments: 4, curveSegments: 20 });
        e.translate(-0.25, -0.95, -0.11);
        e.scale(0.27, 0.27, 0.27);
        e.translate(0, -0.02, 0);
        return e;
      }),
      mat('heart:' + color, () => new THREE.MeshPhysicalMaterial({ color, metalness: 0.3, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.08 })),
    );
    g.add(body);
    return { group: g, loopY: 0.012 };
  },
};

/**
 * Build an ornament model. Origin = hang point, +Z = front.
 * opts.loop=false drops the hanging loop; opts.ghost=true makes a translucent, self-owned copy.
 */
export function buildOrnament(type, color, opts = {}) {
  const info = typeInfo(type);
  const c = (color || info.defaultColor).toLowerCase();
  const { group, loopY } = (BUILDERS[info.id] || BUILDERS.bauble)(c);
  if (opts.loop !== false && loopY != null) addLoop(group, loopY);

  if (opts.ghost) {
    const owned = [];
    group.traverse((o) => {
      if (!o.isMesh) return;
      const m = o.material.clone();
      m.transparent = true;
      m.opacity = 0.78;
      m.depthWrite = false;
      o.material = m;
      owned.push(m);
    });
    group.userData.dispose = () => owned.forEach((m) => m.dispose());
  }
  return group;
}

/* ==========================================================================
   Thumbnails for the picker (rendered from the real 3D models)
   ========================================================================== */
let thumb = null;
const thumbCache = new Map();

function initThumb() {
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(176, 176, false);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const pmrem = new THREE.PMREMGenerator(renderer);
  const scene = new THREE.Scene();
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.9;
  scene.add(new THREE.AmbientLight(0xffffff, 0.7));
  const key = new THREE.DirectionalLight(0xfff2e0, 2.3);
  key.position.set(1.5, 2.5, 3);
  scene.add(key);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 20);
  camera.position.set(0, 0, 6);
  thumb = { renderer, scene, camera, canvas };
}

/* --------------------------------------------------------------------------
   Backup pictures drawn with the plain 2D canvas. Used when the small 3D preview
   cannot be made (some school computers / browsers refuse a second WebGL view).
   -------------------------------------------------------------------------- */
function shade(hex, amt) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  let r = (n >> 16) & 255;
  let g = (n >> 8) & 255;
  let b = n & 255;
  const target = amt < 0 ? 0 : 255;
  const p = Math.abs(amt);
  r = Math.round(r + (target - r) * p);
  g = Math.round(g + (target - g) * p);
  b = Math.round(b + (target - b) * p);
  return `rgb(${r},${g},${b})`;
}

function drawFallback(type, color, size) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const x = c.getContext('2d');
  const s = size / 100;
  x.scale(s, s);
  x.lineJoin = 'round';
  x.lineCap = 'round';
  x.shadowColor = 'rgba(0,0,0,0.35)';
  x.shadowBlur = 6 * s;
  x.shadowOffsetY = 3 * s;
  const GOLD = '#fbad18';

  const sphere = (cx, cy, r, col) => {
    const g = x.createRadialGradient(cx - r * 0.35, cy - r * 0.4, r * 0.1, cx, cy, r);
    g.addColorStop(0, shade(col, 0.6));
    g.addColorStop(0.45, col);
    g.addColorStop(1, shade(col, -0.5));
    x.fillStyle = g;
    x.beginPath();
    x.arc(cx, cy, r, 0, Math.PI * 2);
    x.fill();
    x.save();
    x.shadowColor = 'transparent';
    x.fillStyle = 'rgba(255,255,255,0.6)';
    x.beginPath();
    x.ellipse(cx - r * 0.38, cy - r * 0.42, r * 0.22, r * 0.13, -0.6, 0, Math.PI * 2);
    x.fill();
    x.restore();
  };
  const loop = (cx, cy) => {
    x.strokeStyle = GOLD;
    x.lineWidth = 2.4;
    x.beginPath();
    x.arc(cx, cy, 4.2, 0, Math.PI * 2);
    x.stroke();
  };
  const linear = (x0, y0, x1, y1, col) => {
    const g = x.createLinearGradient(x0, y0, x1, y1);
    g.addColorStop(0, shade(col, 0.45));
    g.addColorStop(0.5, col);
    g.addColorStop(1, shade(col, -0.4));
    return g;
  };

  switch (type) {
    case 'star': {
      const cx = 50, cy = 54, R = 40, r = 17;
      x.beginPath();
      for (let i = 0; i < 10; i++) {
        const rad = i % 2 ? r : R;
        const a = -Math.PI / 2 + (i * Math.PI) / 5;
        const px = cx + Math.cos(a) * rad;
        const py = cy + Math.sin(a) * rad;
        if (i) x.lineTo(px, py); else x.moveTo(px, py);
      }
      x.closePath();
      x.fillStyle = linear(20, 14, 80, 92, color);
      x.fill();
      x.strokeStyle = shade(color, -0.35);
      x.lineWidth = 1.5;
      x.stroke();
      loop(50, 10);
      break;
    }
    case 'candycane': {
      const path = () => { x.beginPath(); x.moveTo(36, 92); x.lineTo(36, 42); x.arc(52, 42, 16, Math.PI, 0, false); x.lineTo(68, 52); };
      x.lineWidth = 12; x.strokeStyle = '#fbf7f3'; path(); x.stroke();
      x.save();
      x.shadowColor = 'transparent';
      x.lineCap = 'butt'; x.lineWidth = 12; x.strokeStyle = '#c8202a'; x.setLineDash([6, 7]);
      path(); x.stroke();
      x.restore();
      break;
    }
    case 'gift': {
      const light = ['#fbad18', '#d6dce8', '#7fb5ff', '#ffffff'].includes(String(color).toLowerCase());
      const rib = light ? '#c1272d' : GOLD;
      x.fillStyle = linear(20, 40, 80, 92, color);
      x.fillRect(22, 46, 56, 44);
      x.fillStyle = linear(16, 34, 84, 48, color);
      x.fillRect(17, 34, 66, 14);
      x.fillStyle = rib;
      x.fillRect(45, 34, 10, 56);
      x.beginPath(); x.ellipse(40, 27, 11, 7, -0.5, 0, Math.PI * 2); x.fill();
      x.beginPath(); x.ellipse(60, 27, 11, 7, 0.5, 0, Math.PI * 2); x.fill();
      x.beginPath(); x.arc(50, 31, 4.5, 0, Math.PI * 2); x.fill();
      break;
    }
    case 'bell': {
      x.fillStyle = linear(28, 20, 72, 20, color);
      x.beginPath();
      x.moveTo(29, 78);
      x.bezierCurveTo(33, 72, 35, 62, 35, 50);
      x.bezierCurveTo(35, 32, 42, 22, 50, 22);
      x.bezierCurveTo(58, 22, 65, 32, 65, 50);
      x.bezierCurveTo(65, 62, 67, 72, 71, 78);
      x.closePath();
      x.fill();
      x.beginPath(); x.ellipse(50, 79, 23, 6, 0, 0, Math.PI * 2); x.fill();
      x.fillStyle = shade(color, -0.35);
      x.beginPath(); x.arc(50, 88, 5, 0, Math.PI * 2); x.fill();
      loop(50, 17);
      break;
    }
    case 'snowflake': {
      x.shadowColor = 'rgba(140,200,255,0.9)';
      x.shadowBlur = 8 * s;
      x.shadowOffsetY = 0;
      x.strokeStyle = '#f2f9ff';
      x.lineWidth = 4;
      for (let k = 0; k < 6; k++) {
        x.save();
        x.translate(50, 54);
        x.rotate((k * Math.PI) / 3);
        x.beginPath(); x.moveTo(0, 0); x.lineTo(0, -34); x.stroke();
        for (const [y, len] of [[-24, 11], [-14, 8]]) {
          x.beginPath(); x.moveTo(0, y); x.lineTo(-len, y - len * 0.8); x.moveTo(0, y); x.lineTo(len, y - len * 0.8); x.stroke();
        }
        x.restore();
      }
      loop(50, 10);
      break;
    }
    case 'bow': {
      x.fillStyle = linear(14, 30, 86, 70, color);
      x.strokeStyle = shade(color, -0.4);
      x.lineWidth = 1.4;
      for (const sgn of [-1, 1]) {
        x.beginPath(); x.ellipse(50 + sgn * 21, 46, 21, 14, sgn * 0.45, 0, Math.PI * 2); x.fill(); x.stroke();
        x.beginPath();
        x.moveTo(50, 52); x.lineTo(50 + sgn * 17, 90); x.lineTo(50 + sgn * 5, 84); x.lineTo(50 + sgn * -1, 56);
        x.closePath(); x.fill(); x.stroke();
      }
      x.fillStyle = shade(color, -0.15);
      x.beginPath(); x.arc(50, 50, 8.5, 0, Math.PI * 2); x.fill(); x.stroke();
      loop(50, 22);
      break;
    }
    case 'heart': {
      const g = x.createRadialGradient(36, 36, 4, 50, 52, 46);
      g.addColorStop(0, shade(color, 0.55));
      g.addColorStop(0.45, color);
      g.addColorStop(1, shade(color, -0.5));
      x.fillStyle = g;
      x.beginPath();
      x.moveTo(50, 86);
      x.bezierCurveTo(8, 58, 14, 22, 36, 24);
      x.bezierCurveTo(44, 24, 50, 30, 50, 36);
      x.bezierCurveTo(50, 30, 56, 24, 64, 24);
      x.bezierCurveTo(86, 22, 92, 58, 50, 86);
      x.closePath();
      x.fill();
      x.save();
      x.shadowColor = 'transparent';
      x.fillStyle = 'rgba(255,255,255,0.55)';
      x.beginPath(); x.ellipse(32, 38, 8, 5, -0.7, 0, Math.PI * 2); x.fill();
      x.restore();
      loop(50, 16);
      break;
    }
    default: { // bauble
      sphere(50, 58, 32, color);
      x.shadowColor = 'transparent';
      x.fillStyle = GOLD;
      x.fillRect(44, 17, 12, 8);
      loop(50, 12.5);
    }
  }
  return c.toDataURL('image/png');
}

/** Returns a PNG data URL. Uses the 3D model when possible, otherwise a drawn picture. */
export function thumbnail(type, color, size = 176) {
  const info = typeInfo(type);
  const c = info.colorable ? color : info.defaultColor;
  const key = `${info.id}|${c}|${size}`;
  if (thumbCache.has(key)) return thumbCache.get(key);
  let url = '';
  try {
    if (!thumb) initThumb();
    const { renderer, scene, camera, canvas } = thumb;
    renderer.setSize(size, size, false);
    const model = buildOrnament(info.id, c, { loop: true });
    model.rotation.set(0.1, -0.5, 0);
    scene.add(model);
    const box = new THREE.Box3().setFromObject(model);
    const center = box.getCenter(new THREE.Vector3());
    const size = box.getSize(new THREE.Vector3());
    const half = Math.max(size.x, size.y) * 0.62;
    camera.left = -half; camera.right = half; camera.top = half; camera.bottom = -half;
    camera.position.set(center.x, center.y, 6);
    camera.lookAt(center.x, center.y, 0);
    camera.updateProjectionMatrix();
    renderer.setClearColor(0x000000, 0);
    renderer.render(scene, camera);
    url = canvas.toDataURL('image/png');
    scene.remove(model);
  } catch (err) {
    console.warn('Thumbnail failed, using drawn picture instead:', err);
    window.__thumbError = String(err && err.message ? err.message : err);
  }
  if (!url) {
    try { url = drawFallback(info.id, c, size); } catch (err2) { console.warn('Fallback picture failed', err2); }
  }
  thumbCache.set(key, url);
  return url;
}
