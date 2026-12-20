(function () {
  'use strict';

  const {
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
  } = window.LichtkurierCore;

  const WORLD = { width: 1200, height: 720 };
  const BEACON = { x: 600, y: 360, r: 58 };
  const STORAGE = {
    legacyBest: 'lichtkurier.bestScore.v1',
    legacyBestDelivery: 'lichtkurier.bestDelivery.v1',
    bestPrefix: 'lichtkurier.bestScore.v2',
    bestDeliveryPrefix: 'lichtkurier.bestDelivery.v2',
    difficulty: 'lichtkurier.difficulty.v1',
    muted: 'lichtkurier.muted.v1'
  };
  const DIFFICULTIES = {
    relaxed: {
      label: 'Entspannt',
      summary: 'Weniger und langsamere Schatten, häufigere Power-ups · Punkte ×0,8.',
      levelSeconds: 30,
      initialEnemyDelay: 4,
      enemyIntervalScale: 1.35,
      enemySpeedScale: .82,
      enemyCapScale: .75,
      powerupMin: 10,
      powerupMax: 14,
      cargoLossRate: .25,
      scoreScale: .8,
      pulserFromLevel: 4,
      thiefFromLevel: 3
    },
    normal: {
      label: 'Normal',
      summary: 'Ausgewogenes Tempo, regelmäßige Power-ups · Punkte ×1.',
      levelSeconds: 22,
      initialEnemyDelay: 3,
      enemyIntervalScale: 1,
      enemySpeedScale: 1,
      enemyCapScale: 1,
      powerupMin: 15,
      powerupMax: 21,
      cargoLossRate: .4,
      scoreScale: 1,
      pulserFromLevel: 3,
      thiefFromLevel: 2
    },
    hard: {
      label: 'Schwer',
      summary: 'Mehr und schnellere Schatten, seltenere Power-ups · Punkte ×1,35.',
      levelSeconds: 17,
      initialEnemyDelay: 2,
      enemyIntervalScale: .76,
      enemySpeedScale: 1.22,
      enemyCapScale: 1.18,
      powerupMin: 19,
      powerupMax: 25,
      cargoLossRate: .55,
      scoreScale: 1.35,
      pulserFromLevel: 2,
      thiefFromLevel: 1
    }
  };
  const MAX_CARGO = 12;
  const COLORS = {
    cyan: '#6cf8ff',
    cyanDeep: '#29c7db',
    gold: '#ffd166',
    pink: '#ff4d8d',
    violet: '#ae7cff',
    pale: '#eaffff',
    dark: '#03101a'
  };

  const canvas = document.getElementById('gameCanvas');
  const context = canvas.getContext('2d', { alpha: false, desynchronized: true });
  const gameSection = document.getElementById('game');

  const ui = {
    score: document.getElementById('scoreValue'),
    cargo: document.getElementById('cargoValue'),
    multiplier: document.getElementById('multiplierValue'),
    level: document.getElementById('levelValue'),
    difficultyBadge: document.getElementById('difficultyBadge'),
    hearts: document.getElementById('heartsValue'),
    menuBest: document.getElementById('menuBestValue'),
    finalScore: document.getElementById('finalScoreValue'),
    finalBest: document.getElementById('finalBestValue'),
    finalDelivery: document.getElementById('finalDeliveryValue'),
    newBest: document.getElementById('newBestMessage'),
    startOverlay: document.getElementById('startOverlay'),
    pauseOverlay: document.getElementById('pauseOverlay'),
    gameOverOverlay: document.getElementById('gameOverOverlay'),
    start: document.getElementById('startButton'),
    resume: document.getElementById('resumeButton'),
    restart: document.getElementById('restartButton'),
    restartFromPause: document.getElementById('restartFromPauseButton'),
    difficultyMenu: document.getElementById('difficultyMenuButton'),
    difficultySummary: document.getElementById('difficultySummary'),
    difficultyInputs: [...document.querySelectorAll('input[name="difficulty"]')],
    sound: document.getElementById('soundButton'),
    soundIcon: document.getElementById('soundIcon'),
    soundLabel: document.getElementById('soundLabel'),
    fullscreen: document.getElementById('fullscreenButton'),
    dashMeter: document.getElementById('dashMeterFill'),
    live: document.getElementById('statusLive')
  };

  const reducedMotionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  let reducedMotion = reducedMotionQuery.matches;
  const storage = (() => {
    try {
      return window.localStorage;
    } catch (_error) {
      return { getItem: () => null, setItem: () => {} };
    }
  })();
  let difficultyKey = (() => {
    try {
      const saved = storage.getItem(STORAGE.difficulty);
      return DIFFICULTIES[saved] ? saved : 'normal';
    } catch (_error) {
      return 'normal';
    }
  })();
  let difficulty = DIFFICULTIES[difficultyKey];
  let bestScore = 0;
  let bestDelivery = 1;
  let muted = safeReadBoolean(storage, STORAGE.muted, false);

  let mode = 'menu';
  let score = 0;
  let cargo = 0;
  let level = 1;
  let elapsed = 0;
  let lastFrameTime = performance.now();
  let enemyTimer = 2.8;
  let fragmentTimer = 0;
  let powerupTimer = 12;
  let slowTimer = 0;
  let magnetTimer = 0;
  let depositCooldown = 0;
  let beaconPulse = 0;
  let cameraShake = 0;
  let banner = { text: '', subtext: '', time: 0, color: COLORS.cyan };
  let runBestDelivery = 1;
  let pointerActive = false;
  let pointerTarget = { x: BEACON.x, y: BEACON.y };

  const viewport = { scale: 1, offsetX: 0, offsetY: 0, dpr: 1 };
  const keys = new Set();
  const fragments = [];
  const enemies = [];
  const powerups = [];
  const particles = [];
  const floatingTexts = [];
  const trail = [];
  const stars = createStars(115);

  const player = {
    x: BEACON.x,
    y: BEACON.y,
    r: 14,
    vx: 0,
    vy: 0,
    facingX: 1,
    facingY: 0,
    hp: 3,
    shield: 0,
    invulnerable: 0,
    dashTimer: 0,
    dashCooldown: 0,
    dashX: 1,
    dashY: 0,
    wasInBeacon: true
  };

  class SoundEngine {
    constructor() {
      this.context = null;
      this.master = null;
      this.muted = muted;
    }

    init() {
      if (this.context) {
        if (this.context.state === 'suspended') this.context.resume().catch(() => {});
        return;
      }
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) return;
      try {
        this.context = new AudioContext();
        this.master = this.context.createGain();
        this.master.gain.value = this.muted ? 0 : 0.16;
        this.master.connect(this.context.destination);
      } catch (_error) {
        this.context = null;
      }
    }

    setMuted(value) {
      this.muted = value;
      if (this.master && this.context) {
        const now = this.context.currentTime;
        this.master.gain.cancelScheduledValues(now);
        this.master.gain.setTargetAtTime(value ? 0 : 0.16, now, 0.018);
      }
    }

    tone(frequency, duration, type, volume, delay, endFrequency) {
      if (!this.context || !this.master || this.muted) return;
      const start = this.context.currentTime + (delay || 0);
      const oscillator = this.context.createOscillator();
      const gain = this.context.createGain();
      oscillator.type = type || 'sine';
      oscillator.frequency.setValueAtTime(Math.max(30, frequency), start);
      if (endFrequency) oscillator.frequency.exponentialRampToValueAtTime(Math.max(30, endFrequency), start + duration);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(Math.max(0.001, volume || 0.1), start + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
      oscillator.connect(gain);
      gain.connect(this.master);
      oscillator.start(start);
      oscillator.stop(start + duration + 0.03);
    }

    play(name, detail) {
      this.init();
      if (name === 'start') {
        this.tone(220, .16, 'sine', .15, 0, 360);
        this.tone(440, .24, 'sine', .12, .12, 660);
      } else if (name === 'collect') {
        const pitch = 420 + Math.min(7, detail || 0) * 55;
        this.tone(pitch, .09, 'sine', .11, 0, pitch * 1.18);
      } else if (name === 'deliver') {
        [0, .08, .16].forEach((delay, index) => this.tone(420 * (1 + index * .28), .2, 'triangle', .12, delay, 560 * (1 + index * .23)));
      } else if (name === 'dash') {
        this.tone(210, .12, 'sawtooth', .055, 0, 620);
      } else if (name === 'hit') {
        this.tone(150, .28, 'sawtooth', .11, 0, 62);
      } else if (name === 'shield') {
        this.tone(520, .22, 'sine', .13, 0, 960);
      } else if (name === 'power') {
        this.tone(330, .13, 'triangle', .12, 0, 700);
        this.tone(660, .18, 'sine', .08, .08, 980);
      } else if (name === 'level') {
        this.tone(260, .18, 'square', .045, 0, 390);
        this.tone(390, .24, 'square', .04, .13, 540);
      } else if (name === 'destroy') {
        this.tone(300, .11, 'square', .05, 0, 105);
      } else if (name === 'gameover') {
        this.tone(290, .55, 'triangle', .1, 0, 90);
        this.tone(180, .7, 'sine', .08, .12, 55);
      }
    }
  }

  const sound = new SoundEngine();

  function createStars(count) {
    let seed = 93721;
    const random = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    return Array.from({ length: count }, () => ({
      x: random() * WORLD.width,
      y: random() * WORLD.height,
      r: .35 + random() * 1.25,
      alpha: .14 + random() * .52,
      phase: random() * Math.PI * 2
    }));
  }

  function resizeCanvas() {
    const rect = canvas.getBoundingClientRect();
    viewport.dpr = Math.min(window.devicePixelRatio || 1, 2);
    const width = Math.max(1, Math.round(rect.width * viewport.dpr));
    const height = Math.max(1, Math.round(rect.height * viewport.dpr));
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    viewport.scale = Math.min(width / WORLD.width, height / WORLD.height);
    viewport.offsetX = (width - WORLD.width * viewport.scale) / 2;
    viewport.offsetY = (height - WORLD.height * viewport.scale) / 2;
  }

  function formatNumber(value) {
    return Math.max(0, Math.round(value)).toLocaleString('de-DE');
  }

  function announce(message) {
    ui.live.textContent = '';
    window.setTimeout(() => { ui.live.textContent = message; }, 25);
  }

  function showOverlay(element, visible) {
    element.classList.toggle('is-visible', visible);
    element.setAttribute('aria-hidden', visible ? 'false' : 'true');
  }

  function showBanner(text, subtext, color) {
    banner = { text, subtext: subtext || '', time: 2.15, color: color || COLORS.cyan };
  }

  function updateSoundButton() {
    ui.sound.setAttribute('aria-pressed', muted ? 'true' : 'false');
    ui.soundIcon.textContent = muted ? '×' : '♪';
    ui.soundLabel.textContent = muted ? 'Ton aus' : 'Ton an';
    ui.sound.title = muted ? 'Ton einschalten (M)' : 'Ton ausschalten (M)';
  }

  function bestScoreKey(key) {
    return `${STORAGE.bestPrefix}.${key}`;
  }

  function bestDeliveryKey(key) {
    return `${STORAGE.bestDeliveryPrefix}.${key}`;
  }

  function loadDifficultyRecords() {
    const legacyScore = difficultyKey === 'normal' ? safeReadNumber(storage, STORAGE.legacyBest, 0) : 0;
    const legacyDelivery = difficultyKey === 'normal' ? safeReadNumber(storage, STORAGE.legacyBestDelivery, 1) : 1;
    bestScore = safeReadNumber(storage, bestScoreKey(difficultyKey), legacyScore);
    bestDelivery = safeReadNumber(storage, bestDeliveryKey(difficultyKey), legacyDelivery);
  }

  function selectDifficulty(key, shouldAnnounce) {
    if (!DIFFICULTIES[key] || mode === 'running' || mode === 'paused') return;
    difficultyKey = key;
    difficulty = DIFFICULTIES[key];
    safeWrite(storage, STORAGE.difficulty, difficultyKey);
    loadDifficultyRecords();
    ui.difficultyInputs.forEach(input => { input.checked = input.value === difficultyKey; });
    ui.difficultySummary.textContent = difficulty.summary;
    ui.difficultyBadge.textContent = difficulty.label;
    ui.menuBest.textContent = formatNumber(bestScore);
    if (shouldAnnounce) announce(`${difficulty.label} ausgewählt. ${difficulty.summary}`);
  }

  function updateHud() {
    ui.score.textContent = formatNumber(score);
    ui.cargo.textContent = String(cargo);
    ui.multiplier.textContent = `×${cargoMultiplier(cargo)}`;
    ui.level.textContent = String(level);
    ui.difficultyBadge.textContent = difficulty.label;
    const hearts = [...ui.hearts.children];
    hearts.forEach((heart, index) => heart.classList.toggle('is-empty', index >= player.hp));
    ui.hearts.setAttribute('aria-label', `${player.hp} von 3 Energiepunkten`);
    const dashReady = 1 - clamp(player.dashCooldown / 1.08, 0, 1);
    ui.dashMeter.style.transform = `scaleX(${dashReady})`;
  }

  function resetGame() {
    score = 0;
    cargo = 0;
    level = 1;
    elapsed = 0;
    enemyTimer = difficulty.initialEnemyDelay;
    fragmentTimer = .8;
    powerupTimer = difficulty.powerupMin * .72;
    slowTimer = 0;
    magnetTimer = 0;
    depositCooldown = 0;
    beaconPulse = 0;
    cameraShake = 0;
    runBestDelivery = 1;
    pointerActive = false;
    keys.clear();
    fragments.length = 0;
    enemies.length = 0;
    powerups.length = 0;
    particles.length = 0;
    floatingTexts.length = 0;
    trail.length = 0;
    Object.assign(player, {
      x: BEACON.x,
      y: BEACON.y,
      vx: 0,
      vy: 0,
      facingX: 1,
      facingY: 0,
      hp: 3,
      shield: 0,
      invulnerable: 0,
      dashTimer: 0,
      dashCooldown: 0,
      dashX: 1,
      dashY: 0,
      wasInBeacon: true
    });
    for (let index = 0; index < 10; index += 1) spawnFragment();
    for (let index = 0; index < 90; index += 1) trail.push({ x: player.x, y: player.y });
    updateHud();
  }

  function startGame() {
    sound.init();
    difficulty = DIFFICULTIES[difficultyKey];
    resetGame();
    mode = 'running';
    showOverlay(ui.startOverlay, false);
    showOverlay(ui.pauseOverlay, false);
    showOverlay(ui.gameOverOverlay, false);
    showBanner('MISSION GESTARTET', `${difficulty.label} · Cursor bewegen zum Lenken`, COLORS.cyan);
    sound.play('start');
    announce(`Mission auf ${difficulty.label} gestartet. Bewege den Cursor zum Lenken und klicke zum Dashen.`);
    lastFrameTime = performance.now();
    canvas.focus({ preventScroll: true });
  }

  function pauseGame(automatic) {
    if (mode !== 'running') return;
    mode = 'paused';
    keys.clear();
    pointerActive = false;
    showOverlay(ui.pauseOverlay, true);
    announce(automatic ? 'Spiel automatisch pausiert.' : 'Spiel pausiert.');
    window.setTimeout(() => ui.resume.focus({ preventScroll: true }), 40);
  }

  function resumeGame() {
    if (mode !== 'paused') return;
    sound.init();
    mode = 'running';
    showOverlay(ui.pauseOverlay, false);
    lastFrameTime = performance.now();
    announce('Spiel fortgesetzt.');
    canvas.focus({ preventScroll: true });
  }

  function returnToMenu() {
    mode = 'menu';
    keys.clear();
    pointerActive = false;
    showOverlay(ui.pauseOverlay, false);
    showOverlay(ui.gameOverOverlay, false);
    showOverlay(ui.startOverlay, true);
    resetGame();
    selectDifficulty(difficultyKey, false);
    announce('Schwierigkeit kann jetzt geändert werden.');
    window.setTimeout(() => ui.difficultyInputs.find(input => input.checked)?.focus({ preventScroll: true }), 40);
  }

  function endGame() {
    if (mode !== 'running') return;
    mode = 'gameover';
    keys.clear();
    pointerActive = false;
    const oldBest = bestScore;
    if (score > bestScore) {
      bestScore = score;
      safeWrite(storage, bestScoreKey(difficultyKey), bestScore);
    }
    if (runBestDelivery > bestDelivery) {
      bestDelivery = runBestDelivery;
      safeWrite(storage, bestDeliveryKey(difficultyKey), bestDelivery);
    }
    ui.finalScore.textContent = formatNumber(score);
    ui.finalBest.textContent = formatNumber(bestScore);
    ui.finalDelivery.textContent = `×${runBestDelivery}`;
    ui.newBest.hidden = !(score > oldBest && score > 0);
    ui.menuBest.textContent = formatNumber(bestScore);
    showOverlay(ui.gameOverOverlay, true);
    sound.play('gameover');
    announce(`Mission auf ${difficulty.label} beendet. ${formatNumber(score)} Punkte. Bestwert ${formatNumber(bestScore)}.`);
    window.setTimeout(() => ui.restart.focus({ preventScroll: true }), 150);
  }

  function togglePause() {
    if (mode === 'running') pauseGame(false);
    else if (mode === 'paused') resumeGame();
  }

  function toggleSound() {
    muted = !muted;
    safeWrite(storage, STORAGE.muted, muted);
    sound.setMuted(muted);
    if (!muted) {
      sound.init();
      sound.play('collect', 2);
    }
    updateSoundButton();
    announce(muted ? 'Ton ausgeschaltet.' : 'Ton eingeschaltet.');
  }

  function pointerToWorld(event) {
    const rect = canvas.getBoundingClientRect();
    const pixelX = (event.clientX - rect.left) * viewport.dpr;
    const pixelY = (event.clientY - rect.top) * viewport.dpr;
    return {
      x: clamp((pixelX - viewport.offsetX) / viewport.scale, 0, WORLD.width),
      y: clamp((pixelY - viewport.offsetY) / viewport.scale, 0, WORLD.height)
    };
  }

  function attemptDash(target) {
    if (mode !== 'running' || player.dashCooldown > 0) return;
    let direction;
    if (target) direction = normalize(target.x - player.x, target.y - player.y);
    else {
      const input = readMovementInput();
      direction = normalize(input.x || player.facingX, input.y || player.facingY);
    }
    if (!direction.length) direction = { x: 1, y: 0 };
    player.dashX = direction.x;
    player.dashY = direction.y;
    player.facingX = direction.x;
    player.facingY = direction.y;
    player.dashTimer = .17;
    player.dashCooldown = 1.08;
    player.invulnerable = Math.max(player.invulnerable, .19);
    addBurst(player.x, player.y, COLORS.cyan, reducedMotion ? 4 : 12, 150);
    sound.play('dash');
  }

  function readMovementInput() {
    let x = 0;
    let y = 0;
    if (keys.has('ArrowLeft') || keys.has('KeyA')) x -= 1;
    if (keys.has('ArrowRight') || keys.has('KeyD')) x += 1;
    if (keys.has('ArrowUp') || keys.has('KeyW')) y -= 1;
    if (keys.has('ArrowDown') || keys.has('KeyS')) y += 1;
    const keyboardDirection = normalize(x, y);
    if (keyboardDirection.length) return keyboardDirection;
    if (pointerActive) {
      const towardPointer = normalize(pointerTarget.x - player.x, pointerTarget.y - player.y);
      if (towardPointer.length > 18) {
        const intensity = clamp((towardPointer.length - 12) / 95, 0, 1);
        return { x: towardPointer.x * intensity, y: towardPointer.y * intensity, length: intensity };
      }
    }
    return { x: 0, y: 0, length: 0 };
  }

  function spawnFragment(x, y) {
    let point;
    if (Number.isFinite(x) && Number.isFinite(y)) point = { x, y };
    else point = spawnPointOutsideCircle(Math.random, WORLD, BEACON, 155, 44);
    fragments.push({
      x: point.x,
      y: point.y,
      r: 8,
      phase: Math.random() * Math.PI * 2,
      rotation: Math.random() * Math.PI,
      vx: 0,
      vy: 0
    });
  }

  function spawnEnemy() {
    const maxEnemies = Math.min(18, Math.max(2, Math.round((3 + level * 2) * difficulty.enemyCapScale)));
    if (enemies.length >= maxEnemies) return;
    let type = 'hunter';
    const roll = Math.random();
    if (level >= difficulty.pulserFromLevel && roll > .78) type = 'pulser';
    else if (level >= difficulty.thiefFromLevel && roll > .53) type = 'thief';

    let x;
    let y;
    if (type === 'pulser') {
      const point = spawnPointOutsideCircle(Math.random, WORLD, BEACON, 250, 80);
      x = point.x;
      y = point.y;
      if (distanceSquared(point, player) < 280 * 280) {
        x = point.x < WORLD.width / 2 ? 85 : WORLD.width - 85;
        y = point.y < WORLD.height / 2 ? 85 : WORLD.height - 85;
      }
    } else {
      const side = Math.floor(Math.random() * 4);
      if (side === 0) { x = 35; y = 45 + Math.random() * (WORLD.height - 90); }
      else if (side === 1) { x = WORLD.width - 35; y = 45 + Math.random() * (WORLD.height - 90); }
      else if (side === 2) { x = 45 + Math.random() * (WORLD.width - 90); y = 35; }
      else { x = 45 + Math.random() * (WORLD.width - 90); y = WORLD.height - 35; }
    }

    enemies.push({
      type,
      x,
      y,
      r: type === 'pulser' ? 21 : type === 'thief' ? 13 : 16,
      vx: 0,
      vy: 0,
      rotation: Math.random() * Math.PI * 2,
      phase: Math.random() * Math.PI * 2,
      pulseClock: type === 'pulser' ? Math.random() * .8 : 0,
      pulseHit: false,
      dead: false
    });
  }

  function spawnPowerup() {
    if (powerups.length > 0) return;
    const types = ['shield', 'slow', 'magnet', 'nova'];
    const point = spawnPointOutsideCircle(Math.random, WORLD, BEACON, 180, 70);
    powerups.push({
      x: point.x,
      y: point.y,
      r: 15,
      type: types[Math.floor(Math.random() * types.length)],
      life: 11,
      phase: 0
    });
  }

  function applyPowerup(powerup) {
    const labels = {
      shield: 'PRISMENSCHILD',
      slow: 'ZEITBLASE',
      magnet: 'MAGNETFELD',
      nova: 'SUPERNOVA'
    };
    if (powerup.type === 'shield') player.shield = 1;
    else if (powerup.type === 'slow') slowTimer = 6;
    else if (powerup.type === 'magnet') magnetTimer = 7;
    else if (powerup.type === 'nova') {
      if (cargo > 0) deliverCargo(true);
      enemies.forEach(enemy => {
        if (distanceSquared(enemy, player) < 270 * 270) destroyEnemy(enemy, 25);
      });
      cameraShake = reducedMotion ? 0 : 8;
      addBurst(player.x, player.y, COLORS.violet, reducedMotion ? 12 : 42, 320);
    }
    showBanner(labels[powerup.type], powerup.type === 'shield' ? 'Ein Treffer wird blockiert' : 'Temporärer Vorteil aktiviert', COLORS.violet);
    announce(`${labels[powerup.type]} aktiviert.`);
    sound.play(powerup.type === 'shield' ? 'shield' : 'power');
  }

  function deliverCargo(instant) {
    if (cargo <= 0) return;
    const multiplier = cargoMultiplier(cargo);
    const delivered = cargo;
    const gained = scaledScore(deliveryScore(delivered, multiplier), difficulty.scoreScale);
    score += gained;
    runBestDelivery = Math.max(runBestDelivery, multiplier);
    cargo = 0;
    depositCooldown = .65;
    beaconPulse = 1;
    floatingTexts.push({
      x: BEACON.x,
      y: BEACON.y - 78,
      text: `+${formatNumber(gained)}  ×${multiplier}`,
      color: COLORS.gold,
      life: 1.35,
      maxLife: 1.35,
      size: 25
    });
    addBurst(instant ? player.x : BEACON.x, instant ? player.y : BEACON.y, COLORS.gold, reducedMotion ? 12 : 34, 260);
    showBanner(`${delivered} LICHTFRAGMENTE`, `Lieferung gesichert · ×${multiplier}`, COLORS.gold);
    sound.play('deliver');
    announce(`${delivered} Lichtfragmente geliefert. ${formatNumber(gained)} Punkte mit Multiplikator ${multiplier}.`);
  }

  function hitPlayer(source) {
    if (player.invulnerable > 0 || mode !== 'running') return;
    if (player.shield > 0) {
      player.shield = 0;
      player.invulnerable = .55;
      addBurst(player.x, player.y, COLORS.violet, reducedMotion ? 7 : 20, 230);
      floatingTexts.push({ x: player.x, y: player.y - 35, text: 'BLOCKIERT', color: COLORS.violet, life: .9, maxLife: .9, size: 15 });
      sound.play('shield');
      announce('Prismenschild hat einen Treffer blockiert.');
      return;
    }

    player.hp -= 1;
    player.invulnerable = 1.45;
    cameraShake = reducedMotion ? 0 : 13;
    const lost = Math.min(cargo, Math.max(1, Math.ceil(cargo * difficulty.cargoLossRate)));
    if (lost > 0) {
      cargo -= lost;
      for (let index = 0; index < Math.min(lost, 4); index += 1) {
        spawnFragment(
          clamp(player.x + (Math.random() - .5) * 90, 45, WORLD.width - 45),
          clamp(player.y + (Math.random() - .5) * 90, 45, WORLD.height - 45)
        );
      }
    }
    if (source) {
      const away = normalize(player.x - source.x, player.y - source.y);
      player.vx += away.x * 250;
      player.vy += away.y * 250;
    }
    addBurst(player.x, player.y, COLORS.pink, reducedMotion ? 8 : 26, 280);
    floatingTexts.push({ x: player.x, y: player.y - 38, text: lost ? `TREFFER · −${lost} FRACHT` : 'TREFFER', color: COLORS.pink, life: 1.1, maxLife: 1.1, size: 16 });
    sound.play('hit');
    announce(`Treffer. Noch ${player.hp} Energiepunkte.${lost ? ` ${lost} Fragmente verloren.` : ''}`);
    if (player.hp <= 0) endGame();
  }

  function destroyEnemy(enemy, points) {
    if (enemy.dead) return;
    enemy.dead = true;
    const gained = scaledScore(points || 50, difficulty.scoreScale);
    score += gained;
    addBurst(enemy.x, enemy.y, enemy.type === 'pulser' ? COLORS.violet : COLORS.pink, reducedMotion ? 5 : 14, 190);
    floatingTexts.push({ x: enemy.x, y: enemy.y - 18, text: `+${gained}`, color: COLORS.cyan, life: .7, maxLife: .7, size: 13 });
    sound.play('destroy');
  }

  function addBurst(x, y, color, count, speed) {
    const allowed = Math.min(count, Math.max(0, 320 - particles.length));
    for (let index = 0; index < allowed; index += 1) {
      const angle = Math.random() * Math.PI * 2;
      const velocity = speed * (.25 + Math.random() * .75);
      const life = .3 + Math.random() * .55;
      particles.push({
        x,
        y,
        vx: Math.cos(angle) * velocity,
        vy: Math.sin(angle) * velocity,
        size: 1.3 + Math.random() * 3.2,
        color,
        life,
        maxLife: life
      });
    }
  }

  function update(dt) {
    elapsed += dt;
    const nextLevel = 1 + Math.floor(elapsed / difficulty.levelSeconds);
    if (nextLevel !== level) {
      level = nextLevel;
      showBanner(`GEFAHRENSTUFE ${level}`, 'Die Schatten werden schneller', COLORS.pink);
      sound.play('level');
      announce(`Gefahrenstufe ${level}.`);
    }

    enemyTimer -= dt;
    fragmentTimer -= dt;
    powerupTimer -= dt;
    slowTimer = Math.max(0, slowTimer - dt);
    magnetTimer = Math.max(0, magnetTimer - dt);
    depositCooldown = Math.max(0, depositCooldown - dt);
    beaconPulse = Math.max(0, beaconPulse - dt * 1.7);
    cameraShake = Math.max(0, cameraShake - dt * 40);
    banner.time = Math.max(0, banner.time - dt);
    player.invulnerable = Math.max(0, player.invulnerable - dt);
    player.dashCooldown = Math.max(0, player.dashCooldown - dt);

    if (enemyTimer <= 0) {
      spawnEnemy();
      enemyTimer = Math.max(.56, (2.3 - level * .13) * difficulty.enemyIntervalScale) * (.8 + Math.random() * .45);
    }
    if (fragmentTimer <= 0 && fragments.length < 13) {
      spawnFragment();
      fragmentTimer = 1.25 + Math.random() * .8;
    }
    if (powerupTimer <= 0) {
      spawnPowerup();
      powerupTimer = difficulty.powerupMin + Math.random() * (difficulty.powerupMax - difficulty.powerupMin);
    }

    updatePlayer(dt);
    updateFragments(dt);
    updatePowerups(dt);
    updateEnemies(dt);
    updateEffects(dt);
    updateHud();
  }

  function updatePlayer(dt) {
    const input = readMovementInput();
    const normalSpeed = 255;
    if (player.dashTimer > 0) {
      player.dashTimer = Math.max(0, player.dashTimer - dt);
      player.vx = player.dashX * 790;
      player.vy = player.dashY * 790;
      if (!reducedMotion && Math.random() < .65) {
        particles.push({ x: player.x, y: player.y, vx: -player.vx * .08, vy: -player.vy * .08, size: 4, color: COLORS.cyan, life: .22, maxLife: .22 });
      }
    } else {
      const smoothing = 1 - Math.exp(-13 * dt);
      player.vx = lerp(player.vx, input.x * normalSpeed, smoothing);
      player.vy = lerp(player.vy, input.y * normalSpeed, smoothing);
      if (input.length) {
        player.facingX = input.x;
        player.facingY = input.y;
      }
    }

    player.x += player.vx * dt;
    player.y += player.vy * dt;
    const padding = 25;
    if (player.x < padding || player.x > WORLD.width - padding) player.vx *= -.25;
    if (player.y < padding || player.y > WORLD.height - padding) player.vy *= -.25;
    player.x = clamp(player.x, padding, WORLD.width - padding);
    player.y = clamp(player.y, padding, WORLD.height - padding);

    trail.unshift({ x: player.x, y: player.y });
    if (trail.length > 150) trail.length = 150;

    const inBeacon = distanceSquared(player, BEACON) < (BEACON.r + player.r + 4) ** 2;
    if (inBeacon && !player.wasInBeacon && cargo > 0 && depositCooldown <= 0) deliverCargo(false);
    player.wasInBeacon = inBeacon;
  }

  function updateFragments(dt) {
    for (let index = fragments.length - 1; index >= 0; index -= 1) {
      const fragment = fragments[index];
      fragment.phase += dt * 2.4;
      fragment.rotation += dt * 1.15;
      if (magnetTimer > 0) {
        const toward = normalize(player.x - fragment.x, player.y - fragment.y);
        if (toward.length < 220) {
          const force = (1 - toward.length / 220) * 750;
          fragment.vx += toward.x * force * dt;
          fragment.vy += toward.y * force * dt;
        }
      }
      fragment.vx *= Math.exp(-4 * dt);
      fragment.vy *= Math.exp(-4 * dt);
      fragment.x += fragment.vx * dt;
      fragment.y += fragment.vy * dt;
      if (cargo < MAX_CARGO && circlesOverlap(player, fragment)) {
        cargo += 1;
        fragments.splice(index, 1);
        addBurst(fragment.x, fragment.y, COLORS.gold, reducedMotion ? 3 : 8, 100);
        floatingTexts.push({ x: fragment.x, y: fragment.y - 10, text: cargo === MAX_CARGO ? 'FRACHT VOLL' : '+1', color: COLORS.gold, life: .65, maxLife: .65, size: 13 });
        sound.play('collect', cargo);
        if (cargo === MAX_CARGO) announce('Fracht vollständig. Kehre zum Leuchtturm zurück.');
      }
    }
  }

  function updatePowerups(dt) {
    for (let index = powerups.length - 1; index >= 0; index -= 1) {
      const powerup = powerups[index];
      powerup.life -= dt;
      powerup.phase += dt * 2.5;
      if (powerup.life <= 0) {
        powerups.splice(index, 1);
      } else if (circlesOverlap(player, powerup)) {
        powerups.splice(index, 1);
        applyPowerup(powerup);
      }
    }
  }

  function updateEnemies(dt) {
    const enemyScale = (slowTimer > 0 ? .48 : 1) * difficulty.enemySpeedScale;
    for (const enemy of enemies) {
      if (enemy.dead) continue;
      enemy.rotation += dt * (enemy.type === 'thief' ? 3 : 1.4);
      enemy.phase += dt * 2;
      if (enemy.type === 'pulser') {
        enemy.pulseClock += dt * enemyScale;
        const cycle = 3.2;
        if (enemy.pulseClock >= cycle) {
          enemy.pulseClock %= cycle;
          enemy.pulseHit = false;
        }
        const pulseStart = 2.15;
        if (enemy.pulseClock > pulseStart) {
          const progress = (enemy.pulseClock - pulseStart) / (cycle - pulseStart);
          const ringRadius = progress * 190;
          const playerDistance = Math.sqrt(distanceSquared(enemy, player));
          if (!enemy.pulseHit && Math.abs(playerDistance - ringRadius) < player.r + 9) {
            enemy.pulseHit = true;
            hitPlayer(enemy);
          }
        }
        const drift = normalize(BEACON.x - enemy.x, BEACON.y - enemy.y);
        enemy.x += drift.x * 7 * dt * enemyScale;
        enemy.y += drift.y * 7 * dt * enemyScale;
      } else {
        let target = player;
        if (enemy.type === 'thief' && cargo > 0) target = trail[Math.min(trail.length - 1, 14 + cargo * 5)] || player;
        const direction = normalize(target.x - enemy.x, target.y - enemy.y);
        const speed = enemy.type === 'thief' ? 126 + level * 5 : 86 + level * 7;
        enemy.vx = lerp(enemy.vx, direction.x * speed * enemyScale, 1 - Math.exp(-4 * dt));
        enemy.vy = lerp(enemy.vy, direction.y * speed * enemyScale, 1 - Math.exp(-4 * dt));
        enemy.x += enemy.vx * dt;
        enemy.y += enemy.vy * dt;

        if (enemy.type === 'thief' && cargo > 0 && distanceSquared(enemy, target) < 22 * 22 && distanceSquared(enemy, player) > 40 * 40) {
          cargo -= 1;
          enemy.dead = true;
          addBurst(enemy.x, enemy.y, COLORS.pink, reducedMotion ? 5 : 12, 150);
          floatingTexts.push({ x: enemy.x, y: enemy.y - 14, text: '−1 FRACHT', color: COLORS.pink, life: .9, maxLife: .9, size: 14 });
          sound.play('hit');
          announce('Ein Schatten hat ein Fragment gestohlen.');
          continue;
        }
      }

      if (circlesOverlap(player, enemy)) {
        if (player.dashTimer > 0) destroyEnemy(enemy, enemy.type === 'pulser' ? 100 : 50);
        else hitPlayer(enemy);
      }
    }

    for (let index = enemies.length - 1; index >= 0; index -= 1) {
      if (enemies[index].dead) enemies.splice(index, 1);
    }
  }

  function updateEffects(dt) {
    for (let index = particles.length - 1; index >= 0; index -= 1) {
      const particle = particles[index];
      particle.life -= dt;
      if (particle.life <= 0) {
        particles.splice(index, 1);
        continue;
      }
      particle.vx *= Math.exp(-2.2 * dt);
      particle.vy *= Math.exp(-2.2 * dt);
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
    }
    for (let index = floatingTexts.length - 1; index >= 0; index -= 1) {
      const text = floatingTexts[index];
      text.life -= dt;
      text.y -= 28 * dt;
      if (text.life <= 0) floatingTexts.splice(index, 1);
    }
  }

  function render(now) {
    resizeCanvas();
    const width = canvas.width;
    const height = canvas.height;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.fillStyle = COLORS.dark;
    context.fillRect(0, 0, width, height);

    const shakeX = cameraShake > 0 ? (Math.random() - .5) * cameraShake : 0;
    const shakeY = cameraShake > 0 ? (Math.random() - .5) * cameraShake : 0;
    context.save();
    context.setTransform(
      viewport.scale,
      0,
      0,
      viewport.scale,
      viewport.offsetX + shakeX * viewport.scale,
      viewport.offsetY + shakeY * viewport.scale
    );
    context.beginPath();
    context.rect(0, 0, WORLD.width, WORLD.height);
    context.clip();

    drawBackground(now);
    drawBeacon(now);
    drawFragments(now);
    drawPowerups(now);
    drawCargoTrail(now);
    drawEnemies(now);
    drawParticles();
    drawPointerTarget(now);
    drawPlayer(now);
    drawFloatingTexts();
    drawCanvasStatus(now);
    context.restore();

    if (viewport.offsetX > 0 || viewport.offsetY > 0) {
      context.setTransform(1, 0, 0, 1, 0, 0);
      context.fillStyle = '#020910';
      if (viewport.offsetX > 0) {
        context.fillRect(0, 0, viewport.offsetX, height);
        context.fillRect(width - viewport.offsetX, 0, viewport.offsetX, height);
      }
      if (viewport.offsetY > 0) {
        context.fillRect(0, 0, width, viewport.offsetY);
        context.fillRect(0, height - viewport.offsetY, width, viewport.offsetY);
      }
    }
  }

  function drawBackground(now) {
    const gradient = context.createRadialGradient(BEACON.x, BEACON.y, 30, BEACON.x, BEACON.y, 720);
    gradient.addColorStop(0, '#082234');
    gradient.addColorStop(.38, '#051725');
    gradient.addColorStop(1, '#020a12');
    context.fillStyle = gradient;
    context.fillRect(0, 0, WORLD.width, WORLD.height);

    context.save();
    context.globalAlpha = .075;
    context.strokeStyle = '#68eafa';
    context.lineWidth = 1;
    const gridSize = 60;
    const drift = (now * .004) % gridSize;
    for (let x = -gridSize + drift; x <= WORLD.width + gridSize; x += gridSize) {
      context.beginPath();
      context.moveTo(x, 0);
      context.lineTo(x, WORLD.height);
      context.stroke();
    }
    for (let y = -gridSize + drift; y <= WORLD.height + gridSize; y += gridSize) {
      context.beginPath();
      context.moveTo(0, y);
      context.lineTo(WORLD.width, y);
      context.stroke();
    }
    context.restore();

    for (const star of stars) {
      const flicker = reducedMotion ? 1 : .72 + Math.sin(now * .0014 + star.phase) * .28;
      context.globalAlpha = star.alpha * flicker;
      context.fillStyle = '#9cebf2';
      context.beginPath();
      context.arc(star.x, star.y, star.r, 0, Math.PI * 2);
      context.fill();
    }
    context.globalAlpha = 1;

    const vignette = context.createRadialGradient(WORLD.width / 2, WORLD.height / 2, 220, WORLD.width / 2, WORLD.height / 2, 720);
    vignette.addColorStop(.45, 'rgba(0,0,0,0)');
    vignette.addColorStop(1, 'rgba(0,0,0,.42)');
    context.fillStyle = vignette;
    context.fillRect(0, 0, WORLD.width, WORLD.height);
  }

  function drawBeacon(now) {
    const pulse = reducedMotion ? .5 : .5 + Math.sin(now * .0032) * .5;
    context.save();
    context.translate(BEACON.x, BEACON.y);

    context.globalAlpha = .08 + pulse * .04 + beaconPulse * .14;
    context.fillStyle = COLORS.cyan;
    context.beginPath();
    context.arc(0, 0, 150 + pulse * 8 + beaconPulse * 35, 0, Math.PI * 2);
    context.fill();

    for (let ring = 0; ring < 3; ring += 1) {
      context.globalAlpha = .12 - ring * .025 + beaconPulse * .2;
      context.strokeStyle = ring === 2 && beaconPulse > 0 ? COLORS.gold : COLORS.cyan;
      context.lineWidth = 1.2;
      context.beginPath();
      context.arc(0, 0, 72 + ring * 24 + pulse * 5 + beaconPulse * ring * 16, 0, Math.PI * 2);
      context.stroke();
    }

    context.globalAlpha = 1;
    context.shadowColor = beaconPulse > .1 ? COLORS.gold : COLORS.cyan;
    context.shadowBlur = 35 + pulse * 14;
    const coreGradient = context.createRadialGradient(0, 0, 2, 0, 0, BEACON.r);
    coreGradient.addColorStop(0, '#f3ffff');
    coreGradient.addColorStop(.18, '#7df9ff');
    coreGradient.addColorStop(.6, '#168399');
    coreGradient.addColorStop(1, 'rgba(18,88,108,.12)');
    context.fillStyle = coreGradient;
    context.beginPath();
    context.arc(0, 0, BEACON.r, 0, Math.PI * 2);
    context.fill();
    context.shadowBlur = 0;

    context.rotate(now * .00035);
    context.strokeStyle = 'rgba(215,255,255,.62)';
    context.lineWidth = 2;
    context.beginPath();
    for (let side = 0; side < 6; side += 1) {
      const angle = side * Math.PI / 3;
      const x = Math.cos(angle) * 35;
      const y = Math.sin(angle) * 35;
      if (side === 0) context.moveTo(x, y); else context.lineTo(x, y);
    }
    context.closePath();
    context.stroke();
    context.restore();
  }

  function drawFragments(now) {
    for (const fragment of fragments) {
      const bob = reducedMotion ? 0 : Math.sin(fragment.phase) * 4;
      context.save();
      context.translate(fragment.x, fragment.y + bob);
      context.rotate(fragment.rotation);
      context.shadowColor = COLORS.gold;
      context.shadowBlur = 14;
      context.fillStyle = COLORS.gold;
      context.beginPath();
      context.moveTo(0, -9);
      context.lineTo(6, 0);
      context.lineTo(0, 9);
      context.lineTo(-6, 0);
      context.closePath();
      context.fill();
      context.shadowBlur = 0;
      context.globalAlpha = .22 + Math.sin(now * .003 + fragment.phase) * .06;
      context.strokeStyle = COLORS.gold;
      context.lineWidth = 1;
      context.beginPath();
      context.arc(0, 0, 16, 0, Math.PI * 2);
      context.stroke();
      context.restore();
    }
  }

  function drawPowerups() {
    const symbols = { shield: '◇', slow: '◷', magnet: '∩', nova: '✦' };
    const colors = { shield: COLORS.violet, slow: '#7fa8ff', magnet: COLORS.cyan, nova: COLORS.gold };
    for (const powerup of powerups) {
      const alpha = powerup.life < 2 ? (.35 + Math.sin(powerup.life * 12) * .35) : 1;
      context.save();
      context.globalAlpha = alpha;
      context.translate(powerup.x, powerup.y);
      const pulse = reducedMotion ? 0 : Math.sin(powerup.phase) * 2;
      context.strokeStyle = colors[powerup.type];
      context.lineWidth = 2;
      context.shadowColor = colors[powerup.type];
      context.shadowBlur = 16;
      context.beginPath();
      context.arc(0, 0, 20 + pulse, 0, Math.PI * 2);
      context.stroke();
      context.fillStyle = colors[powerup.type];
      context.font = '700 17px system-ui, sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(symbols[powerup.type], 0, 1);
      context.restore();
    }
  }

  function drawCargoTrail(now) {
    if (cargo <= 0) return;
    const points = [{ x: player.x, y: player.y }];
    for (let index = 0; index < cargo; index += 1) {
      points.push(trail[Math.min(trail.length - 1, 12 + index * 9)] || player);
    }

    context.save();
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.strokeStyle = 'rgba(255,209,102,.2)';
    context.shadowColor = COLORS.gold;
    context.shadowBlur = 9;
    context.lineWidth = 2;
    context.beginPath();
    points.forEach((point, index) => {
      if (index === 0) context.moveTo(point.x, point.y);
      else context.lineTo(point.x, point.y);
    });
    context.stroke();

    points.slice(1).forEach((point, index) => {
      const pulse = reducedMotion ? 0 : Math.sin(now * .004 + index * .8) * 1.4;
      context.globalAlpha = .78 + (index % 2) * .16;
      context.fillStyle = COLORS.gold;
      context.shadowBlur = 13;
      context.beginPath();
      context.arc(point.x, point.y, 4.2 + pulse, 0, Math.PI * 2);
      context.fill();
    });
    context.restore();
  }

  function drawEnemies() {
    for (const enemy of enemies) {
      if (enemy.dead) continue;
      context.save();
      context.translate(enemy.x, enemy.y);
      context.rotate(enemy.rotation);
      if (enemy.type === 'pulser') {
        const charge = clamp(enemy.pulseClock / 2.15, 0, 1);
        context.shadowColor = COLORS.violet;
        context.shadowBlur = 14 + charge * 14;
        context.fillStyle = `rgba(174,124,255,${.4 + charge * .35})`;
        context.beginPath();
        for (let side = 0; side < 8; side += 1) {
          const angle = side * Math.PI / 4;
          const radius = side % 2 ? 13 : 21;
          const x = Math.cos(angle) * radius;
          const y = Math.sin(angle) * radius;
          if (side === 0) context.moveTo(x, y); else context.lineTo(x, y);
        }
        context.closePath();
        context.fill();
        context.shadowBlur = 0;
        context.strokeStyle = 'rgba(227,207,255,.62)';
        context.lineWidth = 1.5;
        context.stroke();

        if (enemy.pulseClock > 2.15) {
          const progress = (enemy.pulseClock - 2.15) / (3.2 - 2.15);
          context.rotate(-enemy.rotation);
          context.globalAlpha = 1 - progress * .72;
          context.strokeStyle = COLORS.violet;
          context.lineWidth = 4 - progress * 2;
          context.beginPath();
          context.arc(0, 0, progress * 190, 0, Math.PI * 2);
          context.stroke();
        } else {
          context.rotate(-enemy.rotation);
          context.globalAlpha = .14 + charge * .25;
          context.strokeStyle = COLORS.violet;
          context.lineWidth = 2;
          context.beginPath();
          context.arc(0, 0, 29 + charge * 8, -Math.PI / 2, -Math.PI / 2 + charge * Math.PI * 2);
          context.stroke();
        }
      } else if (enemy.type === 'thief') {
        context.shadowColor = COLORS.pink;
        context.shadowBlur = 13;
        context.strokeStyle = COLORS.pink;
        context.fillStyle = 'rgba(255,77,141,.2)';
        context.lineWidth = 2;
        context.beginPath();
        context.moveTo(15, 0);
        context.lineTo(0, 11);
        context.lineTo(-15, 0);
        context.lineTo(0, -11);
        context.closePath();
        context.fill();
        context.stroke();
        context.fillStyle = '#ffd8e7';
        context.beginPath();
        context.arc(4, 0, 2.5, 0, Math.PI * 2);
        context.fill();
      } else {
        const angle = Math.atan2(enemy.vy, enemy.vx) - enemy.rotation;
        context.rotate(angle);
        context.shadowColor = COLORS.pink;
        context.shadowBlur = 15;
        context.fillStyle = 'rgba(255,77,141,.3)';
        context.strokeStyle = COLORS.pink;
        context.lineWidth = 2;
        context.beginPath();
        context.moveTo(19, 0);
        context.lineTo(-12, 12);
        context.lineTo(-7, 0);
        context.lineTo(-12, -12);
        context.closePath();
        context.fill();
        context.stroke();
        context.fillStyle = '#ffd8e7';
        context.beginPath();
        context.arc(4, 0, 2.6, 0, Math.PI * 2);
        context.fill();
      }
      context.restore();
    }
  }

  function drawParticles() {
    for (const particle of particles) {
      const alpha = clamp(particle.life / particle.maxLife, 0, 1);
      context.globalAlpha = alpha;
      context.fillStyle = particle.color;
      context.beginPath();
      context.arc(particle.x, particle.y, particle.size * alpha, 0, Math.PI * 2);
      context.fill();
    }
    context.globalAlpha = 1;
  }

  function drawPointerTarget(now) {
    if (!pointerActive || mode !== 'running') return;
    const pulse = reducedMotion ? 0 : Math.sin(now * .008) * 2;
    const radius = 11 + pulse;
    context.save();
    context.translate(pointerTarget.x, pointerTarget.y);
    context.globalAlpha = .58;
    context.strokeStyle = COLORS.cyan;
    context.lineWidth = 1.4;
    context.shadowColor = COLORS.cyan;
    context.shadowBlur = 7;
    context.beginPath();
    context.arc(0, 0, radius, 0, Math.PI * 2);
    context.moveTo(-radius - 6, 0);
    context.lineTo(-radius + 1, 0);
    context.moveTo(radius - 1, 0);
    context.lineTo(radius + 6, 0);
    context.moveTo(0, -radius - 6);
    context.lineTo(0, -radius + 1);
    context.moveTo(0, radius - 1);
    context.lineTo(0, radius + 6);
    context.stroke();
    context.fillStyle = COLORS.cyan;
    context.beginPath();
    context.arc(0, 0, 1.7, 0, Math.PI * 2);
    context.fill();
    context.restore();
  }

  function drawPlayer(now) {
    if (player.invulnerable > 0 && Math.floor(player.invulnerable * 12) % 2 === 0) context.globalAlpha = .35;
    context.save();
    context.translate(player.x, player.y);
    context.rotate(Math.atan2(player.facingY, player.facingX));
    const dashStretch = player.dashTimer > 0 ? 1.45 : 1;
    context.scale(dashStretch, 1);
    context.shadowColor = COLORS.cyan;
    context.shadowBlur = 24;
    const gradient = context.createLinearGradient(-14, 0, 18, 0);
    gradient.addColorStop(0, COLORS.cyanDeep);
    gradient.addColorStop(1, '#eaffff');
    context.fillStyle = gradient;
    context.beginPath();
    context.moveTo(19, 0);
    context.lineTo(-9, 10);
    context.lineTo(-4, 0);
    context.lineTo(-9, -10);
    context.closePath();
    context.fill();
    context.shadowBlur = 0;
    context.strokeStyle = 'rgba(255,255,255,.78)';
    context.lineWidth = 1.2;
    context.stroke();
    context.restore();
    context.globalAlpha = 1;

    if (player.shield > 0) {
      const shieldPulse = reducedMotion ? 0 : Math.sin(now * .006) * 3;
      context.strokeStyle = COLORS.violet;
      context.lineWidth = 2;
      context.globalAlpha = .7;
      context.shadowColor = COLORS.violet;
      context.shadowBlur = 12;
      context.beginPath();
      context.arc(player.x, player.y, 25 + shieldPulse, 0, Math.PI * 2);
      context.stroke();
      context.globalAlpha = 1;
      context.shadowBlur = 0;
    }

    if (magnetTimer > 0) {
      context.globalAlpha = .13;
      context.strokeStyle = COLORS.cyan;
      context.lineWidth = 1;
      context.beginPath();
      context.arc(player.x, player.y, 220, 0, Math.PI * 2);
      context.stroke();
      context.globalAlpha = 1;
    }
  }

  function drawFloatingTexts() {
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    for (const text of floatingTexts) {
      const alpha = clamp(text.life / text.maxLife, 0, 1);
      context.globalAlpha = alpha;
      context.fillStyle = text.color;
      context.shadowColor = text.color;
      context.shadowBlur = 8;
      context.font = `800 ${text.size}px system-ui, sans-serif`;
      context.fillText(text.text, text.x, text.y);
    }
    context.globalAlpha = 1;
    context.shadowBlur = 0;
  }

  function drawCanvasStatus(now) {
    if (slowTimer > 0 || magnetTimer > 0) {
      const items = [];
      if (slowTimer > 0) items.push({ label: `ZEITBLASE ${Math.ceil(slowTimer)}s`, color: '#7fa8ff' });
      if (magnetTimer > 0) items.push({ label: `MAGNET ${Math.ceil(magnetTimer)}s`, color: COLORS.cyan });
      context.textAlign = 'left';
      context.textBaseline = 'middle';
      context.font = '800 10px system-ui, sans-serif';
      items.forEach((item, index) => {
        const y = 30 + index * 29;
        context.fillStyle = 'rgba(2,12,20,.62)';
        context.fillRect(22, y - 11, 125, 22);
        context.fillStyle = item.color;
        context.fillText(item.label, 32, y);
      });
    }

    if (banner.time > 0) {
      const lifeAlpha = Math.min(1, banner.time * 2, (2.15 - banner.time) * 3);
      const offset = reducedMotion ? 0 : Math.max(0, banner.time - 1.8) * 20;
      context.save();
      context.globalAlpha = clamp(lifeAlpha, 0, 1);
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.shadowColor = banner.color;
      context.shadowBlur = 18;
      context.fillStyle = banner.color;
      context.font = '800 22px system-ui, sans-serif';
      context.fillText(banner.text, WORLD.width / 2, 100 - offset);
      context.shadowBlur = 0;
      context.fillStyle = 'rgba(221,246,250,.72)';
      context.font = '600 11px system-ui, sans-serif';
      context.fillText(banner.subtext, WORLD.width / 2, 125 - offset);
      context.restore();
    }

    if (mode === 'menu') {
      const glow = reducedMotion ? .5 : .5 + Math.sin(now * .002) * .5;
      context.globalAlpha = .08 + glow * .05;
      context.fillStyle = COLORS.cyan;
      context.beginPath();
      context.arc(BEACON.x, BEACON.y, 230 + glow * 16, 0, Math.PI * 2);
      context.fill();
      context.globalAlpha = 1;
    }
  }

  function frame(timestamp) {
    const rawDelta = (timestamp - lastFrameTime) / 1000;
    const dt = clamp(Number.isFinite(rawDelta) ? rawDelta : 0, 0, .033);
    lastFrameTime = timestamp;
    if (mode === 'running') update(dt);
    render(timestamp);
    requestAnimationFrame(frame);
  }

  ui.start.addEventListener('click', startGame);
  ui.restart.addEventListener('click', startGame);
  ui.restartFromPause.addEventListener('click', startGame);
  ui.difficultyMenu.addEventListener('click', returnToMenu);
  ui.resume.addEventListener('click', resumeGame);
  ui.sound.addEventListener('click', toggleSound);
  ui.difficultyInputs.forEach(input => {
    input.addEventListener('change', () => {
      if (input.checked) selectDifficulty(input.value, true);
    });
  });
  ui.fullscreen.addEventListener('click', async () => {
    try {
      const activeFullscreen = document.fullscreenElement || document.webkitFullscreenElement;
      if (!activeFullscreen) {
        const requestFullscreen = gameSection.requestFullscreen || gameSection.webkitRequestFullscreen;
        if (!requestFullscreen) throw new Error('Fullscreen unavailable');
        await requestFullscreen.call(gameSection);
      } else {
        const exitFullscreen = document.exitFullscreen || document.webkitExitFullscreen;
        if (!exitFullscreen) throw new Error('Fullscreen unavailable');
        await exitFullscreen.call(document);
      }
    } catch (_error) {
      announce('Vollbild ist in diesem Browser nicht verfügbar.');
    }
  });

  canvas.addEventListener('pointerdown', event => {
    if (mode !== 'running' || event.button !== 0) return;
    event.preventDefault();
    pointerTarget = pointerToWorld(event);
    pointerActive = true;
    canvas.focus({ preventScroll: true });
    attemptDash(pointerTarget);
  });
  canvas.addEventListener('pointermove', event => {
    if (mode !== 'running' || event.pointerType === 'touch') return;
    pointerTarget = pointerToWorld(event);
    pointerActive = true;
  });
  canvas.addEventListener('pointerenter', event => {
    if (mode !== 'running' || event.pointerType === 'touch') return;
    pointerTarget = pointerToWorld(event);
    pointerActive = true;
  });
  canvas.addEventListener('pointerup', event => { if (event.pointerType === 'touch') pointerActive = false; });
  canvas.addEventListener('pointerleave', () => { pointerActive = false; });
  canvas.addEventListener('pointercancel', () => { pointerActive = false; });
  canvas.addEventListener('contextmenu', event => event.preventDefault());

  window.addEventListener('keydown', event => {
    const controlCodes = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'];
    if (mode === 'running' && controlCodes.includes(event.code)) event.preventDefault();
    if (!event.repeat && event.code === 'KeyM') {
      event.preventDefault();
      toggleSound();
      return;
    }
    if (!event.repeat && (event.code === 'KeyP' || event.code === 'Escape') && (mode === 'running' || mode === 'paused')) {
      event.preventDefault();
      togglePause();
      return;
    }
    if (!event.repeat && event.code === 'KeyR' && mode === 'gameover') {
      event.preventDefault();
      startGame();
      return;
    }
    if (!event.repeat && event.code === 'Space' && mode === 'running') attemptDash();
    if (mode === 'running') keys.add(event.code);
  }, { passive: false });

  window.addEventListener('keyup', event => { keys.delete(event.code); });
  window.addEventListener('blur', () => {
    keys.clear();
    pointerActive = false;
    if (mode === 'running') pauseGame(true);
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && mode === 'running') pauseGame(true);
  });
  const handleFullscreenChange = () => {
    ui.fullscreen.setAttribute('aria-pressed', document.fullscreenElement || document.webkitFullscreenElement ? 'true' : 'false');
    resizeCanvas();
  };
  document.addEventListener('fullscreenchange', handleFullscreenChange);
  document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
  window.addEventListener('resize', resizeCanvas, { passive: true });
  reducedMotionQuery.addEventListener?.('change', event => { reducedMotion = event.matches; });

  selectDifficulty(difficultyKey, false);
  updateSoundButton();
  resetGame();
  resizeCanvas();
  requestAnimationFrame(frame);
})();
