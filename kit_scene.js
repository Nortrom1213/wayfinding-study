// Scene builder for realizer-v3 (toolkit) levels, shared by the headless renderer (render_scene_v3.html) and the
// playable demo (play/index.html), so what playtesters see and what people play is the same scene.
// Boxes are the collision geometry (rendered with PBR materials unless `hide`); `pieces` are modular kit models
// (Kenney, Poly Haven; CC0) placed by realize.kit as dressing. A piece may carry a `detail` Poly Haven texture: the
// kit's palette colour is kept and modulated by the texture's world-space (triplanar) luminance.
import * as THREE from 'three';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

export const TILE = 2.0;

export function makeBuilder(renderer, assetRoot = '') {
  const texLoader = new THREE.TextureLoader(), gltf = new GLTFLoader(), pmrem = new THREE.PMREMGenerator(renderer);
  const cache = new Map();
  const memo = (k, f) => { if (!cache.has(k)) cache.set(k, f()); return cache.get(k); };
  const tex = (url, srgb) => memo(url + srgb, () => new Promise((res) => texLoader.load(assetRoot + url, (t) => {
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; res(t); })));
  const pbr = (id) => memo('pbr:' + id, async () => {
    const base = `/assets/polyhaven/${id}/`;
    const [map, normalMap, roughnessMap] = await Promise.all([tex(base + 'diff.jpg', true), tex(base + 'nor.jpg', false), tex(base + 'rough.jpg', false)]);
    return new THREE.MeshStandardMaterial({ map, normalMap, roughnessMap, roughness: 1.0 });
  });
  const sky = (id) => memo('sky:' + id, () => new Promise((res) => new RGBELoader().load(`${assetRoot}/assets/polyhaven/${id}/sky.hdr`, (t) => {
    t.mapping = THREE.EquirectangularReflectionMapping; res({ bg: t, env: pmrem.fromEquirectangular(t).texture }); })));
  const glb = (url) => memo('glb:' + url, () => new Promise((res, rej) => gltf.load(assetRoot + url, (g) => res(g.scene), undefined, rej)));

  function lumaMean(img) { // mean linear luminance of a texture image (normalises detail modulation to ~1)
    const c = document.createElement('canvas'); c.width = c.height = 32; const g = c.getContext('2d');
    g.drawImage(img, 0, 0, 32, 32); const d = g.getImageData(0, 0, 32, 32).data; let s = 0;
    const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
    for (let i = 0; i < d.length; i += 4) s += 0.2126 * lin(d[i]) + 0.7152 * lin(d[i + 1]) + 0.0722 * lin(d[i + 2]);
    return s / (d.length / 4);
  }
  // kit material with triplanar detail modulation; one patched clone per (source material, detail texture, strength)
  const detailed = (mat, detailId, strength) => memo('det:' + mat.uuid + ':' + detailId + ':' + strength, async () => {
    const dm = await tex(`/assets/polyhaven/${detailId}/diff.jpg`, true);
    const mean = lumaMean(dm.image);
    const m = mat.clone();
    m.onBeforeCompile = (sh) => {
      sh.uniforms.detailMap = { value: dm }; sh.uniforms.detailMean = { value: mean };
      sh.uniforms.detailStrength = { value: strength };
      sh.vertexShader = 'varying vec3 vWPos;\nvarying vec3 vWNrm;\n' + sh.vertexShader.replace('#include <project_vertex>',
        '#include <project_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;\nvWNrm = normalize(mat3(modelMatrix) * objectNormal);');
      const T = TILE.toFixed(1);
      sh.fragmentShader = 'uniform sampler2D detailMap;\nuniform float detailMean;\nuniform float detailStrength;\nvarying vec3 vWPos;\nvarying vec3 vWNrm;\n'
        + sh.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
  vec3 bw = pow(abs(normalize(vWNrm)), vec3(4.0)); bw /= (bw.x + bw.y + bw.z);
  vec3 dt = texture2D(detailMap, vWPos.zy / ${T}).rgb * bw.x + texture2D(detailMap, vWPos.xz / ${T}).rgb * bw.y
          + texture2D(detailMap, vWPos.xy / ${T}).rgb * bw.z;
  diffuseColor.rgb *= mix(1.0, clamp(dot(dt, vec3(0.2126, 0.7152, 0.0722)) / detailMean, 0.0, 2.5), detailStrength);`);
    };
    m.customProgramCacheKey = () => 'det' + strength;
    return m;
  });

  function boxGeometry(s, p) { // UVs in metres / TILE, anchored to world coordinates: real-world texture scale, and
    // neighbouring boxes continue the pattern instead of restarting it (no visible per-box repetition)
    const g = new THREE.BoxGeometry(1, 1, 1); const uv = g.attributes.uv;
    const faces = [[s[2], s[1]], [s[2], s[1]], [s[0], s[2]], [s[0], s[2]], [s[0], s[1]], [s[0], s[1]]];
    const lo = p ? [p[0] - s[0] / 2, p[1] - s[1] / 2, p[2] - s[2] / 2] : [0, 0, 0];
    const offs = [[lo[2], lo[1]], [lo[2], lo[1]], [lo[0], lo[2]], [lo[0], lo[2]], [lo[0], lo[1]], [lo[0], lo[1]]];
    for (let f = 0; f < 6; f++) for (let v = 0; v < 4; v++) {
      const i = f * 4 + v;
      uv.setXY(i, (uv.getX(i) * faces[f][0] + offs[f][0]) / TILE, (uv.getY(i) * faces[f][1] + offs[f][1]) / TILE);
    }
    return g;
  }
  function signTexture(text, color, bold) {
    const c = document.createElement('canvas'); c.width = 512; c.height = 192; const g = c.getContext('2d');
    if (bold) {   // v3 signs: board in the cue colour, white lettering with a dark outline (legible at a distance)
      g.fillStyle = color; g.fillRect(0, 0, 512, 192); g.strokeStyle = '#1b1712'; g.lineWidth = 14; g.strokeRect(7, 7, 498, 178);
      g.font = 'bold 104px sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
      g.lineWidth = 10; g.strokeText(text, 256, 100); g.fillStyle = '#ffffff'; g.fillText(text, 256, 100);
    } else {
      g.fillStyle = '#1b1712'; g.fillRect(0, 0, 512, 192); g.strokeStyle = '#8a6a3a'; g.lineWidth = 16; g.strokeRect(8, 8, 496, 176);
      g.fillStyle = color; g.font = 'bold 100px serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 256, 100);
    }
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
  }

  async function addPiece(scene, pc) {
    // pc: {m: catalog key, url, p:[x,y,z], yaw: deg, s:[sx,sy,sz] | number, detail?, ds?, tint?, e?, ei?, shadow?}
    const src = await glb(pc.url);
    const o = src.clone(true);
    const s = Array.isArray(pc.s) ? pc.s : [pc.s || 1, pc.s || 1, pc.s || 1];
    o.scale.set(s[0], s[1], s[2]); o.position.set(pc.p[0], pc.p[1], pc.p[2]);
    o.rotation.y = -THREE.MathUtils.degToRad(pc.yaw || 0);
    const meshes = []; o.traverse((c) => { if (c.isMesh) meshes.push(c); });
    for (const c of meshes) {
      c.castShadow = pc.shadow !== false; c.receiveShadow = true;
      if (pc.detail) c.material = await detailed(c.material, pc.detail, pc.ds ?? 0.8);
      if (pc.tint || pc.e) {
        c.material = await memo('pt:' + c.material.uuid + (pc.tint || '') + (pc.e || '') + (pc.ei ?? '') + (pc.paint ? 'p' : ''), async () => {
          const m = c.material.clone();
          if (pc.tint && pc.paint) { m.map = null; m.color = new THREE.Color(pc.tint); }   // cue colour: solid paint
          else if (pc.tint) m.color.multiply(new THREE.Color(pc.tint));
          if (pc.e) { m.emissive = new THREE.Color(pc.e); m.emissiveIntensity = pc.ei ?? 1.0; }
          return m;
        });
      }
    }
    scene.add(o);
    return o;
  }

  // Build a THREE.Scene from scene JSON. Returns {scene, boxMeshes (index -> mesh | null), pieceObjs}.
  async function build(sj) {
    const scene = new THREE.Scene();
    const st = (sj.meta && sj.meta.style) || {};
    const env = await sky(st.sky || 'kloofendal_38d_partly_cloudy_puresky');
    scene.background = env.bg; scene.environment = env.env; scene.backgroundIntensity = 0.9; scene.environmentIntensity = st.env ?? 0.8;
    scene.add(new THREE.HemisphereLight(0xdfe6ee, 0x403a30, 0.35));
    const sun = new THREE.DirectionalLight(st.sun_color ? new THREE.Color(st.sun_color) : 0xfff1dd, st.sun ?? 1.8);
    const solid = sj.boxes.filter((b) => b.tag !== 'terrain');
    const xs = solid.map((b) => b.p[0]), zs = solid.map((b) => b.p[2]);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    const ext = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) / 2 + 25;
    const sd = st.sun_dir || [40, 70, 25];
    sun.position.set(cx + sd[0], sd[1], cz + sd[2]); sun.target.position.set(cx, 0, cz);
    sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096);
    Object.assign(sun.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: 1, far: 260 });
    sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.02; scene.add(sun, sun.target);
    const pitMat = new THREE.MeshStandardMaterial({ color: 0x15130f, roughness: 1 });
    const colored = new Map();
    const boxMeshes = [];
    for (const b of sj.boxes) {
      if (b.hide) { boxMeshes.push(null); continue; }
      const tag = b.tag || '';
      let mat;
      if (b.mat) {
        mat = await pbr(b.mat);
        if (b.tint || b.e) mat = await memo('pbrt:' + b.mat + b.tint + b.e, async () => {
          const m = mat.clone(); if (b.tint) m.color = new THREE.Color(b.tint);
          if (b.e) { m.emissive = new THREE.Color(b.e); m.emissiveIntensity = 0.8; } return m; });
      } else if (tag === 'pit') mat = pitMat;
      else {
        const k = b.c + '|' + (b.e || '');
        if (!colored.has(k)) { const m = new THREE.MeshStandardMaterial({ color: b.c, roughness: 0.55, metalness: 0.1 });
          if (b.e) { m.emissive = new THREE.Color(b.e); m.emissiveIntensity = 0.8; } colored.set(k, m); }
        mat = colored.get(k);
      }
      const mesh = new THREE.Mesh(boxGeometry(b.s, b.r ? null : b.p), mat);
      mesh.position.set(b.p[0], b.p[1], b.p[2]); mesh.scale.set(b.s[0], b.s[1], b.s[2]);
      if (b.r) mesh.rotation.y = -THREE.MathUtils.degToRad(b.r);
      mesh.castShadow = !/^(floor|connector|pit|terrain)/.test(tag); mesh.receiveShadow = true;
      scene.add(mesh); boxMeshes.push(mesh);
    }
    const pieceObjs = [];
    for (const pc of sj.pieces || []) pieceObjs.push(await addPiece(scene, pc));
    for (const l of sj.lights) {
      const pl = new THREE.PointLight(l.c, l.i * 1.6, l.d * 1.2, 1.5); pl.position.set(l.p[0], l.p[1], l.p[2]); scene.add(pl);
    }
    for (const s of sj.signs) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(s.w || 1.6, s.h || 0.6),
        new THREE.MeshStandardMaterial({ map: signTexture(s.text, s.c, !!s.w), side: s.single ? THREE.FrontSide : THREE.DoubleSide,
                                       roughness: 0.7, emissive: 0xffffff, emissiveMap: s.w ? signTexture(s.text, s.c, true) : null,
                                       emissiveIntensity: s.w ? 0.25 : 0 }));
      m.position.set(s.p[0], s.p[1], s.p[2]); const r = THREE.MathUtils.degToRad(s.yaw);
      m.lookAt(s.p[0] - Math.cos(r), s.p[1], s.p[2] - Math.sin(r)); scene.add(m);
    }
    return { scene, boxMeshes, pieceObjs };
  }
  return { build };
}

export function configureRenderer(renderer) {
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.95;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
}
