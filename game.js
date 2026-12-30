// First-person player for the study levels. The scene is built by kit_scene.js, the code that rendered the simulated
// players' views; physics follows realize.physics (walls, props and closed gates collide; a key opens its gates).
// Time in a level is simulated time in fixed sub-steps, so a slow computer or a pause never costs the player seconds.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeBuilder, configureRenderer } from './kit_scene.js';

const MOVE = { speed: 5.0, jumpVz: 5.5, gravity: 15.0, step: 0.45, radius: 0.35, eye: 1.6 };
const DT = 1 / 120, SAMPLE_S = 0.25;
const round = (v, k) => Math.round(v * k) / k;

function footprint(b) {
  const r = THREE.MathUtils.degToRad(b.r || 0);
  return { x: b.p[0], z: b.p[2], hx: b.s[0] / 2, hz: b.s[2] / 2, c: Math.cos(r), s: Math.sin(r),
           y0: b.p[1] - b.s[1] / 2, y1: b.p[1] + b.s[1] / 2, pit: (b.tag || '').startsWith('pit') };
}
function toLocal(f, x, z) { const dx = x - f.x, dz = z - f.z; return [dx * f.c + dz * f.s, -dx * f.s + dz * f.c]; }

// Merge everything that never moves into one mesh per material: same picture, far fewer draw calls.
export function mergeStatic(scene, keep) {
  scene.updateMatrixWorld(true);
  const groups = new Map(), gone = [];
  const kept = new Set(); keep.forEach((o) => o.traverse((c) => kept.add(c)));
  scene.traverse((o) => {
    if (!o.isMesh || kept.has(o) || Array.isArray(o.material) || o.material.transparent) return;
    const names = Object.keys(o.geometry.attributes).sort().join(), det = o.matrixWorld.determinant() < 0;
    const k = [o.material.uuid, o.castShadow, o.receiveShadow, names, !!o.geometry.index, det].join('|');
    if (det) return;
    if (!groups.has(k)) groups.set(k, []); groups.get(k).push(o);
  });
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    const geos = list.map((o) => { const g = o.geometry.clone(); g.applyMatrix4(o.matrixWorld); return g; });
    const g = mergeGeometries(geos); geos.forEach((x) => x.dispose());
    if (!g) continue;
    const m = new THREE.Mesh(g, list[0].material); m.castShadow = list[0].castShadow; m.receiveShadow = list[0].receiveShadow;
    m.userData.merged = true; scene.add(m); gone.push(...list);
  }
  gone.forEach((o) => o.removeFromParent());
}

export class Game {
  constructor(container) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    configureRenderer(this.renderer); this.renderer.shadowMap.autoUpdate = false;
    container.appendChild(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(75, 1, 0.05, 900);
    this.builder = makeBuilder(this.renderer, '.');
    this.P = { x: 0, y: 0, z: 0, vy: 0, yaw: 0, pitch: 0, ground: true };
    this.down = new Set(); this.sensitivity = 1; this.running = false; this.onEnd = null; this.onTick = null; this.frames = [];
    this.setPixelRatio(Math.min(1.5, window.devicePixelRatio || 1));
    addEventListener('resize', () => this.resize()); this.resize();
    addEventListener('keydown', (e) => {
      if (!this.running) return;
      this.down.add(e.code); if (/^(Space|Arrow)/.test(e.code)) e.preventDefault();
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('mousemove', (e) => {
      if (!this.running || document.pointerLockElement !== this.renderer.domElement) return;
      if (Math.abs(e.movementX) > 400 || Math.abs(e.movementY) > 400) return;      // browser glitch, not a hand
      const k = 0.0025 * this.sensitivity;
      this.P.yaw -= e.movementX * k; this.P.pitch = Math.max(-1.4, Math.min(1.4, this.P.pitch - e.movementY * k));
    });
    let prev = performance.now();
    const tick = (now) => {
      requestAnimationFrame(tick); const dt = (now - prev) / 1000; prev = now;
      if (this.running) { this.frames.push(dt); this.advance(Math.min(dt, 0.25)); }
      if (this.scene && this.visible) this.draw();
    };
    requestAnimationFrame(tick);
  }
  setPixelRatio(r) { this.ratio = r; this.renderer.setPixelRatio(r); }
  resize() { this.renderer.setSize(innerWidth, innerHeight); this.camera.aspect = innerWidth / innerHeight; this.camera.updateProjectionMatrix(); }
  draw() {
    this.camera.position.set(this.P.x, this.P.y + MOVE.eye, this.P.z); this.camera.rotation.set(this.P.pitch, this.P.yaw, 0, 'YXZ');
    this.renderer.render(this.scene, this.camera);
  }

  async load(url) {
    this.unload();
    const res = await fetch(url); if (!res.ok) throw new Error(`${url}: ${res.status}`);
    const level = this.level = await res.json(), built = await this.builder.build(level);
    this.walkables = []; this.walls = []; this.gates = []; this.keys = [];
    level.boxes.forEach((b, i) => {
      const t = b.tag || '', f = footprint(b), mesh = built.boxMeshes[i];
      if (/^(floor|connector|stair|pit)/.test(t)) this.walkables.push(f);
      else if (/^(wall|connwall|prop)/.test(t)) this.walls.push(f);
      else if (t.startsWith('gate:')) this.gates.push({ f, name: t.slice(5), color: b.c, objs: mesh ? [mesh] : [] });
      else if (t.startsWith('key:')) this.keys.push({ f, color: b.c, objs: mesh ? [mesh] : [], taken: false });
    });
    level.pieces.forEach((pc, i) => {                              // gate models open with their gate
      if (pc.gate) this.gates.filter((g) => g.name === pc.gate).forEach((g) => g.objs.push(built.pieceObjs[i]));
    });
    mergeStatic(built.scene, [...this.gates, ...this.keys].flatMap((x) => x.objs));
    this.scene = built.scene; this.reset(); this.restarts = 0; this.time = 0; this.path = 0; this.trace = []; this.frames = [];
    this.nextSample = 0; this.renderer.compile(this.scene, this.camera); this.visible = true; this.draw();
  }
  unload() {
    if (this.scene) this.scene.traverse((o) => { if (o.isMesh && o.userData.merged) o.geometry.dispose(); });
    this.scene = null; this.visible = false; this.running = false;
  }
  reset() {                                                        // start of the level, keys and gates as at the start
    const st = this.level.play, P = this.P;
    this.held = []; for (const o of [...this.keys, ...this.gates]) { o.taken = o.open = false; o.objs.forEach((m) => { m.visible = true; }); }
    P.x = st.start[0]; P.z = st.start[2]; P.y = this.groundAt(P.x, P.z, st.start[1]).y; P.vy = 0; P.ground = true;
    P.yaw = -THREE.MathUtils.degToRad(st.start_yaw) - Math.PI / 2; P.pitch = 0;
    this.safe = [P.x, P.y, P.z]; this.acc = 0; this.down.clear(); this.renderer.shadowMap.needsUpdate = true;
  }
  restart() { this.restarts++; this.reset(); }

  groundAt(x, z, feet) {
    let y = -Infinity, pit = false;
    for (const f of this.walkables) {
      const [u, v] = toLocal(f, x, z);
      if (Math.abs(u) <= f.hx && Math.abs(v) <= f.hz && f.y1 <= feet + MOVE.step && f.y1 > y) { y = f.y1; pit = f.pit; }
    }
    return { y, pit };
  }
  collide(x, z, feet) {
    const solid = this.walls.concat(this.gates.filter((g) => !g.open).map((g) => g.f));
    for (let it = 0; it < 3; it++) for (const f of solid) {
      if (f.y1 <= feet + 0.25 || f.y0 >= feet + 1.75) continue;
      const [u, v] = toLocal(f, x, z);
      if (Math.abs(u) > f.hx + MOVE.radius || Math.abs(v) > f.hz + MOVE.radius) continue;
      const cu = Math.max(-f.hx, Math.min(f.hx, u)), cv = Math.max(-f.hz, Math.min(f.hz, v));
      const du = u - cu, dv = v - cv, d = Math.hypot(du, dv);
      if (d < MOVE.radius) {
        let nu = du, nv = dv, push = MOVE.radius - d;
        if (d < 1e-6) { const ex = f.hx - Math.abs(u), ez = f.hz - Math.abs(v);
          if (ex < ez) { nu = Math.sign(u) || 1; nv = 0; push = ex + MOVE.radius; } else { nu = 0; nv = Math.sign(v) || 1; push = ez + MOVE.radius; }
        } else { nu /= d; nv /= d; }
        x += (nu * f.c - nv * f.s) * push; z += (nu * f.s + nv * f.c) * push;
      }
    }
    return [x, z];
  }
  advance(dt) {
    this.acc += dt;
    while (this.acc >= DT && this.running) { this.acc -= DT; this.step(); }
    if (this.onTick) this.onTick();
  }
  step() {
    const P = this.P, k = (...c) => (c.some((x) => this.down.has(x)) ? 1 : 0);
    if (this.time >= this.nextSample) {
      this.trace.push([round(this.time, 100), round(P.x, 100), round(P.y, 100), round(P.z, 100),
                       round(THREE.MathUtils.radToDeg(P.yaw) % 360, 10), round(THREE.MathUtils.radToDeg(P.pitch), 10)]);
      this.nextSample += SAMPLE_S;
    }
    const fwd = k('KeyW', 'ArrowUp') - k('KeyS', 'ArrowDown'), side = k('KeyD', 'ArrowRight') - k('KeyA', 'ArrowLeft');
    if (fwd || side) {
      const n = Math.hypot(fwd, side), s = MOVE.speed * DT / n, sin = Math.sin(P.yaw), cos = Math.cos(P.yaw), ox = P.x, oz = P.z;
      [P.x, P.z] = this.collide(P.x + (-sin * fwd + cos * side) * s, P.z + (-cos * fwd - sin * side) * s, P.y);
      this.path += Math.hypot(P.x - ox, P.z - oz);
    }
    const g = this.groundAt(P.x, P.z, P.y);
    if (this.down.has('Space') && P.ground) { P.vy = MOVE.jumpVz; P.ground = false; }
    P.vy -= MOVE.gravity * DT; P.y += P.vy * DT;
    if (P.y <= g.y) { P.y = g.y; P.vy = 0; P.ground = true; } else P.ground = P.y - g.y < 0.05;
    if (P.ground && !g.pit) {                                      // last firm place, at least 0.5 m from any pit
      if ([[.5, 0], [-.5, 0], [0, .5], [0, -.5]].every(([a, b]) => { const q = this.groundAt(P.x + a, P.z + b, P.y); return !q.pit && q.y > P.y - 1; })) this.safe = [P.x, P.y, P.z];
    } else if ((P.ground && g.pit) || P.y < -60) { [P.x, P.y, P.z] = this.safe; P.vy = 0; }  // a missed jump: back to its edge
    for (const key of this.keys) if (!key.taken && Math.hypot(key.f.x - P.x, key.f.z - P.z) < 1.2 && Math.abs(key.f.y0 - P.y) < 2.5) {
      key.taken = true; this.held.push(key.color); key.objs.forEach((o) => { o.visible = false; });
      for (const gt of this.gates) if (gt.color === key.color) { gt.open = true; gt.objs.forEach((o) => { o.visible = false; }); }
      this.renderer.shadowMap.needsUpdate = true;
    }
    this.time += DT;
    const goal = this.level.play.goal;
    if (Math.hypot(goal[0] - P.x, goal[2] - P.z) < 2.0 && Math.abs(goal[1] - (P.y + 1.4)) < 2.5) this.end('exit');
    else if (this.time >= this.limit) this.end('time');
  }
  start(limit, onEnd, onTick) { this.limit = limit; this.onEnd = onEnd; this.onTick = onTick; this.down.clear(); this.running = true; }
  pause() { this.running = false; this.down.clear(); }
  resume() { this.down.clear(); this.running = true; }
  end(how) {
    this.running = false; const f = this.frames.map((d) => 1 / Math.max(d, 1e-3)).sort((a, b) => a - b), q = (p) => round(f[Math.floor(p * (f.length - 1))] || 0, 10);
    const cb = this.onEnd; this.onEnd = null;
    if (cb) cb({ exit_reached: how === 'exit', gave_up: how === 'gave_up', time_s: round(this.time, 100), distance_m: round(this.path, 100),
                 restarts: this.restarts, fps_median: q(0.5), fps_p10: q(0.1), trace: this.trace });
  }
  // frames per second while drawing the loaded scene for `s` seconds
  measure(s) {
    return new Promise((res) => {
      const t0 = performance.now(), d = []; let prev = t0;
      const f = (now) => { d.push(now - prev); prev = now;
        if (now - t0 < s * 1000) requestAnimationFrame(f); else { d.splice(0, 3); d.sort((a, b) => a - b); res({ median: 1000 / d[Math.floor(d.length / 2)], p10: 1000 / d[Math.floor(d.length * 0.9)] }); } };
      requestAnimationFrame(f);
    });
  }
}
