// Ciclista 3D low-poly desenhado com three.js dentro do MapLibre (camada customizada).
// Eixos do modelo (metros): +X direita, +Y cima, +Z frente.
import * as THREE from './vendor/three.module.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);
const mat = color => new THREE.MeshLambertMaterial({ color });

function tube(a, b, r, material) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 1, 10), material);
  place(m, a, b);
  return m;
}
function place(mesh, a, b) {
  const d = b.clone().sub(a);
  mesh.position.copy(a).addScaledVector(d, 0.5);
  mesh.scale.set(1, d.length(), 1);
  mesh.quaternion.setFromUnitVectors(UP, d.normalize());
}
function ball(p, r, material) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), material);
  m.position.copy(p);
  return m;
}
// articulação (joelho) entre o quadril e o pé, dobrando para a frente
function knee(hip, foot, l1, l2) {
  const d = foot.clone().sub(hip);
  const len = Math.min(d.length(), l1 + l2 - 0.001);
  d.normalize();
  const along = (l1 * l1 - l2 * l2 + len * len) / (2 * len);
  const off = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  const side = V(0, -d.z, d.y).normalize();
  if (side.z < 0) side.negate();
  return hip.clone().addScaledVector(d, along).addScaledVector(side, off);
}

export function buildCyclist() {
  const g = new THREE.Group();
  const frame = mat(0xff5a1f), tire = mat(0x15171c), metal = mat(0xc9d1d9),
    jersey = mat(0x1fb6ff), shorts = mat(0x202634), skin = mat(0xd8a070), helmet = mat(0xf5f7fa);
  const R = 0.34;
  const rear = V(0, R, -0.52), front = V(0, R, 0.55), bb = V(0, 0.3, -0.08),
    seat = V(0, 0.88, -0.25), headTop = V(0, 0.9, 0.35), headLow = V(0, 0.74, 0.4);

  const wheels = [rear, front].map(c => {
    const w = new THREE.Group();
    w.position.copy(c);
    const t = new THREE.Mesh(new THREE.TorusGeometry(R - 0.025, 0.028, 8, 32), tire);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(R - 0.065, 0.012, 6, 32), metal);
    t.rotation.y = rim.rotation.y = Math.PI / 2;
    w.add(t, rim);
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 4, v = V(0, Math.cos(a), Math.sin(a)).multiplyScalar(R - 0.06);
      w.add(tube(v, v.clone().negate(), 0.006, metal));
    }
    g.add(w);
    return w;
  });

  for (const [a, b, r] of [[rear, bb, .018], [rear, seat, .016], [bb, seat, .024], [bb, headLow, .028],
    [seat, headTop, .022], [headLow, headTop, .03], [headLow, front, .022]]) g.add(tube(a, b, r, frame));
  g.add(tube(V(0, 0.88, -0.25), V(0, 0.95, -0.27), 0.015, metal));
  g.add(tube(V(0, 0.95, -0.38), V(0, 0.95, -0.16), 0.035, tire));      // selim
  g.add(tube(headTop, V(0, 0.99, 0.42), 0.015, metal));
  g.add(tube(V(-0.22, 0.99, 0.42), V(0.22, 0.99, 0.42), 0.018, tire)); // guidão

  const hipC = V(0, 1.0, -0.24), chest = V(0, 1.4, 0.17);
  g.add(tube(hipC, chest, 0.125, jersey), ball(chest, 0.14, jersey), ball(hipC, 0.12, shorts));
  g.add(tube(chest, V(0, 1.52, 0.27), 0.05, skin));
  g.add(ball(V(0, 1.6, 0.3), 0.115, skin));
  const h = ball(V(0, 1.66, 0.29), 0.13, helmet);
  h.scale.set(1, 0.75, 1.25);
  g.add(h);
  for (const x of [-1, 1]) {
    const sh = V(x * 0.15, 1.38, 0.17), el = V(x * 0.21, 1.14, 0.25), hand = V(x * 0.19, 1.0, 0.42);
    g.add(tube(sh, el, 0.05, jersey), tube(el, hand, 0.038, skin), ball(el, 0.048, skin), ball(hand, 0.045, tire));
  }

  const legs = [-1, 1].map(x => {
    const leg = {
      x, hip: V(x * 0.1, 1.0, -0.24),
      thigh: tube(V(0, 0, 0), UP, 0.07, shorts), shin: tube(V(0, 0, 0), UP, 0.045, skin),
      crank: tube(V(0, 0, 0), UP, 0.014, metal), knee: ball(V(0, 0, 0), 0.06, skin),
      shoe: new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.06, 0.2), helmet),
    };
    g.add(leg.thigh, leg.shin, leg.crank, leg.knee, leg.shoe);
    return leg;
  });

  let crank = 0;
  /** avança a animação: velocidade em m/s, dt em segundos */
  function animate(speed, dt) {
    if (speed > 0.3) {
      wheels.forEach(w => w.rotation.x += speed / R * dt);
      crank += Math.min(speed * 1.1, 10) * dt;
    }
    for (const l of legs) {
      const a = crank + (l.x > 0 ? 0 : Math.PI);
      const axle = V(l.x * 0.09, bb.y, bb.z);
      const pedal = V(l.x * 0.13, bb.y + Math.cos(a) * 0.17, bb.z + Math.sin(a) * 0.17);
      const foot = pedal.clone().add(V(0, 0.07, 0));
      const k = knee(l.hip, foot, 0.46, 0.46);
      place(l.thigh, l.hip, k);
      place(l.shin, k, foot);
      place(l.crank, axle, pedal);
      l.knee.position.copy(k);
      l.shoe.position.copy(pedal).add(V(0, 0.04, 0.03));
    }
  }
  animate(0, 0);
  return { group: g, animate };
}

/**
 * Camada do MapLibre. `state` = { pos: [lon, lat] | null, heading, speed }.
 * O ciclista mantém tamanho fixo na tela, para aparecer em qualquer zoom.
 */
export function cyclistLayer(maplibregl, state) {
  const scene = new THREE.Scene(), camera = new THREE.Camera(), { group, animate } = buildCyclist();
  const marker = new THREE.Mesh(new THREE.RingGeometry(0.75, 0.95, 40),
    new THREE.MeshBasicMaterial({ color: 0xff5a1f, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
  marker.rotation.x = -Math.PI / 2;
  marker.position.y = 0.03;
  const rider = new THREE.Group();
  rider.add(group, marker);
  scene.add(rider, new THREE.HemisphereLight(0xffffff, 0x556070, 2.4));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(2, 4, -1);
  scene.add(sun);

  let renderer, map, last = performance.now();
  return {
    id: 'cyclist', type: 'custom', renderingMode: '3d',
    onAdd(m, gl) {
      map = m;
      renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
    },
    render(gl, args) {
      const now = performance.now(), dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      if (!state.pos) return;
      animate(state.speed, dt);

      const [lon, lat] = state.pos;
      const ele = map.getTerrain() ? map.queryTerrainElevation(state.pos) || 0 : 0;
      const mc = maplibregl.MercatorCoordinate.fromLngLat(state.pos, ele);
      const metersPerPx = 40075016.686 * Math.cos(lat * Math.PI / 180) / (512 * 2 ** map.getZoom());
      const scale = mc.meterInMercatorCoordinateUnits() * Math.max(1, metersPerPx * 62);

      // Mercator: x = leste, y = sul, z = cima. Modelo: +Z = frente.
      const model = new THREE.Matrix4().makeTranslation(mc.x, mc.y, mc.z)
        .scale(V(scale, -scale, scale))
        .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
      rider.rotation.y = (180 - state.heading) * Math.PI / 180;
      camera.projectionMatrix = new THREE.Matrix4()
        .fromArray(args.defaultProjectionData.mainMatrix).multiply(model);

      renderer.resetState();
      // limpa a profundidade para o relevo nunca esconder o ciclista
      renderer.clearDepth();
      renderer.render(scene, camera);
      if (state.speed > 0.3) map.triggerRepaint();
    },
  };
}
