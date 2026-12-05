/*
 * The lab crew: small robots and drones busy with their own jobs around the
 * bench. Pure decoration: they stand behind the bench, in the gaps on it, or
 * fly above it, so they never cover the things a visitor can open. Hovering
 * one shows what it is working on.
 */
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

/**
 * @typedef {{ g: THREE.Group, tip: string, dy: number, update(t: number, dt: number): void }} Agent
 */

/**
 * Build the crew and add it to the scene.
 * @param {THREE.Scene} scene
 * @param {{ pick: THREE.Object3D[], shadows: boolean }} o
 * @returns {Agent[]}
 */
export function buildAgents(scene, o) {
  const shell = new THREE.MeshPhysicalMaterial({ color: 0xe9e7e1, roughness: .38, clearcoat: .6, clearcoatRoughness: .3 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x1b1d21, roughness: .35, metalness: .8 });
  const joint = new THREE.MeshStandardMaterial({ color: 0x5b616b, roughness: .3, metalness: 1 });
  const visorW = new THREE.MeshStandardMaterial({ color: 0, emissive: 0xdfeaff, emissiveIntensity: 2.2 });
  const visorR = new THREE.MeshStandardMaterial({ color: 0, emissive: 0xff4a3d, emissiveIntensity: 2.6 });
  const glow = new THREE.MeshBasicMaterial({ color: 0x9fc4ff, transparent: true, opacity: .55, blending: THREE.AdditiveBlending, depthWrite: false });
  const beamM = new THREE.MeshBasicMaterial({ color: 0xff4a3d, transparent: true, opacity: .12, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  const paper = new THREE.MeshStandardMaterial({ color: 0xeeeae0, roughness: .9 });
  const glass = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: .05, transmission: 1, thickness: .02, transparent: true, opacity: .6 });

  const G = {
    body: new THREE.CapsuleGeometry(.2, .3, 6, 18),
    band: new THREE.TorusGeometry(.205, .016, 8, 40),
    head: new RoundedBoxGeometry(.34, .25, .28, 3, .07),
    visor: new RoundedBoxGeometry(.26, .075, .03, 2, .012),
    ant: new THREE.CylinderGeometry(.008, .008, .12, 6),
    tip: new THREE.SphereGeometry(.022, 10, 8),
    shoulder: new THREE.SphereGeometry(.055, 12, 10),
    arm: new THREE.CapsuleGeometry(.035, .2, 4, 10),
    hand: new THREE.SphereGeometry(.045, 12, 10),
    jet: new THREE.CircleGeometry(.12, 24),
    rotor: new THREE.TorusGeometry(.09, .012, 6, 24),
    blade: new THREE.BoxGeometry(.17, .004, .025),
    beam: new THREE.ConeGeometry(.35, 1, 24, 1, true),
  };
  G.beam.translate(0, -.5, 0);
  const keep = m => { if (o.shadows) m.castShadow = true; return m; };
  const mesh = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); return m; };

  /** A hover-bot: capsule body, head with a visor, two arms on shoulder pivots, a jet under it. */
  const bot = (scale, red) => {
    const g = new THREE.Group(); g.scale.setScalar(scale);
    const body = keep(mesh(G.body, shell, 0, .45)); g.add(body, mesh(G.band, dark, 0, .42).rotateX(Math.PI / 2));
    const head = new THREE.Group(); head.position.y = .93; g.add(head);
    head.add(keep(mesh(G.head, shell)), mesh(G.visor, red ? visorR : visorW, 0, .01, .138), mesh(G.ant, joint, .09, .18, 0), mesh(G.tip, red ? visorR : visorW, .09, .245, 0));
    const arm = side => {
      const a = new THREE.Group(); a.position.set(side * .245, .7, 0); g.add(a);
      a.add(mesh(G.shoulder, joint), keep(mesh(G.arm, shell, 0, -.15, 0)), mesh(G.hand, dark, 0, -.3, 0));
      return a;
    };
    const jet = mesh(G.jet, glow, 0, .05, 0); jet.rotation.x = -Math.PI / 2; g.add(jet);
    [body, head.children[0]].forEach(m => { m.userData.owner = g; o.pick.push(m); });
    g.userData.agent = true;
    return { g, head, armL: arm(-1), armR: arm(1), jet };
  };

  /** A drone: flat body, four spinning rotors, one eye, an optional scan beam. */
  const drone = (beam) => {
    const g = new THREE.Group();
    const b = keep(mesh(new RoundedBoxGeometry(.32, .09, .32, 2, .03), dark)); g.add(b);
    g.add(mesh(G.visor, visorR, 0, 0, .165));
    const rotors = [];
    [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(([x, z]) => {
      const r = new THREE.Group(); r.position.set(x * .2, .05, z * .2); g.add(r);
      r.add(mesh(G.rotor, joint).rotateX(Math.PI / 2)); const bl = mesh(G.blade, shell); r.add(bl); rotors.push(bl);
    });
    let cone = null; if (beam) { cone = mesh(G.beam, beamM, 0, -.05, 0); cone.scale.set(.5, 1.6, .5); g.add(cone); }
    b.userData.owner = g; o.pick.push(b); g.userData.agent = true;
    return { g, rotors, cone };
  };

  /** @type {Agent[]} */
  const crew = [];
  const add = (g, tip, dy, update) => { scene.add(g); crew.push({ g, tip, dy, update }); };
  const S = Math.sin, C = Math.cos;
  const hover = (b, t, ph, base) => { b.g.position.y = base + S(t * 2 + ph) * .012 * b.g.scale.x; b.jet.material.opacity = .4 + S(t * 9 + ph) * .1; };

  // big workers stand on the floor behind the bench; only their upper half shows
  const FLOOR = -2.38, BIG = 2.4, SMALL = .72, TOP = .0;

  // 1. Archivist behind the notebooks, reading one held up
  {
    const b = bot(BIG); b.g.position.set(-8.6, FLOOR, -2.9); b.g.rotation.y = .45;
    const book = keep(mesh(new THREE.BoxGeometry(.22, .3, .04), new THREE.MeshStandardMaterial({ color: 0x16181b, roughness: .6 }), 0, .98, .28)); b.g.add(book);
    add(b.g, 'Agent 01 · proofreading the next essay', 1.25 * BIG, t => {
      hover(b, t, 0, FLOOR);
      b.armL.rotation.set(-2.1, 0, -.3); b.armR.rotation.set(-2.1, 0, .3);
      const flip = Math.max(0, S(t * .9)) ** 8; book.rotation.y = flip * .9;
      b.head.rotation.x = .22 + S(t * .7) * .05; b.head.rotation.y = S(t * .4) * .12;
    });
  }
  // 2. Scribe on the bench between notebooks and data, writing in a pad
  {
    const b = bot(SMALL); b.g.position.set(-3.55, TOP, -1.05); b.g.rotation.y = .35;
    const pad = keep(mesh(new THREE.BoxGeometry(.28, .02, .36), paper, 0, .12, .32)); b.g.add(pad);
    add(b.g, 'Agent 02 · taking notes on growth loops', 1.3 * SMALL, t => {
      hover(b, t, 1, TOP);
      b.armR.rotation.set(-.9 + S(t * 14) * .08, S(t * 3) * .15, .1); b.armL.rotation.set(-.5, 0, -.15);
      b.head.rotation.x = .45 + (S(t * .5) > .92 ? -.5 : 0);
    });
  }
  // 3. Pipette bot behind the jars, dosing a beaker
  {
    const b = bot(SMALL, true); b.g.position.set(-.05, TOP, -1.35); b.g.rotation.y = -.2;
    const beaker = mesh(new THREE.CylinderGeometry(.09, .08, .2, 20, 1, true), glass, 0, .1, .34); b.g.add(beaker);
    const pip = mesh(new THREE.CylinderGeometry(.012, .006, .32, 8), joint, 0, -.42, 0); b.armR.add(pip);
    const drop = mesh(new THREE.SphereGeometry(.025, 10, 8), visorR, 0, 0, .34); b.g.add(drop);
    add(b.g, 'Agent 03 · cleaning a fresh dataset', 1.3 * SMALL, t => {
      hover(b, t, 2, TOP);
      const k = (S(t * 1.6) + 1) / 2; b.armR.rotation.set(-1.0 - k * .25, -.35, .25); b.armL.rotation.set(-.3, 0, -.2);
      b.head.rotation.x = .5; drop.position.y = .5 - ((t * .8) % 1) * .38; drop.visible = k < .4;
    });
  }
  // 4. Analyst at the monitor, pointing at the chart
  {
    const b = bot(SMALL); b.g.position.set(1.25, TOP, -.75); b.g.rotation.y = -.9;
    add(b.g, 'Agent 04 · reading the record counts', 1.3 * SMALL, t => {
      hover(b, t, 3, TOP);
      const pt = S(t * .6) > 0; b.armR.rotation.set(pt ? -1.5 : -.2, 0, pt ? .2 : .1); b.armL.rotation.set(-.2, 0, -.1);
      b.head.rotation.y = -.25 + S(t * .5) * .25; b.head.rotation.x = .05;
    });
  }
  // 5. Collider technician behind the ring, typing at the control panel
  {
    const b = bot(BIG, true); b.g.position.set(4.1, FLOOR, -3.0); b.g.rotation.y = -.35;
    const holo = mesh(new THREE.PlaneGeometry(.5, .28), new THREE.MeshBasicMaterial({ color: 0xff4a3d, transparent: true, opacity: .22, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }), 0, .98, .42); holo.rotation.x = -.35; b.g.add(holo);
    add(b.g, 'Agent 05 · calibrating the collider', 1.25 * BIG, t => {
      hover(b, t, 4, FLOOR);
      b.armL.rotation.set(-1.75 + S(t * 9) * .07, 0, -.2); b.armR.rotation.set(-1.75 + S(t * 9 + 1.7) * .07, 0, .2);
      b.head.rotation.x = .25; b.head.rotation.y = S(t * .35) * .3;
    });
  }
  // 6. Courier walking the back aisle with a crate
  {
    const b = bot(BIG * .8); b.g.position.set(0, FLOOR, -3.75);
    const crate = keep(mesh(new RoundedBoxGeometry(.36, .2, .26, 2, .02), new THREE.MeshStandardMaterial({ color: 0x2a2d32, roughness: .5, metalness: .4 }), 0, .9, .32)); b.g.add(crate);
    crate.add(mesh(new THREE.BoxGeometry(.3, .03, .2), visorW, 0, .1, 0));
    const span = 7.5, speed = .05;
    add(b.g, 'Agent 06 · moving samples to the shelves', 1.25 * BIG, (t, dt) => {
      hover(b, t, 5, FLOOR);
      const u = (t * speed) % 2, x = u < 1 ? -span + u * 2 * span : span - (u - 1) * 2 * span, dir = u < 1 ? 1 : -1;
      b.g.position.x = 1.6 + x; b.g.rotation.y += ((dir > 0 ? Math.PI / 2 : -Math.PI / 2) - b.g.rotation.y) * Math.min(1, dt * 3);
      b.armL.rotation.set(-1.9, 0, -.25); b.armR.rotation.set(-1.9, 0, .25); b.g.rotation.z = S(t * 6) * .015;
    });
  }
  // 7. Polisher beside the bell jars
  {
    const b = bot(SMALL); b.g.position.set(7.75, TOP, -.95); b.g.rotation.y = -.45;
    const cloth = mesh(new THREE.BoxGeometry(.1, .02, .1), visorR, 0, -.34, 0); b.armR.add(cloth);
    add(b.g, 'Agent 07 · polishing the project jars', 1.3 * SMALL, t => {
      hover(b, t, 6, TOP);
      b.armR.rotation.set(-1.25 + S(t * 4) * .2, C(t * 4) * .3, .3); b.armL.rotation.set(-.3, 0, -.15);
      b.head.rotation.y = -.3; b.head.rotation.x = .2; b.g.rotation.z = S(t * 4) * .02;
    });
  }
  // 8. Clerk by the badge, stamping lab passes
  {
    const b = bot(SMALL); b.g.position.set(10.35, TOP, -.7); b.g.rotation.y = -.6;
    const stamp = mesh(new THREE.CylinderGeometry(.04, .05, .08, 12), dark, 0, -.36, 0); b.armR.add(stamp);
    const pass = mesh(new THREE.BoxGeometry(.16, .01, .22), paper, .12, .02, .3); b.g.add(pass);
    add(b.g, 'Agent 08 · issuing visitor badges', 1.3 * SMALL, t => {
      hover(b, t, 7, TOP);
      const c = (t * .7) % 1, k = c < .7 ? Math.min(1, c / .2) : 1 - (c - .7) / .3; b.armR.rotation.set(-.4 - k * .9, -.3, .2);
      b.head.rotation.x = .35; b.armL.rotation.set(-.6, 0, -.2);
    });
  }
  // 9. Archive drone gliding along the shelves with a scan beam
  {
    const d = drone(true); d.g.position.set(0, 2.2, -3.7); d.cone.rotation.x = .5;
    add(d.g, 'Agent 09 · indexing the shelves', .3, (t, dt) => {
      d.g.position.x = 1.6 + S(t * .09) * 9.5; d.g.position.y = 2.3 + S(t * .7) * .15; d.g.rotation.z = C(t * .09) * .12;
      d.rotors.forEach((r, i) => { r.rotation.y += dt * (30 + i); }); d.cone.material.opacity = .08 + S(t * 3) * .04;
    });
  }
  // 10. Scanner drone circling the collider
  {
    const d = drone(true); d.cone.scale.set(.35, 2.1, .35);
    add(d.g, 'Agent 10 · watching the particles', .3, (t, dt) => {
      const a = t * .35; d.g.position.set(2.8 + C(a) * 1.55, 2.25 + S(t * 1.3) * .08, S(a) * 1.0 - .3); d.g.rotation.y = -a;
      d.rotors.forEach((r, i) => { r.rotation.y += dt * (32 + i); });
    });
  }
  // 11. Courier drone ferrying a sample from the jars to the collider
  {
    const d = drone(false);
    const vial = mesh(new THREE.CylinderGeometry(.04, .04, .14, 12), visorR, 0, -.14, 0); d.g.add(vial);
    add(d.g, 'Agent 11 · ferrying a sample to the collider', .3, (t, dt) => {
      const u = (t * .08) % 1, k = u < .5 ? u * 2 : 2 - u * 2, e = k * k * (3 - 2 * k);
      d.g.position.set(-1.5 + e * 4.3, 1.55 + S(e * Math.PI) * .9, -1.6 + S(e * Math.PI) * .3); d.g.rotation.z = (u < .5 ? -1 : 1) * .12 * S(e * Math.PI);
      vial.visible = u < .5; d.rotors.forEach((r, i) => { r.rotation.y += dt * (34 + i); });
    });
  }
  // 12. Greeter by the entrance at the left end
  {
    const b = bot(BIG); b.g.position.set(-9.4, FLOOR, -.6); b.g.rotation.y = .8;
    add(b.g, 'Agent 12 · welcoming visitors', 1.25 * BIG, t => {
      hover(b, t, 8, FLOOR);
      const wave = S(t * .5) > .55; b.armR.rotation.set(wave ? -2.6 : -.2, 0, wave ? .4 + S(t * 8) * .25 : .1); b.armL.rotation.set(-.15, 0, -.1);
      b.head.rotation.y = S(t * .3) * .2;
    });
  }

  return crew;
}
