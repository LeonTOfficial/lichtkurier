(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  root.LichtkurierCore = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function lerp(from, to, amount) {
    return from + (to - from) * amount;
  }

  function distanceSquared(a, b) {
    const dx = a.x - b.x;
    const dy = a.y - b.y;
    return dx * dx + dy * dy;
  }

  function circlesOverlap(a, b) {
    const radius = a.r + b.r;
    return distanceSquared(a, b) <= radius * radius;
  }

  function normalize(x, y) {
    const length = Math.hypot(x, y);
    if (!Number.isFinite(length) || length < 0.00001) return { x: 0, y: 0, length: 0 };
    return { x: x / length, y: y / length, length };
  }

  function cargoMultiplier(cargo) {
    return clamp(1 + Math.floor(Math.max(0, cargo) / 3), 1, 5);
  }

  function deliveryScore(cargo, multiplier) {
    const safeCargo = Math.max(0, Math.floor(Number(cargo) || 0));
    const safeMultiplier = clamp(Math.floor(Number(multiplier) || 1), 1, 5);
    return safeCargo * 100 * safeMultiplier;
  }

  function scaledScore(points, scale) {
    const safePoints = Math.max(0, Number(points) || 0);
    const safeScale = clamp(Number(scale) || 1, 0.1, 10);
    return Math.max(0, Math.round((safePoints * safeScale) / 10) * 10);
  }

  function safeReadNumber(storage, key, fallback) {
    try {
      const parsed = Number(storage.getItem(key));
      return Number.isFinite(parsed) && parsed >= 0 ? parsed : fallback;
    } catch (_error) {
      return fallback;
    }
  }

  function safeReadBoolean(storage, key, fallback) {
    try {
      const value = storage.getItem(key);
      if (value === 'true') return true;
      if (value === 'false') return false;
      return fallback;
    } catch (_error) {
      return fallback;
    }
  }

  function safeWrite(storage, key, value) {
    try {
      storage.setItem(key, String(value));
      return true;
    } catch (_error) {
      return false;
    }
  }

  function spawnPointOutsideCircle(random, bounds, center, minDistance, margin) {
    const rng = typeof random === 'function' ? random : Math.random;
    const edge = Math.max(0, margin || 0);
    for (let attempt = 0; attempt < 60; attempt += 1) {
      const point = {
        x: edge + rng() * Math.max(1, bounds.width - edge * 2),
        y: edge + rng() * Math.max(1, bounds.height - edge * 2)
      };
      if (distanceSquared(point, center) >= minDistance * minDistance) return point;
    }
    return { x: edge, y: edge };
  }

  return {
    clamp,
    lerp,
    distanceSquared,
    circlesOverlap,
    normalize,
    cargoMultiplier,
    deliveryScore,
    scaledScore,
    safeReadNumber,
    safeReadBoolean,
    safeWrite,
    spawnPointOutsideCircle
  };
});
