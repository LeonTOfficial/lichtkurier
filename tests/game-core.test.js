'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const core = require('../game-core.js');

test('clamp begrenzt Werte an beiden Seiten', () => {
  assert.equal(core.clamp(-2, 0, 5), 0);
  assert.equal(core.clamp(3, 0, 5), 3);
  assert.equal(core.clamp(9, 0, 5), 5);
});

test('normalize liefert stabile Einheitsvektoren und behandelt Null', () => {
  assert.deepEqual(core.normalize(0, 0), { x: 0, y: 0, length: 0 });
  const vector = core.normalize(3, 4);
  assert.equal(vector.length, 5);
  assert.ok(Math.abs(vector.x - 0.6) < 1e-10);
  assert.ok(Math.abs(vector.y - 0.8) < 1e-10);
});

test('Kreiskollision schließt berührende Ränder ein', () => {
  assert.equal(core.circlesOverlap({ x: 0, y: 0, r: 5 }, { x: 10, y: 0, r: 5 }), true);
  assert.equal(core.circlesOverlap({ x: 0, y: 0, r: 5 }, { x: 10.01, y: 0, r: 5 }), false);
});

test('Frachtmultiplikator wächst kontrolliert und ist auf fünf begrenzt', () => {
  assert.equal(core.cargoMultiplier(0), 1);
  assert.equal(core.cargoMultiplier(2), 1);
  assert.equal(core.cargoMultiplier(3), 2);
  assert.equal(core.cargoMultiplier(9), 4);
  assert.equal(core.cargoMultiplier(999), 5);
});

test('Lieferpunkte validieren Eingaben und verwenden ganzzahlige Fracht', () => {
  assert.equal(core.deliveryScore(7, 3), 2100);
  assert.equal(core.deliveryScore(3.9, 2), 600);
  assert.equal(core.deliveryScore(-5, 4), 0);
  assert.equal(core.deliveryScore('kaputt', 2), 0);
});

test('Schwierigkeitsbonus skaliert Punkte stabil auf Zehnerschritte', () => {
  assert.equal(core.scaledScore(1000, 0.8), 800);
  assert.equal(core.scaledScore(1000, 1), 1000);
  assert.equal(core.scaledScore(1000, 1.35), 1350);
  assert.equal(core.scaledScore(50, 1.35), 70);
  assert.equal(core.scaledScore(-20, 1), 0);
});

test('Speicherzugriffe fallen bei ungültigen Werten oder Fehlern sicher zurück', () => {
  const values = new Map([['score', '420'], ['bad', 'NaN'], ['muted', 'true']]);
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value)
  };
  assert.equal(core.safeReadNumber(storage, 'score', 0), 420);
  assert.equal(core.safeReadNumber(storage, 'bad', 9), 9);
  assert.equal(core.safeReadBoolean(storage, 'muted', false), true);
  assert.equal(core.safeWrite(storage, 'next', 7), true);
  assert.equal(values.get('next'), '7');

  const brokenStorage = {
    getItem: () => { throw new Error('gesperrt'); },
    setItem: () => { throw new Error('gesperrt'); }
  };
  assert.equal(core.safeReadNumber(brokenStorage, 'x', 11), 11);
  assert.equal(core.safeReadBoolean(brokenStorage, 'x', false), false);
  assert.equal(core.safeWrite(brokenStorage, 'x', 1), false);
});

test('Spawnpunkte halten Abstand und Spielfeldrand ein', () => {
  const sequence = [0.5, 0.5, 0, 0, 0.9, 0.9];
  let index = 0;
  const random = () => sequence[index++ % sequence.length];
  const point = core.spawnPointOutsideCircle(random, { width: 1200, height: 720 }, { x: 600, y: 360 }, 150, 40);
  assert.ok(point.x >= 40 && point.x <= 1160);
  assert.ok(point.y >= 40 && point.y <= 680);
  assert.ok(core.distanceSquared(point, { x: 600, y: 360 }) >= 150 * 150);
});

test('HTML bindet alle lokalen Ressourcen und entscheidenden Bedienelemente ein', () => {
  const project = path.resolve(__dirname, '..');
  const html = fs.readFileSync(path.join(project, 'index.html'), 'utf8');
  for (const id of ['gameCanvas', 'startButton', 'resumeButton', 'restartButton', 'difficultyMenuButton', 'difficultySummary', 'soundButton', 'fullscreenButton']) {
    assert.match(html, new RegExp(`id=["']${id}["']`));
  }
  for (const file of ['style.css', 'game-core.js', 'game.js', 'icon.svg']) {
    assert.ok(fs.existsSync(path.join(project, file)), `${file} fehlt`);
    assert.ok(html.includes(file), `${file} ist nicht in index.html eingebunden`);
  }
  assert.doesNotMatch(html, /https?:\/\//i, 'Das Spiel soll keine externen Ressourcen benötigen');
  assert.equal((html.match(/name=["']difficulty["']/g) || []).length, 3, 'Drei Schwierigkeitsstufen werden erwartet');
  assert.match(html, /Bewege die Maus oder das Trackpad zum Lenken/);
});
