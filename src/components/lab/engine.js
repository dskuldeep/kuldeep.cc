/*
 * The 3D lab: one bench, one camera, one lamp on a rail. Every route of the
 * public site is a stop on the bench; content is pinned to the objects as
 * real HTML tags. Scene objects are generated from LabData (D1 posts and
 * projects, bundled datasets), so publishing in /admin changes the scene.
 *
 * Imperative on purpose: one renderer and one render loop that survive every
 * client-side route change. lab-shell.tsx drives it with setRoute/setSheet.
 */
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { EffectComposer, RenderPass, EffectPass, BloomEffect, DepthOfFieldEffect, VignetteEffect, NoiseEffect, ToneMappingEffect, ToneMappingMode, BlendFunction, SMAAEffect, ChromaticAberrationEffect } from 'postprocessing';
import { gsap } from 'gsap';
import { STATION_X } from './stations';
import { buildAgents } from './agents';

/**
 * @typedef {import('@/lib/lab').LabData} LabData
 * @typedef {import('./stations').Station} Station
 * @typedef {{ station: Station, post?: string, dataset?: number, project?: number, open?: boolean }} LabRoute
 * @typedef {{ setRoute(r: LabRoute): void, setStep(k: number): void, setSheet(open: boolean, side: 'right' | 'bottom', size: number): void, dispose(): void }} Lab
 * @typedef {{ canvas: HTMLCanvasElement, layer: HTMLElement, data: LabData, reducedMotion: boolean, navigate(href: string): void, openProject(id: number): void, walk(dir: 1 | -1): void }} LabOptions
 */

/**
 * @param {LabOptions} opts
 * @returns {Lab}
 */
export function createLab(opts) {
const D = opts.data;
const RM = opts.reducedMotion;
const MOBILE = innerWidth < 860 || matchMedia('(pointer: coarse)').matches;
const DUR = RM ? 0 : 2.0;
const RI = Math.max(0, D.datasets.findIndex(d => d.path === D.robots.path));
const STEPS = D.robots.steps;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = n => Math.round(n).toLocaleString('en-US');
gsap.ticker.lagSmoothing(0);

const R = new THREE.WebGLRenderer({ canvas: opts.canvas, antialias: false, powerPreference: 'high-performance', stencil: false, depth: true });
let scene, camera, composer, dof, CAM, LAMP, spot, bulbMat, dust, P, screen = null, clock = 0;
const pick = [], jars = [], books = [], bells = [];
const mouse = { x: 0, y: 0, sx: 0, sy: 0 }; let dragX = 0;
const view = { offX: 0, offY: 0 };
let station = null, focus = { post: null, dataset: null, project: null, open: false }, sheetOpen = false, disposed = false;
const killers = [];
const on = (t, ev, fn, o) => { t.addEventListener(ev, fn, o); killers.push(() => t.removeEventListener(ev, fn, o)); };

/* ---------------- procedural textures ---------------- */
let seed = 11; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
const canvasTex = (w, h, draw, srgb = true) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d'); draw(g, w, h); const t = new THREE.CanvasTexture(c); if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
const wrapText = (g, text, x, y, maxW, lh) => { let line = '', yy = y; text.split(' ').forEach(w => { const t = line ? line + ' ' + w : w; if (g.measureText(t).width > maxW && line) { g.fillText(line, x, yy); line = w; yy += lh; } else line = t; }); g.fillText(line, x, yy); };
const speckle = (base, amp, n, rep) => { const t = canvasTex(512, 512, (g, w, h) => { g.fillStyle = base; g.fillRect(0, 0, w, h); for (let i = 0; i < n; i++) { const v = Math.floor(128 + (rnd() - .5) * amp); g.fillStyle = `rgba(${v},${v},${v},${.04 + rnd() * .08})`; const r = rnd() * 2.2 + .3; g.beginPath(); g.arc(rnd() * w, rnd() * h, r, 0, 7); g.fill(); } for (let i = 0; i < 40; i++) { g.strokeStyle = `rgba(255,255,255,${rnd() * .03})`; g.lineWidth = rnd() * 2; g.beginPath(); const x = rnd() * w; g.moveTo(x, 0); g.bezierCurveTo(x + 60, h * .3, x - 60, h * .7, x + 20, h); g.stroke(); } }, false); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(...rep); return t; };
const concrete = () => { const t = canvasTex(1024, 1024, (g, w, h) => { g.fillStyle = '#9a9a9a'; g.fillRect(0, 0, w, h); for (let i = 0; i < 9000; i++) { const v = Math.floor(100 + rnd() * 90); g.fillStyle = `rgba(${v},${v},${v},.06)`; g.fillRect(rnd() * w, rnd() * h, rnd() * 18, rnd() * 18); } g.strokeStyle = 'rgba(40,40,40,.5)'; g.lineWidth = 3; for (let k = 0; k <= 4; k++) { g.beginPath(); g.moveTo(k * w / 4, 0); g.lineTo(k * w / 4, h); g.stroke(); g.beginPath(); g.moveTo(0, k * h / 4); g.lineTo(w, k * h / 4); g.stroke(); } }, false); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(8, 4); return t; };
const M = (c, o = {}) => new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: .6, metalness: 0 }, o));
const shadowy = m => { m.castShadow = true; m.receiveShadow = true; return m; };

/* ---------------- world ---------------- */
const build = () => {
  R.setPixelRatio(Math.min(devicePixelRatio, MOBILE ? 1.25 : 1.5));
  R.toneMapping = THREE.NoToneMapping;
  R.shadowMap.enabled = true; R.shadowMap.type = THREE.PCFSoftShadowMap;
  scene = new THREE.Scene(); scene.background = new THREE.Color(0x07080a); scene.fog = new THREE.FogExp2(0x07080a, .045);
  const pm = new THREE.PMREMGenerator(R); scene.environment = pm.fromScene(new RoomEnvironment(), .04).texture; scene.environmentIntensity = .45;
  camera = new THREE.PerspectiveCamera(34, 1, .05, 80);
  CAM = { p: new THREE.Vector3(1.4, 7.5, 16), t: new THREE.Vector3(1.4, .2, -.6), f: 40 };
  scene.add(new THREE.HemisphereLight(0x9fb2cc, 0x0a0b0d, .6));

  /* room: floor, back wall panels, ceiling light strips, shelves */
  const fl = concrete();
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(60, 30), M(0x2a2c30, { roughness: .32, roughnessMap: fl, map: fl, metalness: .05 }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -2.4; floor.receiveShadow = true; scene.add(floor);
  const wallZ = -4.6;
  const panelG = new RoundedBoxGeometry(1.9, 1.4, .12, 2, .03);
  const panels = new THREE.InstancedMesh(panelG, M(0x1a1c20, { roughness: .55, metalness: .3 }), 13 * 4); let pi = 0; const m4 = new THREE.Matrix4(), cTmp = new THREE.Color();
  for (let r = 0; r < 4; r++) for (let c = 0; c < 13; c++) { m4.makeTranslation(-10.2 + c * 2, -1.6 + r * 1.5, wallZ); panels.setMatrixAt(pi, m4); panels.setColorAt(pi++, cTmp.setHSL(.6, .05, .08 + rnd() * .05)); }
  panels.receiveShadow = true; scene.add(panels);
  const stripMat = new THREE.MeshStandardMaterial({ color: 0x000000, emissive: 0xdfe8ff, emissiveIntensity: 5 });
  [4.35, -2.0].forEach((y, k) => { const s = new THREE.Mesh(new THREE.BoxGeometry(26, .04, .04), k ? new THREE.MeshStandardMaterial({ color: 0, emissive: 0xff4a3d, emissiveIntensity: 3 }) : stripMat); s.position.set(1.8, y, wallZ + .1); scene.add(s); });
  // shelves with instanced glassware and boxes (out of focus richness)
  const shelfMat = M(0x2c2f35, { metalness: .7, roughness: .35 });
  const bottleG = new THREE.CylinderGeometry(.07, .08, .32, 16), boxG = new RoundedBoxGeometry(.3, .22, .22, 2, .02);
  const bottles = new THREE.InstancedMesh(bottleG, M(0xffffff, { roughness: .15, metalness: .1 }), 160), boxes = new THREE.InstancedMesh(boxG, M(0x3a3d44, { roughness: .7 }), 70);
  let bi = 0, xi = 0; const q = new THREE.Quaternion(), sc = new THREE.Vector3(), ps = new THREE.Vector3();
  [1.1, 2.1, 3.1].forEach(y => {
    const sh = new THREE.Mesh(new THREE.BoxGeometry(22, .05, .55), shelfMat); sh.position.set(1.8, y, wallZ + .4); shadowy(sh); scene.add(sh);
    for (let x = -9; x < 12.5; x += .22 + rnd() * .5) {
      if (rnd() < .7 && bi < 160) { const h = .6 + rnd() * 1.1; ps.set(x, y + .16 * h + .02, wallZ + .3 + rnd() * .2); sc.set(1, h, 1); m4.compose(ps, q, sc); bottles.setMatrixAt(bi, m4); bottles.setColorAt(bi++, cTmp.setHSL(rnd() < .15 ? .01 : .58, rnd() < .15 ? .8 : .1, .25 + rnd() * .5)); }
      else if (xi < 70) { ps.set(x, y + .135, wallZ + .4); sc.set(1 + rnd(), 1, 1); m4.compose(ps, q, sc); boxes.setMatrixAt(xi++, m4); }
    }
  });
  bottles.count = bi; boxes.count = xi; bottles.castShadow = boxes.castShadow = true; scene.add(bottles, boxes);
  for (let k = 0; k < 4; k++) { const col = new THREE.Mesh(new THREE.BoxGeometry(.5, 8, .5), M(0x15171a, { roughness: .7 })); col.position.set(-9.8 + k * 7.2, 1.6, wallZ + .3); scene.add(col); }

  /* bench: epoxy top, cabinets with drawers */
  const sp = speckle('#808080', 120, 5000, [6, 1]);
  const top = new THREE.Mesh(new RoundedBoxGeometry(19.4, .12, 3.2, 3, .04), M(0x16171a, { roughness: .28, roughnessMap: sp, metalness: .05, envMapIntensity: 1 }));
  top.position.set(1.8, -.06, 0); top.receiveShadow = true; scene.add(top);
  const edge = new THREE.Mesh(new THREE.BoxGeometry(19.4, .015, .015), M(0x9aa1ab, { metalness: 1, roughness: .25 })); edge.position.set(1.8, -.005, 1.61); scene.add(edge);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(19, 2.2, 2.9), M(0x0f1012, { roughness: .6 })); cab.position.set(1.8, -1.24, -.1); cab.receiveShadow = true; scene.add(cab);
  const drawerG = new RoundedBoxGeometry(1.15, .62, .06, 2, .02), handleG = new THREE.BoxGeometry(.42, .03, .04);
  const drawers = new THREE.InstancedMesh(drawerG, M(0x1d1f23, { roughness: .45, metalness: .2 }), 48), handles = new THREE.InstancedMesh(handleG, M(0xb9c0ca, { metalness: 1, roughness: .2 }), 48);
  let di = 0; for (let c = 0; c < 16; c++) for (let r = 0; r < 3; r++) { m4.makeTranslation(-5.65 + c * 1.2, -.5 - r * .7, 1.37); drawers.setMatrixAt(di, m4); m4.makeTranslation(-5.65 + c * 1.2, -.33 - r * .7, 1.42); handles.setMatrixAt(di++, m4); }
  drawers.receiveShadow = true; scene.add(drawers, handles);

  /* lamp riding a ceiling rail */
  const rail = new THREE.Mesh(new THREE.BoxGeometry(21, .06, .08), M(0x3a3f47, { metalness: .9, roughness: .3 })); rail.position.set(1.8, 3.5, 0); scene.add(rail);
  LAMP = new THREE.Group(); LAMP.position.set(1.6, 3.5, 0); scene.add(LAMP);
  const shade = new THREE.Mesh(new THREE.CylinderGeometry(.1, .34, .36, 48, 1, true), M(0x121316, { metalness: .85, roughness: .28, side: THREE.DoubleSide })); shade.position.y = -.28; LAMP.add(shade);
  const trolley = new THREE.Mesh(new RoundedBoxGeometry(.24, .1, .16, 2, .02), M(0x2a2e34, { metalness: .9, roughness: .3 })); trolley.position.y = -.02; LAMP.add(trolley);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(.012, .012, .14, 8), M(0x50565f, { metalness: .9 })); stem.position.y = -.1; LAMP.add(stem);
  bulbMat = new THREE.MeshStandardMaterial({ color: 0, emissive: 0xfff0dc, emissiveIntensity: 0 });
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(.085, 24, 16), bulbMat); bulb.position.y = -.4; LAMP.add(bulb);
  const coneTex = canvasTex(4, 256, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(255,240,220,.6)'); gr.addColorStop(1, 'rgba(255,240,220,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); });
  const cone = new THREE.Mesh(new THREE.CylinderGeometry(.32, 1.8, 3.3, 64, 1, true), new THREE.MeshBasicMaterial({ map: coneTex, transparent: true, opacity: .07, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  cone.position.y = -2.1; LAMP.add(cone); LAMP.userData.cone = cone;
  spot = new THREE.SpotLight(0xfff0dc, 0, 10, .6, .6, 1.6); spot.position.set(0, -.4, 0); spot.castShadow = true; spot.shadow.mapSize.set(MOBILE ? 1024 : 2048, MOBILE ? 1024 : 2048); spot.shadow.bias = -.0002; spot.shadow.normalBias = .02; spot.shadow.radius = 6; LAMP.add(spot);
  const tgt = new THREE.Object3D(); tgt.position.set(0, -3.5, 0); LAMP.add(tgt); spot.target = tgt;
  const key = new THREE.DirectionalLight(0xbfd0ff, .9); key.position.set(-6, 7, 6); scene.add(key);
  const rim = new THREE.PointLight(0xff4a3d, 6, 6, 2); rim.position.set(2.8, 1.2, -2.6); scene.add(rim);

  /* writing station: notebooks */
  const bw = .82, bd = 1.12;
  const cols = D.posts.length <= 6 ? 3 : 4;
  D.posts.forEach((p, i) => {
    const g = new THREE.Group(); const col = i % cols, row = Math.floor(i / cols);
    g.position.set(-5.6 - (cols - 1) * .51 + col * 1.02 + (row % 2 ? .22 : 0), 0, -1.0 + row * 1.05); g.rotation.y = Math.sin(i * 7.1) * .16;
    const cover = shadowy(new THREE.Mesh(new RoundedBoxGeometry(bw, .07, bd, 3, .016), M(i == 0 ? 0x1b1d21 : 0x141619, { roughness: .5, roughnessMap: sp })));
    const paper = new THREE.Mesh(new THREE.BoxGeometry(bw - .04, .052, bd - .03), M(0xe9e5db, { roughness: .95 })); paper.position.x = .015;
    const t = canvasTex(512, 700, (c, w, h) => { c.fillStyle = '#16181b'; c.fillRect(0, 0, w, h); c.strokeStyle = 'rgba(255,255,255,.06)'; for (let k = 0; k < 700; k += 6) { c.beginPath(); c.moveTo(0, k); c.lineTo(w, k + 3); c.stroke(); } c.fillStyle = i == 0 ? '#ff4a3d' : '#8e959f'; c.font = '500 26px Inter, sans-serif'; c.fillText('No. ' + String(i + 1).padStart(2, '0') + ' · ' + p.kind, 40, 72); c.fillStyle = '#eef0f3'; c.font = '600 46px "Inter Tight", Inter, sans-serif'; wrapText(c, p.title, 40, 170, 430, 54); c.fillStyle = 'rgba(255,255,255,.2)'; c.fillRect(40, h - 70, 430, 2); });
    const lab = new THREE.Mesh(new THREE.PlaneGeometry(bw - .05, bd - .05), new THREE.MeshStandardMaterial({ map: t, roughness: .55 })); lab.rotation.x = -Math.PI / 2;
    const band = new THREE.Mesh(new THREE.BoxGeometry(.03, .074, bd + .002), M(i == 0 ? 0xff4a3d : 0x2a2d32, { roughness: .6 })); band.position.x = bw / 2 - .12;
    const inner = new THREE.Group(); inner.add(cover, paper, lab, band); cover.position.y = paper.position.y = .036; lab.position.y = .0715; band.position.y = .036; g.add(inner);
    g.userData = { i, inner, go: '/writing/' + p.slug, slug: p.slug, lift: 0, base: g.position.clone() }; [cover, lab].forEach(o => { o.userData.owner = g; pick.push(o); });
    scene.add(g); books.push(g);
  });
  const pen = new THREE.Mesh(new THREE.CylinderGeometry(.012, .012, .5, 12), M(0xb9c0ca, { metalness: 1, roughness: .2 })); pen.rotation.set(0, .4, Math.PI / 2); pen.position.set(-4.4, .013, .5); shadowy(pen); scene.add(pen);

  /* data station: specimen jars with real glass */
  const prof = [[0, 0], [.19, 0], [.205, .02], [.205, .74], [.19, .79], [.135, .83], [.135, .92], [.155, .94], [.155, .97]].map(a => new THREE.Vector2(a[0], a[1]));
  const jarG = new THREE.LatheGeometry(prof, 64);
  const glass = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: .04, metalness: 0, transmission: 1, thickness: .04, ior: 1.45, clearcoat: 1, clearcoatRoughness: .04, envMapIntensity: 1.4, side: THREE.DoubleSide, transparent: false });
  const liqG = new THREE.CylinderGeometry(.182, .182, 1, 48); liqG.translate(0, .5, 0);
  const corkG = new THREE.CylinderGeometry(.13, .12, .1, 32);
  D.datasets.forEach((s, i) => {
    const g = new THREE.Group(); const col = i % 5, row = Math.floor(i / 5); g.position.set(-2.6 + col * .55, .045, -.5 + row * .64);
    const red = i == RI, lv = .12 + .6 * Math.log10(Math.max(2, s.records)) / 4;
    const liq = new THREE.Mesh(liqG, new THREE.MeshPhysicalMaterial({ color: red ? 0xff3b2e : 0xd5dae1, emissive: red ? 0xff2a1c : 0x8a94a3, emissiveIntensity: red ? 1.6 : .25, roughness: .15, transmission: 0, clearcoat: 1 }));
    liq.position.y = .02; liq.scale.y = lv; liq.userData.lv = lv; g.add(liq);
    const gl = new THREE.Mesh(jarG, glass); g.add(gl);
    const ck = shadowy(new THREE.Mesh(corkG, M(0x2a2d32, { roughness: .8 }))); ck.position.y = .97; g.add(ck);
    const t = canvasTex(256, 128, (c, w, h) => { c.fillStyle = '#efede6'; c.fillRect(0, 0, w, h); c.fillStyle = red ? '#d8261b' : '#1a1c20'; c.font = '600 23px "Inter Tight", Inter, sans-serif'; wrapText(c, s.title, 18, 38, 222, 27); });
    const lab = new THREE.Mesh(new THREE.CylinderGeometry(.208, .208, .16, 32, 1, true, -.75, 1.5), new THREE.MeshStandardMaterial({ map: t, roughness: .8, side: THREE.DoubleSide })); lab.position.y = .36; lab.rotation.y = 0; g.add(lab);
    const sh = new THREE.Mesh(new THREE.CylinderGeometry(.19, .19, .9, 16), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false })); sh.position.y = .45; sh.castShadow = true; g.add(sh);
    if (red) { const pl = new THREE.PointLight(0xff3b2e, 1.2, 1.4, 2); pl.position.y = .4; g.add(pl); g.userData.light = pl; }
    g.userData = Object.assign(g.userData, { i, liq, go: s.path, lift: 0, base: g.position.y });
    [gl, lab].forEach(o => { o.userData.owner = g; pick.push(o); }); scene.add(g); jars.push(g);
  });
  const tray = new THREE.Mesh(new RoundedBoxGeometry(3, .045, 1.5, 3, .02), M(0x1a1c20, { metalness: .6, roughness: .3 })); tray.position.set(-1.5, .022, -.18); tray.receiveShadow = true; scene.add(tray);
  // monitor with a live chart
  screen = { c: document.createElement('canvas') }; screen.c.width = 512; screen.c.height = 320; screen.t = new THREE.CanvasTexture(screen.c); screen.t.colorSpace = THREE.SRGBColorSpace;
  const mon = new THREE.Group(); mon.position.set(.55, 0, -.95); mon.rotation.y = -.35;
  const bezel = shadowy(new THREE.Mesh(new RoundedBoxGeometry(1.1, .72, .06, 3, .02), M(0x111214, { roughness: .4, metalness: .4 }))); bezel.position.y = .78; mon.add(bezel);
  const disp = new THREE.Mesh(new THREE.PlaneGeometry(1.02, .64), new THREE.MeshStandardMaterial({ color: 0, emissive: 0xffffff, emissiveMap: screen.t, emissiveIntensity: 1.1 })); disp.position.set(0, .78, .031); mon.add(disp);
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(.03, .03, .45, 12), M(0x2a2d32, { metalness: .9, roughness: .3 })); arm.position.y = .22; mon.add(arm);
  const foot = new THREE.Mesh(new RoundedBoxGeometry(.4, .03, .26, 2, .01), M(0x2a2d32, { metalness: .9, roughness: .3 })); foot.position.y = .015; mon.add(foot);
  scene.add(mon);

  /* collider */
  const C0 = new THREE.Vector3(2.8, .34, 0), RR = 1.15;
  const base = shadowy(new THREE.Mesh(new THREE.CylinderGeometry(1.52, 1.58, .07, 128), M(0x131417, { metalness: .8, roughness: .32 }))); base.position.set(2.8, .035, 0); scene.add(base);
  const grooveT = canvasTex(512, 512, (g, w, h) => { g.fillStyle = '#111'; g.fillRect(0, 0, w, h); g.strokeStyle = '#444'; for (let r = 30; r < 256; r += 18) { g.lineWidth = 1.5; g.beginPath(); g.arc(256, 256, r, 0, 7); g.stroke(); } for (let a = 0; a < 48; a++) { g.save(); g.translate(256, 256); g.rotate(a / 48 * Math.PI * 2); g.fillStyle = a % 4 ? '#333' : '#ff4a3d'; g.fillRect(232, -1, 18, 2); g.restore(); } });
  const deck = new THREE.Mesh(new THREE.CircleGeometry(1.5, 96), new THREE.MeshStandardMaterial({ map: grooveT, metalness: .7, roughness: .35 })); deck.rotation.x = -Math.PI / 2; deck.position.set(2.8, .072, 0); deck.receiveShadow = true; scene.add(deck);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(RR, .08, 48, 256), new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: .03, transmission: 1, thickness: .15, ior: 1.5, clearcoat: 1, envMapIntensity: 1.5 })); ring.rotation.x = Math.PI / 2; ring.position.copy(C0); scene.add(ring);
  const magG = new RoundedBoxGeometry(.28, .26, .26, 3, .035), magM = M(0x24272c, { metalness: .9, roughness: .28 }), coilM = M(0xb87333, { metalness: 1, roughness: .35 });
  const ledM = new THREE.MeshStandardMaterial({ color: 0, emissive: 0xff3b2e, emissiveIntensity: 8 });
  for (let k = 0; k < 12; k++) {
    const a = k / 12 * Math.PI * 2, x = C0.x + Math.cos(a) * RR, z = Math.sin(a) * RR;
    const m = shadowy(new THREE.Mesh(magG, magM)); m.position.set(x, C0.y, z); m.rotation.y = -a; scene.add(m);
    const coil = new THREE.Mesh(new THREE.TorusGeometry(.13, .025, 12, 32), coilM); coil.position.set(x, C0.y, z); coil.rotation.y = -a + Math.PI / 2; scene.add(coil);
    const led = new THREE.Mesh(new THREE.SphereGeometry(.016, 8, 6), ledM); led.position.set(C0.x + Math.cos(a) * (RR + .15), C0.y + .09, Math.sin(a) * (RR + .15)); scene.add(led);
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(.025, .03, .22, 10), magM); leg.position.set(x, .17, z); scene.add(leg);
  }
  // cables from collider to the control panel and monitor
  const cableM = M(0x0c0d0f, { roughness: .55 });
  [[[2.8 + RR, .1, .2], [3.4 + RR, .03, .9], [5.0, .03, .95], [5.4, .03, .3]], [[2.8 - RR, .1, -.3], [1.4, .03, -.9], [.9, .03, -1.0], [.62, .05, -.95]], [[2.8, .1, -RR], [3.2, .03, -1.4], [4.3, .03, -1.3], [4.6, .03, -.9]]].forEach(pts => { const cv = new THREE.CatmullRomCurve3(pts.map(p => new THREE.Vector3(...p))); const c = shadowy(new THREE.Mesh(new THREE.TubeGeometry(cv, 64, .022, 10), cableM)); scene.add(c); });
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(2.35, 2.35), new THREE.MeshBasicMaterial({ color: 0x2a2f36, transparent: true, opacity: 0, depthWrite: false })); plate.rotation.x = -Math.PI / 2; plate.position.set(2.8, 1.11, 0); scene.add(plate);
  const frame = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(2.36, .001, 2.36)), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0 })); frame.position.set(2.8, 1.11, 0); scene.add(frame);

  /* particles */
  const N = 10000, pos = new Float32Array(N * 3), colr = new Float32Array(N * 3), size = new Float32Array(N);
  const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(colr, 3)); geo.setAttribute('size', new THREE.BufferAttribute(size, 1));
  const pmat = new THREE.ShaderMaterial({
    uniforms: { uPR: { value: R.getPixelRatio() }, uGain: { value: 1.7 } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: 'attribute float size;attribute vec3 color;varying vec3 vC;uniform float uPR;void main(){vC=color;vec4 mv=modelViewMatrix*vec4(position,1.0);gl_PointSize=size*uPR*(24.0/-mv.z);gl_Position=projectionMatrix*mv;}',
    fragmentShader: 'varying vec3 vC;uniform float uGain;void main(){float d=length(gl_PointCoord-0.5);float a=smoothstep(0.5,0.0,d);float core=smoothstep(0.2,0.0,d);gl_FragColor=vec4(mix(vC,vec3(1.0),core*0.5)*a*uGain,a);}'
  });
  const pts = new THREE.Points(geo, pmat); pts.frustumCulled = false; scene.add(pts);
  const ang = new Float32Array(N), spd = new Float32Array(N), ro = new Float32Array(N * 2), ts = new Float32Array(N), T = new Float32Array(N * 3), TC = new Float32Array(N * 3), TS = new Float32Array(N), rate = new Float32Array(N);
  const cN = [.5, .56, .68], cR = [1.0, .16, .1], cD = [.05, .055, .07];
  const orbit = i => { const r = RR + ro[i * 2]; return [C0.x + Math.cos(ang[i]) * r, C0.y + ro[i * 2 + 1], Math.sin(ang[i]) * r]; };
  for (let i = 0; i < N; i++) { ang[i] = rnd() * Math.PI * 2; spd[i] = .35 + rnd() * .55; ro[i * 2] = (rnd() - .5) * .1; ro[i * 2 + 1] = (rnd() - .5) * .1; rate[i] = 1.4 + rnd() * 2.8; pos.set(orbit(i), i * 3); TC.set(cN, i * 3); colr.set(cN, i * 3); TS[i] = 1.6; size[i] = 1.6; }
  P = { N, pos, colr, size, geo, ang, spd, ts, T, TC, TS, rate, orbit, state: 'orbit', flowEnd: 0, step: 0, plate, frame, cN, cR, cD, mouth: new THREE.Vector3() };

  /* projects: one bell jar per project in D1 */
  const domeG = new THREE.SphereGeometry(.42, 64, 32, 0, Math.PI * 2, 0, Math.PI / 2);
  const np = D.projects.length, perRow = np > 4 ? Math.ceil(np / 2) : np, pScale = np > 4 ? .78 : 1;
  const shapes = [
    () => new THREE.Mesh(new THREE.TorusKnotGeometry(.13, .038, 220, 24), M(0xeef0f3, { metalness: 1, roughness: .12 })),
    () => new THREE.Mesh(new THREE.IcosahedronGeometry(.17, 0), new THREE.MeshPhysicalMaterial({ color: 0xff4a3d, roughness: .2, flatShading: true, emissive: 0x3a0603, clearcoat: 1 })),
    () => new THREE.Mesh(new THREE.TorusGeometry(.13, .05, 24, 64), M(0xb87333, { metalness: 1, roughness: .25 })),
    () => new THREE.Mesh(new THREE.OctahedronGeometry(.16, 0), M(0xeef0f3, { metalness: .2, roughness: .3, flatShading: true })),
    () => new THREE.Mesh(new THREE.DodecahedronGeometry(.15, 0), M(0x3a3f47, { metalness: .9, roughness: .2, flatShading: true })),
  ];
  D.projects.forEach((p, i) => {
    const row = Math.floor(i / perRow), col = i % perRow, inRow = Math.min(perRow, np - row * perRow);
    const x = 6.4 + (col - (inRow - 1) / 2) * 1.1 * pScale, z = np > 4 ? (row ? .55 : -.55) : 0;
    const g = new THREE.Group(); g.position.set(x, 0, z); g.scale.setScalar(pScale);
    const d = new THREE.Mesh(domeG, glass); d.position.y = .07; d.scale.y = 1.45; g.add(d);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(.05, 16, 12), glass); knob.position.y = .7; g.add(knob);
    const pl = shadowy(new THREE.Mesh(new THREE.CylinderGeometry(.47, .5, .07, 64), M(0x17181b, { metalness: .8, roughness: .3 }))); pl.position.y = .035; g.add(pl);
    const obj = shadowy(shapes[i % shapes.length]()); obj.position.y = .37; g.add(obj);
    g.userData = { i, project: p.id, lift: 0, base: 0, obj }; [d, obj].forEach(o => { o.userData.owner = g; pick.push(o); });
    scene.add(g); bells.push(g);
  });

  /* about: lab badge on a clip stand */
  const badgeT = canvasTex(400, 560, (c, w, h) => { c.fillStyle = '#f2f1ec'; c.fillRect(0, 0, w, h); c.fillStyle = '#ff4a3d'; c.fillRect(0, 0, w, 72); c.fillStyle = '#fff'; c.font = '600 26px Inter, sans-serif'; c.fillText('LAB ACCESS', 30, 46); c.fillStyle = '#16181b'; c.fillRect(30, 110, 140, 170); c.fillStyle = '#d9d7cf'; c.beginPath(); c.arc(100, 175, 34, 0, 7); c.fill(); c.fillRect(56, 222, 88, 58); c.fillStyle = '#16181b'; c.font = '700 44px "Inter Tight", Inter, sans-serif'; c.fillText('Kuldeep', 30, 350); c.fillText('Paul', 30, 398); c.fillStyle = '#555b64'; c.font = '500 22px Inter, sans-serif'; c.fillText('Head of Marketing', 30, 450); c.fillText('Maxim AI', 30, 480); for (let k = 0; k < 24; k++) { c.fillStyle = '#16181b'; c.fillRect(200 + k * 7, 140, k % 3 ? 3 : 5, 110); } });
  const bm = M(0xf2f1ec, { roughness: .4 });
  const badge = shadowy(new THREE.Mesh(new RoundedBoxGeometry(.56, .78, .02, 3, .02), [bm, bm, bm, bm, new THREE.MeshPhysicalMaterial({ map: badgeT, roughness: .35, clearcoat: 1 }), bm]));
  badge.position.set(9.2, .7, 0); scene.add(badge); LAMP.userData.badge = badge; badge.userData.owner = { userData: { go: '/about' } }; pick.push(badge);
  const clip = shadowy(new THREE.Mesh(new THREE.BoxGeometry(.06, .3, .06), M(0x9aa1ab, { metalness: 1, roughness: .25 }))); clip.position.set(9.2, .15, 0); scene.add(clip);
  const stand = shadowy(new THREE.Mesh(new THREE.CylinderGeometry(.2, .22, .04, 40), M(0x17181b, { metalness: .8, roughness: .3 }))); stand.position.set(9.2, .02, 0); scene.add(stand);

  /* dust */
  const dn = 150, dp = new Float32Array(dn * 3), dc = new Float32Array(dn * 3), ds = new Float32Array(dn);
  for (let i = 0; i < dn; i++) { dp.set([(rnd() - .5) * 2.2, rnd() * 3.2, (rnd() - .5) * 2.4], i * 3); dc.set([.12, .11, .1], i * 3); ds[i] = 1 + rnd() * 1.4; }
  const dg = new THREE.BufferGeometry(); dg.setAttribute('position', new THREE.BufferAttribute(dp, 3)); dg.setAttribute('color', new THREE.BufferAttribute(dc, 3)); dg.setAttribute('size', new THREE.BufferAttribute(ds, 1));
  dust = new THREE.Points(dg, pmat.clone()); dust.material.uniforms.uGain.value = .8; dust.frustumCulled = false; scene.add(dust);

  /* post-processing: AO, bloom, depth of field, grade, grain */
  composer = new EffectComposer(R, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new BloomEffect({ intensity: 1.1, luminanceThreshold: .85, luminanceSmoothing: .25, mipmapBlur: true, radius: .72 });
  dof = new DepthOfFieldEffect(camera, { worldFocusDistance: 4, worldFocusRange: 3.2, bokehScale: MOBILE ? 1.6 : 2.4, resolutionScale: .5 });
  dof.target = new THREE.Vector3();
  const ca = new ChromaticAberrationEffect({ offset: new THREE.Vector2(.0006, .0004), radialModulation: true, modulationOffset: .35 });
  const vig = new VignetteEffect({ offset: .28, darkness: .62 });
  const noise = new NoiseEffect({ blendFunction: BlendFunction.SOFT_LIGHT, premultiply: false }); noise.blendMode.opacity.value = .18;
  const tm = new ToneMappingEffect({ mode: ToneMappingMode.AGX });
  const smaa = new SMAAEffect();
  composer.addPass(new EffectPass(camera, dof, bloom));
  composer.addPass(new EffectPass(camera, ca));
  composer.addPass(new EffectPass(camera, tm, vig, noise, smaa));
};

/* ---------------- monitor ---------------- */
const drawScreen = (k = -1) => {
  if (!screen) return;
  const g = screen.c.getContext('2d'), w = 512, h = 320; g.fillStyle = '#0a0c0f'; g.fillRect(0, 0, w, h);
  g.fillStyle = '#7d8693'; g.font = '500 18px Inter, sans-serif'; g.fillText(k < 0 ? 'Record counts (log scale)' : 'Collider · ' + STEPS[k].label, 24, 38);
  if (k < 0) { const n = D.datasets.length, rh = Math.min(24, 250 / n); D.datasets.forEach((s, i) => { const bw = Math.log10(Math.max(2, s.records)) / 4 * 300; g.fillStyle = i == RI ? '#ff4a3d' : '#cfd5dd'; g.fillRect(180, 56 + i * rh, Math.min(bw, 310), rh * .5); g.fillStyle = '#7d8693'; g.font = '13px Inter, sans-serif'; g.fillText(s.title.slice(0, 22), 24, 64 + i * rh); }); }
  else { const s = STEPS[k]; g.fillStyle = s.signal ? '#ff4a3d' : '#eef0f3'; g.font = '600 88px "Inter Tight", Inter, sans-serif'; g.fillText(fmt(s.n), 24, 150); g.fillStyle = '#a8b0bb'; g.font = '18px Inter, sans-serif'; wrapText(g, s.caption, 24, 200, 460, 26); }
  screen.t.needsUpdate = true;
};

/* ---------------- framing ---------------- */
const applyOffset = () => { const w = innerWidth, h = innerHeight; if (view.offX || view.offY) camera.setViewOffset(w, h, view.offX, view.offY, w, h); else camera.clearViewOffset(); camera.updateProjectionMatrix(); };
const fit = () => {
  TAGS.forEach(t => { t.bh = 0; });
  const w = innerWidth, h = innerHeight; R.setSize(w, h, false); composer.setSize(w, h);
  camera.aspect = w / h; camera.zoom = Math.min(1, camera.aspect / (w <= 860 ? 1.0 : 1.5)); applyOffset();
};

/* ---------------- tags: HTML pinned to 3D anchors ---------------- */
const layer = opts.layer;
const TAGS = [];
const tag = (stations, at, kind, html, o = {}) => {
  const el = document.createElement('div'); el.className = 'lab-tag ' + kind + (o.cls ? ' ' + o.cls : ''); el.innerHTML = `<i class="pin"></i><div class="box">${html}</div>`; layer.appendChild(el);
  const t = { el, stations, at: new THREE.Vector3(...at), obj: o.obj || null, dy: o.dy || 0, order: o.order || 0, sheet: !!o.sheet }; TAGS.push(t); return t;
};
const VIEWS = {
  home: { p: [-11.4, 3.9, 8.6], t: [-1.2, 0.3, -0.9], f: 40 },
  writing: { p: [-5.6, 3.3, 4.6], t: [-5.6, 0.1, -0.1], f: 32 },
  data: { p: [-1.5, 2.6, 4.6], t: [-1.5, 0.6, -0.2], f: 32 },
  robots: { p: [2.8, 4.0, 5.4], t: [2.8, 0.85, -0.1], f: 38 },
  projects: { p: [6.4, 2.0, 4.2], t: [6.4, 0.55, 0], f: 32 },
  about: { p: [9.25, 1.5, 2.9], t: [9.2, 0.8, 0], f: 30 },
};
/** Marker point on top of a group of objects: their centre, at height y. */
const anchor = (objs, y, fallback) => {
  if (!objs.length) return fallback;
  const c = objs.reduce((a, o) => [a[0] + o.position.x, a[1] + o.position.z], [0, 0]);
  return [c[0] / objs.length, y, c[1] / objs.length];
};
const buildTags = () => {
  crew.forEach(a => tag(['home', 'writing', 'data', 'robots', 'projects', 'about'], [0, 0, 0], 'label agent', `<b>${esc(a.tip.split(' · ')[0])}</b><span>${esc(a.tip.split(' · ')[1] || '')}</span>`, { obj: a.g, dy: a.dy }));
  tag(['home'], [-4.2, 3.0, -2.2], 'sign', `<p class="lab-h1">${esc(D.name)}</p><p>${esc(D.tagline)}</p><span>${esc(D.role)} · welcome to the lab</span>`);
  [['writing', '/writing', 'Writing', `${D.posts.length} essays`, anchor(books, .12, [-5.6, .1, 0])], ['data', '/data', 'Data', `${D.datasets.length} datasets`, anchor(jars, 1.08, [-1.5, 1.05, 0])], ['robots', D.robots.path, 'Experiment', 'who blocks AI crawlers', [2.8, .62, 0]], ['projects', '/projects', 'Projects', `${D.projects.length} projects`, anchor(bells, .82, [6.4, .82, 0])], ['about', '/about', 'About', 'who runs this lab', [9.2, 1.12, 0]]]
    .forEach(([, href, name, sub, at], i) => tag(['home'], at, 'marker', `<a href="${href}"><b><em>${i + 1}</em>${name}</b><span>${sub}</span></a>`, { order: i + 1 }));
  tag(['writing'], [-5.6, .9, -1.7], 'head', `<b>Writing</b>`);
  books.forEach((b, i) => { const p = D.posts[i]; tag(['writing'], [0, 0, 0], 'label book', `<a href="/writing/${esc(p.slug)}" data-b="${i}"><b>${esc(p.title)}</b><span>${esc(p.kind)}</span></a>`, { obj: b, dy: .22, order: i + 1, cls: i === 0 ? 'hot' : '' }); });
  tag(['data'], [-1.5, 1.5, -1.0], 'head', `<b>Data</b>`);
  jars.forEach((j, i) => { const s = D.datasets[i]; tag(['data'], [0, 0, 0], 'label jar', `<a href="${esc(s.path)}" data-j="${i}"><b>${esc(s.title)}</b></a>`, { obj: j, dy: 1.12 + (i < 5 ? .12 : 0), order: i + 1, cls: i == RI ? 'hot' : '' }); });
  tag(['robots'], [2.8, 1.75, -1.25], 'readout', `<p class="k">Experiment · robots.txt study</p><b class="big" data-num>${fmt(STEPS[0].n)}</b><p data-cap>${esc(STEPS[0].caption)}</p>`, { sheet: true });
  tag(['robots'], [2.8, .08, 1.5], 'console', `<div class="steps" role="group" aria-label="Sort the particles">${STEPS.map((s, i) => `<button type="button" data-k="${i}" aria-pressed="${i == 0}">${esc(s.label)}</button>`).join('')}</div>`, { order: 2, sheet: true });
  bells.forEach((b, i) => { const p = D.projects[i]; tag(['projects'], [0, 0, 0], 'label bell', `<button type="button" data-project="${p.id}"><b>${esc(p.title)}</b><span>${esc((p.description || '').slice(0, 90))}</span></button>`, { obj: b, dy: 1.0 * b.scale.y, order: i + 1 }); });
};
const V3 = new THREE.Vector3();
const placeTags = () => {
  const w = innerWidth, h = innerHeight, small = w <= 860;
  for (const t of TAGS) if (!t.bh && (t.el.classList.contains('on') || t.el.classList.contains('out'))) { t.bh = t.el.lastElementChild.offsetHeight; t.bw = t.el.lastElementChild.offsetWidth; }
  for (const t of TAGS) {
    const cl = t.el.classList; if (!cl.contains('on') && !cl.contains('out')) continue;
    if (t.obj) V3.set(t.obj.position.x, t.obj.position.y + t.dy + (t.obj.userData.inner ? t.obj.userData.inner.position.y : 0), t.obj.position.z); else V3.copy(t.at);
    V3.project(camera);
    let x = (V3.x * .5 + .5) * w, y = (-V3.y * .5 + .5) * h, hide = V3.z > 1;
    const bh = t.bh || 0;
    if (cl.contains('marker')) { if (x < 50 || x > w - 50) hide = true; }
    else if (cl.contains('label')) { x = Math.max(70, Math.min(w - 70, x)); y = Math.max(bh + (small ? 120 : 136), Math.min(h - 160, y)); }
    if (cl.contains('sign') || cl.contains('head') || cl.contains('readout')) y = Math.max(y, bh + (small ? 84 : 110));
    if (cl.contains('sign')) { const bw2 = (t.bw || 0) / 2; x = Math.max(bw2 + 8, Math.min(w - bw2 - 8, x)); }
    if (cl.contains('console')) y = Math.min(y, h - bh - (small ? 84 : 96) - view.offY * 2);
    const tf = `translate3d(${x.toFixed(1)}px,${y.toFixed(1)}px,0)`; if (tf !== t.tf) { t.el.style.transform = tf; t.tf = tf; } const vis = hide ? 'hidden' : ''; if (vis !== t.vis) { t.el.style.visibility = vis; t.vis = vis; }
  }
};
const tagVisible = t => t.stations.includes(station) && (!sheetOpen || (t.sheet && innerWidth > 860));
const showTags = () => { TAGS.forEach(t => { const v = tagVisible(t); if (v && !t.el.classList.contains('on')) { t.el.classList.remove('out'); t.el.style.transitionDelay = (RM ? 0 : t.order * .06) + 's'; t.el.classList.add('on'); } else if (!v && t.el.classList.contains('on')) hideTag(t); }); };
const hideTag = t => { t.el.classList.remove('on'); t.el.classList.add('out'); t.el.style.transitionDelay = '0s'; setTimeout(() => t.el.classList.remove('out'), 400); };
const hideTags = () => TAGS.forEach(t => { if (t.el.classList.contains('on')) hideTag(t); });

/* ---------------- routing + choreography ---------------- */
let tl = null, first = true;
const viewFor = () => {
  const b = focus.post != null ? books.find(x => x.userData.slug === focus.post) : null;
  // browsing: stay at the stop and turn towards the item; reading: come close
  const near = (o, V) => { const p = o.position; return { p: [p.x * .55 + V.p[0] * .45, V.p[1] - .15, V.p[2] - .3], t: [p.x, V.t[1], p.z * .5 + V.t[2] * .5], f: V.f - 1 }; };
  if (b && !focus.open) return near(b, VIEWS.writing);
  if (b) { const p = b.position; return { p: [p.x + .7, 2.6, p.z + 3.9], t: [p.x, .4, p.z], f: 32 }; }
  const j = focus.dataset != null && station === 'data' ? jars[focus.dataset] : null;
  if (j && !focus.open) return near(j, VIEWS.data);
  if (j) { const p = j.position; return { p: [p.x + .3, 1.9, p.z + 2.9], t: [p.x, .55, p.z], f: 30 }; }
  const bj = focus.project != null && station === 'projects' ? bells[focus.project] : null;
  if (bj && !focus.open) return near(bj, VIEWS.projects);
  if (bj) { const p = bj.position; return { p: [p.x + .2, 1.5, p.z + 2.6], t: [p.x, .45, p.z], f: 32 }; }
  return VIEWS[station];
};
const moveCamera = near => {
  const v = viewFor(), dur = first ? (RM ? 0 : 3.6) : near ? (RM ? 0 : 1.1) : DUR;
  if (tl) tl.kill(); tl = gsap.timeline(); if (!near) hideTags();
  const st = { k: 0 }, p0 = CAM.p.clone(), t0 = CAM.t.clone(), f0 = CAM.f, p1 = new THREE.Vector3(...v.p), t1 = new THREE.Vector3(...v.t), dist = p0.distanceTo(p1);
  tl.to(st, { k: 1, duration: dur, ease: first ? 'expo.inOut' : 'power3.inOut', onUpdate() { const k = st.k; CAM.p.lerpVectors(p0, p1, k); CAM.t.lerpVectors(t0, t1, k); CAM.p.y += Math.sin(Math.PI * k) * Math.min(1.2, dist * .13); CAM.f = f0 + (v.f - f0) * k + Math.sin(Math.PI * k) * (dist > .5 ? 5 : 0); } }, 0);
  if (!near) tl.add(showTags, RM ? 0 : dur * (first ? .7 : .62)); else gsap.delayedCall(RM ? 0 : .3, showTags);
  const lx = STATION_X[station];
  gsap.to(LAMP.position, { x: lx, duration: dur * 1.15, ease: 'power2.inOut' });
  if (Math.abs(LAMP.position.x - lx) > .3) gsap.fromTo(LAMP.rotation, { z: 0 }, { z: RM ? 0 : (lx > LAMP.position.x ? -.12 : .12), duration: dur * .45, ease: 'power2.out', yoyo: true, repeat: 1 });
  gsap.to(dof.cocMaterial, { worldFocusRange: station === 'robots' ? 6 : station === 'home' ? 8 : 3.4, duration: RM ? 0 : dur });
  first = false; return dur;
};
const setRoute = r => {
  const prev = station, prevFocus = { ...focus };
  station = r.station; focus = { post: r.post ?? null, dataset: r.dataset ?? null, project: r.project ?? null, open: !!r.open };
  if (prev === station && prevFocus.post === focus.post && prevFocus.dataset === focus.dataset && prevFocus.project === focus.project && prevFocus.open === focus.open) return;
  const near = prev === station;
  const dur = moveCamera(near);
  const fo = focus.post != null ? books.find(b => b.userData.slug === focus.post) : focus.dataset != null && station === 'data' ? jars[focus.dataset] : focus.project != null && station === 'projects' ? bells[focus.project] : null;
  TAGS.forEach(t => { if (t.obj) t.el.classList.toggle('sel', t.obj === fo); });
  selObj = fo; if (!near) { hover(null); hoverAgent(null); }
  books.forEach(b => { const o = focus.open && focus.post != null && b.userData.slug === focus.post; gsap.to(b.userData.inner.position, { y: o ? .38 : 0, duration: RM ? 0 : 1.3, ease: 'power3.inOut', delay: o && !near ? dur * .4 : 0 }); gsap.to(b.userData.inner.rotation, { x: o ? .7 : 0, duration: RM ? 0 : 1.3, ease: 'power3.inOut', delay: o && !near ? dur * .4 : 0 }); });
  const rl = jars[RI].userData.liq;
  if (station === 'robots' && prev !== 'robots') {
    if (prev === 'data') pour(dur); else { P.state = 'orbit'; gsap.delayedCall(RM ? 0 : dur * .9, () => sortTo(0)); }
    gsap.to(P.plate.material, { opacity: .45, duration: RM ? 0 : 1, delay: dur * .6 }); gsap.to(P.frame.material, { opacity: .35, duration: RM ? 0 : 1, delay: dur * .6 });
  } else if (station !== 'robots') {
    if (P.state !== 'orbit') { P.state = 'orbit'; for (let i = 0; i < P.N; i++) { P.TC.set(P.cN, i * 3); P.TS[i] = 1.6; } }
    gsap.to(P.plate.material, { opacity: 0, duration: RM ? 0 : .6 }); gsap.to(P.frame.material, { opacity: 0, duration: RM ? 0 : .6 });
    if (rl.scale.y < rl.userData.lv - .01) gsap.to(rl.scale, { y: rl.userData.lv, duration: RM ? 0 : 1.8, ease: 'power2.out', delay: station === 'data' ? dur * .6 : 0 });
    drawScreen(-1);
  }
};
const setSheet = (open, side, size) => {
  sheetOpen = open;
  const w = innerWidth; const tx = open && side === 'right' ? Math.min(size, w * .6) / 2 : 0, ty = open && side === 'bottom' ? size / 2 : 0;
  gsap.to(view, { offX: tx, offY: ty, duration: RM ? 0 : 1.1, ease: 'power3.inOut', onUpdate: applyOffset });
  showTags();
};
const pour = dur => {
  const j = jars[RI], rl = j.userData.liq, now = clock + (RM ? 0 : dur * .55);
  P.mouth.set(j.position.x, j.position.y + 1.0, j.position.z);
  P.state = 'flow'; for (let i = 0; i < P.N; i++) P.ts[i] = now + (RM ? 0 : (i / P.N) * 1.7 + rnd() * .15);
  P.flowEnd = now + (RM ? 0 : 2.9);
  gsap.to(rl.scale, { y: .04, duration: RM ? 0 : 1.8, ease: 'power1.in', delay: RM ? 0 : dur * .55 });
  gsap.fromTo(j.userData, { pour: 0 }, { pour: .14, duration: RM ? 0 : .5, yoyo: true, repeat: 1, delay: RM ? 0 : dur * .35, ease: 'power2.inOut', overwrite: true });
};
const sortTo = k => {
  if (station !== 'robots') return; const s = STEPS[k];
  layer.querySelectorAll('.steps button').forEach((b, i) => b.setAttribute('aria-pressed', String(i == k)));
  const el = layer.querySelector('[data-num]'), o = { v: +el.textContent.replace(/,/g, '') || 0 };
  gsap.to(o, { v: s.n, duration: RM ? 0 : 1.3, ease: 'power3.out', onUpdate() { el.textContent = fmt(o.v); } }); el.classList.toggle('sig', s.signal); layer.querySelector('[data-cap]').textContent = s.caption;
  P.step = k; P.state = 'grid'; drawScreen(k);
  // scale the study's counts onto the 10,000 particles
  const scale = P.N / STEPS[0].n, a = Math.round(s.hit * scale), pool = Math.round(s.pool * scale);
  for (let i = 0; i < P.N; i++) {
    const gx = i % 100, gz = Math.floor(i / 100), hit = k == 0 || i < a, inPool = i < pool;
    P.T[i * 3] = 2.8 + (gx - 49.5) * .0228; P.T[i * 3 + 2] = (gz - 49.5) * .0228;
    P.T[i * 3 + 1] = 1.12 + (hit && k > 0 ? .3 + ((i * 7919) % 17) * .005 : 0) + (inPool ? 0 : -.05);
    P.TC.set(k == 0 ? P.cN : hit ? P.cR : inPool ? P.cN : P.cD, i * 3); P.TS[i] = hit && k > 0 ? 1.5 : inPool ? 1.1 : .7;
    P.rate[i] = 1.4 + ((i * 2654435761) % 1000) / 1000 * 2.8;
  }
};

/* ---------------- input ---------------- */
let hovered = null, selObj = null, crew = [], agentHl = null;
const tagFor = g => TAGS.find(t => t.obj === g);
const hover = g => {
  if (hovered === g) return;
  if (hovered) { const t = tagFor(hovered); if (t) t.el.classList.remove('hl'); }
  hovered = g; if (g) { const t = tagFor(g); if (t) t.el.classList.add('hl'); }
};
const hoverAgent = g => { if (agentHl === g) return; if (agentHl) { const t = tagFor(agentHl); if (t) t.el.classList.remove('hl'); } agentHl = g; if (g) { const t = tagFor(g); if (t) t.el.classList.add('hl'); } };
on(layer, 'mouseover', e => { const a = e.target.closest('[data-j],[data-b]'); hover(a ? (a.dataset.j != null ? jars[+a.dataset.j] : books[+a.dataset.b]) : null); });
on(layer, 'click', e => {
  const b = e.target.closest('.steps button'); if (b) { sortTo(+b.dataset.k); return; }
  const pj = e.target.closest('[data-project]'); if (pj) { opts.openProject(+pj.dataset.project); return; }
  const a = e.target.closest('a[href^="/"]'); if (a && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); opts.navigate(a.getAttribute('href')); }
});
const ray = new THREE.Raycaster(), ndc = new THREE.Vector2(); let downX = null, downX0 = 0, moved = 0, dragSlop = 8;
const hitAt = (x, y) => { ndc.set(x / innerWidth * 2 - 1, -(y / innerHeight * 2 - 1)); ray.setFromCamera(ndc, camera); const h = ray.intersectObjects(pick, false)[0]; return h && h.object.userData.owner; };
on(window, 'pointermove', e => {
  mouse.x = e.clientX / innerWidth * 2 - 1; mouse.y = e.clientY / innerHeight * 2 - 1;
  if (downX != null) { dragX += (e.clientX - downX) * .0015; moved += Math.abs(e.clientX - downX); downX = e.clientX; }
  if (e.target !== opts.canvas || e.pointerType !== 'mouse') return; const o = hitAt(e.clientX, e.clientY); hover(o && o.userData.base !== undefined ? o : null); hoverAgent(o && o.userData.agent ? o : null); opts.canvas.style.cursor = o && !o.userData.agent ? 'pointer' : '';
});
// mouse only: on touch, pointerleave fires right after every tap and used to wipe the title the tap had just shown
on(opts.canvas, 'pointerleave', e => { if (e.pointerType === 'mouse') { hover(null); hoverAgent(null); } });
on(opts.canvas, 'pointerdown', e => { downX = downX0 = e.clientX; moved = 0; dragSlop = e.pointerType === 'mouse' ? 8 : 18; });
on(window, 'pointerup', e => {
  const dx = e.clientX - downX0, wasDrag = moved > dragSlop; downX = null;
  if (e.target !== opts.canvas) return;
  if (wasDrag) { if (Math.abs(dx) > 70) opts.walk(dx < 0 ? 1 : -1); return; }
  const o = hitAt(e.clientX, e.clientY); if (!o) { hover(null); hoverAgent(null); return; }
  // touch has no hover: the first tap shows the title, the next one opens
  if (o.userData.agent) { hoverAgent(o); return; }
  if (e.pointerType !== 'mouse' && hovered !== o && o.userData.base !== undefined) { hover(o); return; }
  if (o.userData.project != null) opts.openProject(o.userData.project); else if (o.userData.go) opts.navigate(o.userData.go);
});
on(window, 'resize', fit);

/* ---------------- frame loop ---------------- */
const tick = dt => {
  clock += dt;
  mouse.sx += (mouse.x - mouse.sx) * Math.min(1, dt * 1.5); mouse.sy += (mouse.y - mouse.sy) * Math.min(1, dt * 1.5); dragX *= Math.pow(.2, dt);
  camera.position.copy(CAM.p); camera.position.x += mouse.sx * .06 + dragX * 2; camera.position.y += -mouse.sy * .03;
  camera.fov = CAM.f; camera.updateProjectionMatrix(); camera.lookAt(CAM.t);
  dof.target.copy(CAM.t);
  spot.intensity = Math.min(spot.intensity + dt * (RM ? 999 : 30), 42); bulbMat.emissiveIntensity = spot.intensity / 3.2;
  LAMP.userData.cone.material.opacity = .07 * Math.min(1, spot.intensity / 42);
  // lifts follow state every frame (hovered, focused), so nothing can be left raised by an interrupted tween
  const kl = RM ? 1 : Math.min(1, dt * 9), ease = (o, to) => { o.userData.lift += (to - o.userData.lift) * kl; };
  books.forEach(b => { ease(b, (b === hovered ? .07 : 0) + (!focus.open && b === selObj ? .12 : 0)); b.position.y = b.userData.lift; });
  jars.forEach((j, i) => { ease(j, (j === hovered ? .12 : 0) + (station === 'data' && focus.dataset === i && i !== RI ? .14 : 0)); j.position.y = j.userData.base + j.userData.lift + (j.userData.pour || 0); });
  bells.forEach((b, i) => { ease(b, (b === hovered ? .07 : 0) + (station === 'projects' && focus.project === i ? .1 : 0)); b.position.y = b.userData.lift; b.userData.obj.rotation.set(clock * (.3 + i * .07), clock * (.6 + i * .05), 0); });
  const jl = jars[RI].userData.light; if (jl) jl.intensity = 1.2 * jars[RI].userData.liq.scale.y / jars[RI].userData.liq.userData.lv;
  LAMP.userData.badge.rotation.y = Math.sin(clock * .5) * .14;
  if (!RM) crew.forEach(a => a.update(clock, dt));
  const dp = dust.geometry.attributes.position.array; for (let i = 0; i < dp.length; i += 3) { dp[i + 1] += dt * .05; if (dp[i + 1] > 3.2) dp[i + 1] = 0; dp[i] += Math.sin(clock * .3 + i) * dt * .012; }
  dust.position.x = LAMP.position.x; dust.geometry.attributes.position.needsUpdate = true;
  const { N, pos, colr, size, ang, spd, ts, T, TC, TS, rate } = P, st = P.state, Mo = P.mouth;
  for (let i = 0; i < N; i++) {
    const i3 = i * 3; let tx, ty, tz, k;
    if (st === 'grid') { tx = T[i3]; ty = T[i3 + 1]; tz = T[i3 + 2]; k = Math.min(1, dt * rate[i]); }
    else {
      ang[i] += dt * spd[i] * (st === 'flow' ? 1.8 : 1); const o = P.orbit(i); tx = o[0]; ty = o[1]; tz = o[2]; k = Math.min(1, dt * 3);
      if (st === 'flow') {
        const u = (clock - ts[i]) / 1.15;
        if (u < 0) { pos[i3] = Mo.x; pos[i3 + 1] = Mo.y - .5; pos[i3 + 2] = Mo.z; size[i] = 0; continue; }
        if (u < 1) { const e = u < .5 ? 2 * u * u : 1 - Math.pow(-2 * u + 2, 2) / 2, a1 = 1 - e, mx = (Mo.x + tx) / 2, my = Math.max(Mo.y, ty) + 1.4, mz = (Mo.z + tz) / 2 + .35, sw = Math.sin(i) * .12 * Math.sin(Math.PI * u);
          pos[i3] = a1 * a1 * Mo.x + 2 * a1 * e * mx + e * e * tx; pos[i3 + 1] = a1 * a1 * Mo.y + 2 * a1 * e * my + e * e * ty + sw; pos[i3 + 2] = a1 * a1 * Mo.z + 2 * a1 * e * mz + e * e * tz + sw;
          size[i] = 1.3; colr[i3] = 1; colr[i3 + 1] = .18; colr[i3 + 2] = .12; continue; }
      }
    }
    pos[i3] += (tx - pos[i3]) * k; pos[i3 + 1] += (ty - pos[i3 + 1]) * k; pos[i3 + 2] += (tz - pos[i3 + 2]) * k;
    const kc = Math.min(1, dt * 2.4); colr[i3] += (TC[i3] - colr[i3]) * kc; colr[i3 + 1] += (TC[i3 + 1] - colr[i3 + 1]) * kc; colr[i3 + 2] += (TC[i3 + 2] - colr[i3 + 2]) * kc; size[i] += (TS[i] - size[i]) * kc;
  }
  if (st === 'flow' && clock > P.flowEnd + .9) { P.state = 'orbit'; gsap.delayedCall(RM ? 0 : .6, () => sortTo(0)); }
  P.geo.attributes.position.needsUpdate = true; P.geo.attributes.color.needsUpdate = true; P.geo.attributes.size.needsUpdate = true;
  composer.render(dt);
  placeTags();
};

/* ---------------- boot ---------------- */
build(); crew = buildAgents(scene, { pick, shadows: !MOBILE }); if (RM) crew.forEach(a => a.update(1, 0)); buildTags(); drawScreen(-1); fit();
// one clock: frames are drawn from GSAP's ticker, right after tweens update, so the camera never lags a frame behind
const loop = (time, deltaTime) => { if (disposed || document.hidden) return; tick(Math.min(deltaTime / 1000, .05)); };
gsap.ticker.add(loop);

return {
  setRoute,
  setStep: k => sortTo(k),
  setSheet,
  dispose() {
    disposed = true; gsap.ticker.remove(loop); killers.forEach(k => k()); if (tl) tl.kill(); gsap.globalTimeline.clear();
    TAGS.forEach(t => t.el.remove());
    scene.traverse(o => { if (o.geometry) o.geometry.dispose(); const m = o.material; (Array.isArray(m) ? m : m ? [m] : []).forEach(x => { for (const k in x) if (x[k] && x[k].isTexture) x[k].dispose(); x.dispose(); }); });
    composer.dispose(); R.dispose();
  },
};
}
