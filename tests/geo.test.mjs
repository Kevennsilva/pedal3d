import test from 'node:test';
import assert from 'node:assert/strict';
import { distance, bearing, newRide, addPoint, duration, toGPX } from '../geo.js';
const at = (m, t, extra = {}) => ({ lat: m / 111195, lon: 0, t, acc: 5, ele: 0, ...extra });

test('distância e rumo', () => {
  assert.ok(Math.abs(distance(at(0, 0), at(1000, 0)) - 1000) < 1);
  assert.equal(Math.round(bearing(at(0, 0), at(100, 0))), 0);
  assert.equal(Math.round(bearing(at(0, 0), { lat: 0, lon: 0.001 })), 90);
});
test('soma distância, tempo em movimento e subida', () => {
  const r = newRide(0);
  for (let i = 0; i <= 10; i++) addPoint(r, at(i * 50, i * 10000, { ele: i * 4 }));
  assert.ok(Math.abs(r.distance - 500) < 1);
  assert.equal(r.moving, 100);
  assert.ok(Math.abs(r.maxSpeed - 5) < 0.01);
  assert.equal(r.gain, 40);
});
test('descarta ruído, salto e sinal ruim; pausa não soma', () => {
  const r = newRide(0);
  addPoint(r, at(0, 0));
  assert.equal(addPoint(r, at(1, 1000)), false);
  assert.equal(addPoint(r, at(5000, 2000)), false);
  assert.equal(addPoint(r, at(20, 3000, { acc: 100 })), false);
  addPoint(r, at(900, 600000), true);
  assert.equal(r.distance, 0);
  assert.equal((toGPX(r).match(/<trkseg>/g) || []).length, 2);
});
test('formata duração', () => { assert.equal(duration(65), '01:05'); assert.equal(duration(3661), '1:01:01'); });
