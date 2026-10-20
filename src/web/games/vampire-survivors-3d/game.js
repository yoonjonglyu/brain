// src/web/games/vampire-survivors-3d/game.js
// Brain 3D Vampire Survivors Engine (Three.js + Procedural Web Audio Synth)

(function () {
  'use strict';

  // =========================================================
  // 1. Procedural 8-Bit Web Audio Synthesizer
  // =========================================================
  class SoundEngine {
    constructor() {
      this.ctx = null;
      this.isMuted = false;
      this.bgmTimer = null;
      this.bgmStep = 0;
    }

    init() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
    }

    toggleMute() {
      this.isMuted = !this.isMuted;
      if (this.isMuted) {
        this.stopBgm();
      } else {
        this.startBgm();
      }
      return !this.isMuted;
    }

    playTone(freq, type = 'square', duration = 0.15, vol = 0.15, slideTo = null) {
      if (this.isMuted) return;
      this.init();
      try {
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();

        osc.type = type;
        osc.frequency.setValueAtTime(freq, this.ctx.currentTime);
        if (slideTo) {
          osc.frequency.exponentialRampToValueAtTime(slideTo, this.ctx.currentTime + duration);
        }

        gain.gain.setValueAtTime(vol, this.ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, this.ctx.currentTime + duration);

        osc.connect(gain);
        gain.connect(this.ctx.destination);

        osc.start();
        osc.stop(this.ctx.currentTime + duration);
      } catch (_) {}
    }

    playWhip() {
      this.playTone(400, 'sawtooth', 0.12, 0.2, 80);
    }

    playHit() {
      this.playTone(160, 'square', 0.08, 0.15, 60);
    }

    playGem() {
      this.playTone(587.33, 'triangle', 0.12, 0.2, 880); // D5 -> A5
    }

    playLevelUp() {
      const notes = [261.63, 329.63, 392.0, 523.25, 659.25, 783.99]; // C Major arpeggio
      notes.forEach((f, idx) => {
        setTimeout(() => this.playTone(f, 'sine', 0.25, 0.25), idx * 80);
      });
    }

    playBossRoar() {
      this.playTone(110, 'sawtooth', 0.8, 0.4, 45);
    }

    playGameOver() {
      const notes = [300, 260, 220, 180, 120];
      notes.forEach((f, idx) => {
        setTimeout(() => this.playTone(f, 'sawtooth', 0.35, 0.3), idx * 160);
      });
    }

    startBgm() {
      if (this.isMuted || this.bgmTimer) return;
      this.init();
      // Gothic Chiptune Bassline (D Minor)
      const scale = [146.83, 174.61, 220.0, 261.63, 196.0, 164.81, 146.83, 130.81]; // D3, F3, A3, C4, G3, E3, D3, C3
      this.bgmTimer = setInterval(() => {
        if (this.isMuted || !this.ctx) return;
        const note = scale[this.bgmStep % scale.length];
        this.playTone(note, 'triangle', 0.2, 0.08);
        if (this.bgmStep % 4 === 0) {
          this.playTone(note * 2, 'square', 0.1, 0.04);
        }
        this.bgmStep++;
      }, 240);
    }

    stopBgm() {
      if (this.bgmTimer) {
        clearInterval(this.bgmTimer);
        this.bgmTimer = null;
      }
    }
  }

  // =========================================================
  // 2. 3D Mesh & Asset Factory
  // =========================================================
  class MeshFactory {
    static async loadOrBuildGeometry(assetKey, fallbackBuilder) {
      try {
        const res = await fetch(`assets/${assetKey}.json`);
        if (res.ok) {
          const data = await res.json();
          return this.createBufferGeometry(data);
        }
      } catch (_) {}
      return fallbackBuilder();
    }

    static createBufferGeometry(data) {
      const geom = new THREE.BufferGeometry();
      const posArray = [];

      for (const face of data.faces) {
        for (const idx of face) {
          posArray.push(...data.vertices[idx]);
        }
      }

      geom.setAttribute('position', new THREE.Float32BufferAttribute(posArray, 3));
      geom.computeVertexNormals();
      return geom;
    }

    static buildHunterFallback() {
      const group = new THREE.Group();
      // Coat
      const coat = new THREE.Mesh(
        new THREE.BoxGeometry(0.8, 1.2, 0.5),
        new THREE.MeshLambertMaterial({ color: 0x2563eb })
      );
      coat.position.y = 0.8;
      coat.castShadow = true;
      group.add(coat);

      // Head & Hat
      const head = new THREE.Mesh(
        new THREE.BoxGeometry(0.45, 0.45, 0.45),
        new THREE.MeshLambertMaterial({ color: 0xfde047 })
      );
      head.position.y = 1.6;
      group.add(head);

      const brim = new THREE.Mesh(
        new THREE.BoxGeometry(1.1, 0.08, 1.1),
        new THREE.MeshLambertMaterial({ color: 0x0f172a })
      );
      brim.position.y = 1.85;
      group.add(brim);

      return group;
    }

    static buildBatMesh() {
      const group = new THREE.Group();
      const body = new THREE.Mesh(
        new THREE.BoxGeometry(0.5, 0.35, 0.5),
        new THREE.MeshLambertMaterial({ color: 0x475569 })
      );
      group.add(body);

      const leftWing = new THREE.Mesh(
        new THREE.BoxGeometry(0.8, 0.06, 0.4),
        new THREE.MeshLambertMaterial({ color: 0x334155 })
      );
      leftWing.position.x = -0.55;
      group.add(leftWing);

      const rightWing = new THREE.Mesh(
        new THREE.BoxGeometry(0.8, 0.06, 0.4),
        new THREE.MeshLambertMaterial({ color: 0x334155 })
      );
      rightWing.position.x = 0.55;
      group.add(rightWing);

      group.leftWing = leftWing;
      group.rightWing = rightWing;
      return group;
    }

    static buildSkeletonMesh() {
      const group = new THREE.Group();
      const skull = new THREE.Mesh(
        new THREE.BoxGeometry(0.4, 0.45, 0.4),
        new THREE.MeshLambertMaterial({ color: 0xe2e8f0 })
      );
      skull.position.y = 1.4;
      group.add(skull);

      const ribs = new THREE.Mesh(
        new THREE.BoxGeometry(0.6, 0.7, 0.3),
        new THREE.MeshLambertMaterial({ color: 0xcbd5e1 })
      );
      ribs.position.y = 0.85;
      group.add(ribs);

      return group;
    }

    static buildBossMesh() {
      const group = new THREE.Group();
      // Regal Dracula Model
      const cloak = new THREE.Mesh(
        new THREE.BoxGeometry(1.6, 2.4, 0.9),
        new THREE.MeshLambertMaterial({ color: 0x881337 })
      );
      cloak.position.y = 1.4;
      group.add(cloak);

      const head = new THREE.Mesh(
        new THREE.BoxGeometry(0.7, 0.7, 0.7),
        new THREE.MeshLambertMaterial({ color: 0xf1f5f9 })
      );
      head.position.y = 2.8;
      group.add(head);

      const horns = new THREE.Mesh(
        new THREE.BoxGeometry(1.0, 0.3, 0.3),
        new THREE.MeshLambertMaterial({ color: 0x000000 })
      );
      horns.position.y = 3.2;
      group.add(horns);

      return group;
    }

    static buildGemMesh() {
      const geom = new THREE.OctahedronGeometry(0.3, 0);
      const mat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, wireframe: false });
      return new THREE.Mesh(geom, mat);
    }
  }

  // =========================================================
  // 3. Main Game Engine Class
  // =========================================================
  class VampireGame {
    constructor() {
      this.container = document.getElementById('game-container');
      this.sound = new SoundEngine();

      this.scene = null;
      this.camera = null;
      this.renderer = null;

      // Game State
      this.isStarted = false;
      this.isPaused = false;
      this.isGameOver = false;
      this.gameTime = 0; // seconds
      this.kills = 0;
      this.gemsCollected = 0;

      // Player Stats
      this.player = {
        mesh: null,
        hp: 100,
        maxHp: 100,
        level: 1,
        exp: 0,
        nextExp: 10,
        speed: 7.5,
        magnetRadius: 4.5,
        might: 1.0, // Damage multiplier
        position: new THREE.Vector3(0, 0, 0),
        velocity: new THREE.Vector3(0, 0, 0),
        walkCycle: 0
      };

      // Weapons
      this.weapons = {
        whip: { level: 1, maxLevel: 5, cooldown: 1.1, timer: 0, damage: 25, range: 4.2 },
        orbs: { level: 0, maxLevel: 5, count: 2, radius: 2.8, angle: 0, damage: 18, meshes: [] },
        garlic: { level: 0, maxLevel: 5, radius: 3.5, timer: 0, interval: 0.5, damage: 12, mesh: null },
        cross: { level: 0, maxLevel: 5, cooldown: 1.8, timer: 0, damage: 32 }
      };

      // Entities
      this.enemies = [];
      this.gems = [];
      this.projectiles = [];
      this.particles = [];
      this.boss = null;

      // Spawner settings
      this.spawnTimer = 0;
      this.spawnRate = 0.9; // seconds per wave

      // Input
      this.keys = {};

      this.initScene();
      this.initEvents();
      this.initGroundAndProps();
      this.initPlayer();
      this.animate = this.animate.bind(this);
      requestAnimationFrame(this.animate);
    }

    initScene() {
      this.scene = new THREE.Scene();
      this.scene.background = new THREE.Color(0x060810);
      this.scene.fog = new THREE.FogExp2(0x060810, 0.022);

      // Camera: Isometric / Top-Down
      const aspect = window.innerWidth / window.innerHeight;
      this.camera = new THREE.PerspectiveCamera(45, aspect, 0.1, 1000);
      this.camera.position.set(0, 24, 18);
      this.camera.lookAt(0, 0, 0);

      // Renderer
      this.renderer = new THREE.WebGLRenderer({ antialias: true });
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
      this.renderer.shadowMap.enabled = true;
      this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      this.container.prepend(this.renderer.domElement);

      // Lighting: Crimson Moon & Gothic Ambience
      const ambientLight = new THREE.AmbientLight(0x1e1e38, 1.2);
      this.scene.add(ambientLight);

      const moonLight = new THREE.DirectionalLight(0xe11d48, 1.4);
      moonLight.position.set(20, 40, -20);
      moonLight.castShadow = true;
      moonLight.shadow.mapSize.width = 1024;
      moonLight.shadow.mapSize.height = 1024;
      this.scene.add(moonLight);

      // Torchlight over player
      this.playerLight = new THREE.PointLight(0xfef08a, 1.8, 14);
      this.playerLight.position.set(0, 4, 0);
      this.scene.add(this.playerLight);
    }

    initGroundAndProps() {
      // Endless Graveyard Ground Tile
      const groundGeom = new THREE.PlaneGeometry(160, 160, 32, 32);
      const groundMat = new THREE.MeshLambertMaterial({ color: 0x0f172a });
      const ground = new THREE.Mesh(groundGeom, groundMat);
      ground.rotation.x = -Math.PI / 2;
      ground.receiveShadow = true;
      this.scene.add(ground);

      // Subtle Grid overlay for tactical gothic feel
      const grid = new THREE.GridHelper(160, 40, 0x334155, 0x1e293b);
      grid.position.y = 0.02;
      this.scene.add(grid);

      // Scatter 50 Gravestone Props
      const stoneGeom = new THREE.BoxGeometry(0.7, 1.3, 0.3);
      const stoneMat = new THREE.MeshLambertMaterial({ color: 0x334155 });
      for (let i = 0; i < 50; i++) {
        const x = (Math.random() - 0.5) * 140;
        const z = (Math.random() - 0.5) * 140;
        // Don't spawn right on the player
        if (Math.hypot(x, z) < 6) continue;

        const stone = new THREE.Mesh(stoneGeom, stoneMat);
        stone.position.set(x, 0.65, z);
        stone.rotation.y = (Math.random() - 0.5) * 0.8;
        stone.castShadow = true;
        stone.receiveShadow = true;
        this.scene.add(stone);
      }
    }

    initPlayer() {
      this.player.mesh = MeshFactory.buildHunterFallback();
      this.scene.add(this.player.mesh);
    }

    initEvents() {
      window.addEventListener('resize', () => {
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.renderer.setSize(window.innerWidth, window.innerHeight);
      });

      window.addEventListener('keydown', (e) => {
        this.keys[e.key.toLowerCase()] = true;
        if (e.key === 'p' || e.key === 'P' || e.key === 'Escape') {
          this.togglePause();
        }
      });

      window.addEventListener('keyup', (e) => {
        this.keys[e.key.toLowerCase()] = false;
      });

      document.getElementById('start-btn').addEventListener('click', () => {
        this.sound.init();
        this.sound.startBgm();
        document.getElementById('title-modal').classList.add('hidden');
        this.isStarted = true;
      });

      document.getElementById('restart-btn').addEventListener('click', () => {
        location.reload();
      });

      document.getElementById('sound-btn').addEventListener('click', () => {
        const active = this.sound.toggleMute();
        document.getElementById('sound-btn').innerText = active ? '🔊 BGM ON' : '🔇 BGM OFF';
      });

      document.getElementById('pause-btn').addEventListener('click', () => {
        this.togglePause();
      });
    }

    togglePause() {
      if (!this.isStarted || this.isGameOver) return;
      this.isPaused = !this.isPaused;
      document.getElementById('pause-btn').innerText = this.isPaused ? '▶️ RESUME' : '⏸️ PAUSE';
    }

    // =========================================================
    // 4. Update Loop
    // =========================================================
    animate(timestamp) {
      requestAnimationFrame(this.animate);
      if (!this.lastTime) this.lastTime = timestamp;
      const dt = Math.min((timestamp - this.lastTime) / 1000, 0.1);
      this.lastTime = timestamp;

      if (this.isStarted && !this.isPaused && !this.isGameOver) {
        this.update(dt);
      }

      this.renderer.render(this.scene, this.camera);
    }

    update(dt) {
      this.gameTime += dt;
      this.updateHUDTime();

      this.handlePlayerMovement(dt);
      this.updateWeapons(dt);
      this.updateEnemies(dt);
      this.updateProjectiles(dt);
      this.updateGems(dt);
      this.updateParticles(dt);
      this.handleEnemySpawner(dt);

      // Camera Smooth Follow
      const targetCamX = this.player.position.x;
      const targetCamZ = this.player.position.z + 18;
      this.camera.position.x += (targetCamX - this.camera.position.x) * 0.1;
      this.camera.position.z += (targetCamZ - this.camera.position.z) * 0.1;
      this.camera.lookAt(this.player.position.x, 0, this.player.position.z);

      // Player Light Follow
      this.playerLight.position.set(this.player.position.x, 3.5, this.player.position.z);
    }

    handlePlayerMovement(dt) {
      let dx = 0;
      let dz = 0;

      if (this.keys['w'] || this.keys['arrowup']) dz -= 1;
      if (this.keys['s'] || this.keys['arrowdown']) dz += 1;
      if (this.keys['a'] || this.keys['arrowleft']) dx -= 1;
      if (this.keys['d'] || this.keys['arrowright']) dx += 1;

      if (dx !== 0 && dz !== 0) {
        const factor = 1 / Math.SQRT2;
        dx *= factor;
        dz *= factor;
      }

      const moveSpeed = this.player.speed * dt;
      this.player.position.x += dx * moveSpeed;
      this.player.position.z += dz * moveSpeed;
      this.player.mesh.position.copy(this.player.position);

      if (dx !== 0 || dz !== 0) {
        // Rotate towards movement direction
        const angle = Math.atan2(dx, dz);
        this.player.mesh.rotation.y = angle;

        // Walking Bounce Animation
        this.player.walkCycle += dt * 14;
        this.player.mesh.position.y = Math.abs(Math.sin(this.player.walkCycle)) * 0.22;
      } else {
        this.player.mesh.position.y = 0;
      }
    }

    // =========================================================
    // 5. Weapon Engine (Whip, Orbs, Garlic, Cross)
    // =========================================================
    updateWeapons(dt) {
      // 1. Holy Whip
      if (this.weapons.whip.level > 0) {
        this.weapons.whip.timer += dt;
        if (this.weapons.whip.timer >= this.weapons.whip.cooldown) {
          this.weapons.whip.timer = 0;
          this.fireWhip();
        }
      }

      // 2. Magic Orbs (Spinning Shields)
      if (this.weapons.orbs.level > 0) {
        this.updateOrbs(dt);
      }

      // 3. Garlic Aura
      if (this.weapons.garlic.level > 0) {
        this.updateGarlic(dt);
      }

      // 4. Holy Cross (Boomerang)
      if (this.weapons.cross.level > 0) {
        this.weapons.cross.timer += dt;
        if (this.weapons.cross.timer >= this.weapons.cross.cooldown) {
          this.weapons.cross.timer = 0;
          this.fireCross();
        }
      }
    }

    fireWhip() {
      this.sound.playWhip();
      const p = this.player.position;
      const facingAngle = this.player.mesh.rotation.y;
      const forward = new THREE.Vector3(Math.sin(facingAngle), 0, Math.cos(facingAngle));

      // Visual Slash Arc (Bright Golden Slash Mesh)
      const slashGeom = new THREE.RingGeometry(1.2, 4.0, 16, 1, 0, Math.PI * 0.85);
      const slashMat = new THREE.MeshBasicMaterial({
        color: 0xfef08a,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.85
      });
      const slash = new THREE.Mesh(slashGeom, slashMat);
      slash.rotation.x = -Math.PI / 2;
      slash.rotation.z = -facingAngle + Math.PI * 0.45;
      slash.position.set(p.x, 1.0, p.z);
      this.scene.add(slash);

      // Damage enemies in frontal cone
      const damage = this.weapons.whip.damage * this.player.might;
      const range = this.weapons.whip.range;

      for (const enemy of this.enemies) {
        if (!enemy.alive) continue;
        const toEnemy = new THREE.Vector3().subVectors(enemy.mesh.position, p);
        const dist = toEnemy.length();
        if (dist <= range) {
          toEnemy.normalize();
          const dot = forward.dot(toEnemy);
          if (dot > 0.3) {
            this.hitEnemy(enemy, damage, toEnemy.multiplyScalar(3.5));
          }
        }
      }

      // Fade out slash
      let fade = 1.0;
      const slashInterval = setInterval(() => {
        fade -= 0.15;
        if (fade <= 0) {
          clearInterval(slashInterval);
          this.scene.remove(slash);
          slash.geometry.dispose();
          slash.material.dispose();
        } else {
          slash.material.opacity = fade;
        }
      }, 25);
    }

    setupOrbsMesh() {
      for (const m of this.weapons.orbs.meshes) {
        this.scene.remove(m);
      }
      this.weapons.orbs.meshes = [];

      const count = 2 + (this.weapons.orbs.level - 1);
      const geom = new THREE.SphereGeometry(0.35, 8, 8);
      const mat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });

      for (let i = 0; i < count; i++) {
        const orb = new THREE.Mesh(geom, mat);
        this.scene.add(orb);
        this.weapons.orbs.meshes.push(orb);
      }
    }

    updateOrbs(dt) {
      if (this.weapons.orbs.meshes.length === 0) {
        this.setupOrbsMesh();
      }

      this.weapons.orbs.angle += dt * 3.5;
      const count = this.weapons.orbs.meshes.length;
      const radius = this.weapons.orbs.radius;
      const p = this.player.position;

      for (let i = 0; i < count; i++) {
        const angle = this.weapons.orbs.angle + (i * Math.PI * 2) / count;
        const ox = p.x + Math.cos(angle) * radius;
        const oz = p.z + Math.sin(angle) * radius;
        const orb = this.weapons.orbs.meshes[i];
        orb.position.set(ox, 1.0, oz);

        // Check collision with enemies
        for (const enemy of this.enemies) {
          if (!enemy.alive) continue;
          if (Math.hypot(enemy.mesh.position.x - ox, enemy.mesh.position.z - oz) < 0.9) {
            this.hitEnemy(enemy, this.weapons.orbs.damage * this.player.might, null);
          }
        }
      }
    }

    setupGarlicMesh() {
      if (this.weapons.garlic.mesh) return;
      const geom = new THREE.RingGeometry(this.weapons.garlic.radius - 0.2, this.weapons.garlic.radius, 32);
      const mat = new THREE.MeshBasicMaterial({
        color: 0x22c55e,
        side: THREE.DoubleSide,
        transparent: true,
        opacity: 0.35
      });
      const ring = new THREE.Mesh(geom, mat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.1;
      this.scene.add(ring);
      this.weapons.garlic.mesh = ring;
    }

    updateGarlic(dt) {
      this.setupGarlicMesh();
      if (this.weapons.garlic.mesh) {
        this.weapons.garlic.mesh.position.x = this.player.position.x;
        this.weapons.garlic.mesh.position.z = this.player.position.z;
        this.weapons.garlic.mesh.rotation.z += dt * 1.5;
      }

      this.weapons.garlic.timer += dt;
      if (this.weapons.garlic.timer >= this.weapons.garlic.interval) {
        this.weapons.garlic.timer = 0;
        const p = this.player.position;
        const r = this.weapons.garlic.radius;

        for (const enemy of this.enemies) {
          if (!enemy.alive) continue;
          if (Math.hypot(enemy.mesh.position.x - p.x, enemy.mesh.position.z - p.z) <= r) {
            this.hitEnemy(enemy, this.weapons.garlic.damage * this.player.might, null);
            // Slow down
            enemy.speed = Math.max(enemy.baseSpeed * 0.6, 1.0);
          }
        }
      }
    }

    fireCross() {
      // Find closest enemy
      let closest = null;
      let minDist = 999;
      for (const e of this.enemies) {
        if (!e.alive) continue;
        const d = Math.hypot(e.mesh.position.x - this.player.position.x, e.mesh.position.z - this.player.position.z);
        if (d < minDist) {
          minDist = d;
          closest = e;
        }
      }

      let dir = new THREE.Vector3(1, 0, 0);
      if (closest) {
        dir.subVectors(closest.mesh.position, this.player.position).setY(0).normalize();
      }

      const geom = new THREE.BoxGeometry(0.7, 0.7, 0.15);
      const mat = new THREE.MeshBasicMaterial({ color: 0x60a5fa });
      const crossMesh = new THREE.Mesh(geom, mat);
      crossMesh.position.copy(this.player.position).setY(1.0);
      this.scene.add(crossMesh);

      this.projectiles.push({
        mesh: crossMesh,
        dir: dir,
        speed: 14,
        life: 0,
        maxLife: 2.2,
        damage: this.weapons.cross.damage * this.player.might,
        isReturning: false
      });
    }

    updateProjectiles(dt) {
      for (let i = this.projectiles.length - 1; i >= 0; i--) {
        const p = this.projectiles[i];
        p.life += dt;
        p.mesh.rotation.z += dt * 16;

        if (p.life > p.maxLife * 0.5 && !p.isReturning) {
          p.isReturning = true;
          p.dir.negate();
        }

        p.mesh.position.x += p.dir.x * p.speed * dt;
        p.mesh.position.z += p.dir.z * p.speed * dt;

        // Collision with enemies
        for (const enemy of this.enemies) {
          if (!enemy.alive) continue;
          if (Math.hypot(enemy.mesh.position.x - p.mesh.position.x, enemy.mesh.position.z - p.mesh.position.z) < 1.0) {
            this.hitEnemy(enemy, p.damage, null);
          }
        }

        if (p.life >= p.maxLife) {
          this.scene.remove(p.mesh);
          p.mesh.geometry.dispose();
          p.mesh.material.dispose();
          this.projectiles.splice(i, 1);
        }
      }
    }

    // =========================================================
    // 6. Enemies & Swarm Spawning
    // =========================================================
    handleEnemySpawner(dt) {
      this.spawnTimer += dt;
      if (this.spawnTimer >= this.spawnRate) {
        this.spawnTimer = 0;
        this.spawnWave();
      }

      // Check Boss Spawn at 150 seconds (2m 30s)
      if (this.gameTime >= 150 && !this.boss) {
        this.spawnDraculaBoss();
      }
    }

    spawnWave() {
      // Calculate wave size based on time
      const timeMin = this.gameTime / 60;
      const count = Math.min(3 + Math.floor(timeMin * 3), 12);

      for (let i = 0; i < count; i++) {
        // Spawn in circle around player outside view
        const angle = Math.random() * Math.PI * 2;
        const dist = 22 + Math.random() * 8;
        const sx = this.player.position.x + Math.cos(angle) * dist;
        const sz = this.player.position.z + Math.sin(angle) * dist;

        if (timeMin < 0.8) {
          this.spawnBat(sx, sz);
        } else if (timeMin < 1.8) {
          if (Math.random() < 0.6) this.spawnSkeleton(sx, sz);
          else this.spawnBat(sx, sz);
        } else {
          const r = Math.random();
          if (r < 0.4) this.spawnBat(sx, sz);
          else if (r < 0.8) this.spawnSkeleton(sx, sz);
          else this.spawnZombie(sx, sz);
        }
      }
    }

    spawnBat(x, z) {
      const mesh = MeshFactory.buildBatMesh();
      mesh.position.set(x, 1.2, z);
      this.scene.add(mesh);
      this.enemies.push({
        type: 'bat',
        mesh,
        hp: 20,
        maxHp: 20,
        speed: 4.8,
        baseSpeed: 4.8,
        damage: 10,
        alive: true,
        wingCycle: Math.random()
      });
    }

    spawnSkeleton(x, z) {
      const mesh = MeshFactory.buildSkeletonMesh();
      mesh.position.set(x, 0, z);
      this.scene.add(mesh);
      this.enemies.push({
        type: 'skeleton',
        mesh,
        hp: 45,
        maxHp: 45,
        speed: 2.8,
        baseSpeed: 2.8,
        damage: 16,
        alive: true
      });
    }

    spawnZombie(x, z) {
      const mesh = MeshFactory.buildSkeletonMesh();
      // Tint zombie green
      mesh.traverse((child) => {
        if (child.isMesh) child.material = new THREE.MeshLambertMaterial({ color: 0x15803d });
      });
      mesh.position.set(x, 0, z);
      this.scene.add(mesh);
      this.enemies.push({
        type: 'zombie',
        mesh,
        hp: 90,
        maxHp: 90,
        speed: 1.8,
        baseSpeed: 1.8,
        damage: 22,
        alive: true
      });
    }

    spawnDraculaBoss() {
      this.sound.playBossRoar();
      const mesh = MeshFactory.buildBossMesh();
      const angle = Math.random() * Math.PI * 2;
      mesh.position.set(
        this.player.position.x + Math.cos(angle) * 20,
        0,
        this.player.position.z + Math.sin(angle) * 20
      );
      this.scene.add(mesh);

      this.boss = {
        type: 'dracula',
        mesh,
        hp: 1200,
        maxHp: 1200,
        speed: 2.4,
        baseSpeed: 2.4,
        damage: 35,
        alive: true
      };
      this.enemies.push(this.boss);

      document.getElementById('boss-hud').classList.remove('hidden');
    }

    updateEnemies(dt) {
      const p = this.player.position;

      for (let i = this.enemies.length - 1; i >= 0; i--) {
        const e = this.enemies[i];
        if (!e.alive) continue;

        // Move towards player
        const dx = p.x - e.mesh.position.x;
        const dz = p.z - e.mesh.position.z;
        const dist = Math.hypot(dx, dz);

        if (dist > 0.1) {
          const nx = dx / dist;
          const nz = dz / dist;
          e.mesh.position.x += nx * e.speed * dt;
          e.mesh.position.z += nz * e.speed * dt;

          e.mesh.rotation.y = Math.atan2(nx, nz);
        }

        // Bat wing flapping animation
        if (e.type === 'bat' && e.mesh.leftWing && e.mesh.rightWing) {
          e.wingCycle += dt * 18;
          const flap = Math.sin(e.wingCycle) * 0.45;
          e.mesh.leftWing.rotation.z = flap;
          e.mesh.rightWing.rotation.z = -flap;
        }

        // Check player attack contact
        if (dist < 1.1) {
          this.damagePlayer(e.damage * dt);
        }
      }
    }

    hitEnemy(enemy, damage, knockback = null) {
      if (!enemy.alive) return;
      this.sound.playHit();
      enemy.hp -= damage;
      this.showDamageNumber(enemy.mesh.position, damage);

      // Flash enemy white briefly
      enemy.mesh.traverse((c) => {
        if (c.isMesh && c.material) {
          const origColor = c.material.color.getHex();
          c.material.color.setHex(0xffffff);
          setTimeout(() => {
            if (c.material) c.material.color.setHex(origColor);
          }, 60);
        }
      });

      if (knockback) {
        enemy.mesh.position.add(knockback);
      }

      // Update boss health bar if applicable
      if (enemy === this.boss) {
        const pct = Math.max(0, (enemy.hp / enemy.maxHp) * 100);
        document.getElementById('boss-hp-fill').style.width = `${pct}%`;
      }

      if (enemy.hp <= 0) {
        this.killEnemy(enemy);
      }
    }

    killEnemy(enemy) {
      enemy.alive = false;
      this.kills++;
      document.getElementById('kill-display').innerText = this.kills;

      // Drop Soul Gem
      this.dropGem(enemy.mesh.position.x, enemy.mesh.position.z, enemy.type === 'dracula' ? 50 : 1);

      // Death particles
      this.createDeathParticles(enemy.mesh.position);

      this.scene.remove(enemy.mesh);
      const idx = this.enemies.indexOf(enemy);
      if (idx !== -1) this.enemies.splice(idx, 1);

      if (enemy === this.boss) {
        this.boss = null;
        document.getElementById('boss-hud').classList.add('hidden');
        this.triggerVictory();
      }
    }

    createDeathParticles(pos) {
      for (let i = 0; i < 6; i++) {
        const geom = new THREE.BoxGeometry(0.15, 0.15, 0.15);
        const mat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
        const pMesh = new THREE.Mesh(geom, mat);
        pMesh.position.copy(pos);
        this.scene.add(pMesh);

        this.particles.push({
          mesh: pMesh,
          vel: new THREE.Vector3(
            (Math.random() - 0.5) * 6,
            Math.random() * 5 + 2,
            (Math.random() - 0.5) * 6
          ),
          life: 0.4
        });
      }
    }

    updateParticles(dt) {
      for (let i = this.particles.length - 1; i >= 0; i--) {
        const p = this.particles[i];
        p.life -= dt;
        p.mesh.position.addScaledVector(p.vel, dt);
        p.vel.y -= 9.8 * dt;

        if (p.life <= 0) {
          this.scene.remove(p.mesh);
          p.mesh.geometry.dispose();
          p.mesh.material.dispose();
          this.particles.splice(i, 1);
        }
      }
    }

    // =========================================================
    // 7. Soul Gem & Leveling
    // =========================================================
    dropGem(x, z, expValue = 1) {
      const mesh = MeshFactory.buildGemMesh();
      mesh.position.set(x, 0.4, z);
      this.scene.add(mesh);

      this.gems.push({
        mesh,
        exp: expValue,
        collected: false
      });
    }

    updateGems(dt) {
      const p = this.player.position;
      const magnet = this.player.magnetRadius;

      for (let i = this.gems.length - 1; i >= 0; i--) {
        const gem = this.gems[i];
        gem.mesh.rotation.y += dt * 3.0;

        const dist = Math.hypot(p.x - gem.mesh.position.x, p.z - gem.mesh.position.z);
        if (dist <= magnet) {
          // Accelerate towards player
          const nx = (p.x - gem.mesh.position.x) / dist;
          const nz = (p.z - gem.mesh.position.z) / dist;
          gem.mesh.position.x += nx * 14 * dt;
          gem.mesh.position.z += nz * 14 * dt;

          if (dist < 0.6) {
            // Collect
            this.sound.playGem();
            this.collectExp(gem.exp);
            this.scene.remove(gem.mesh);
            gem.mesh.geometry.dispose();
            gem.mesh.material.dispose();
            this.gems.splice(i, 1);
          }
        }
      }
    }

    collectExp(amount) {
      this.gemsCollected++;
      document.getElementById('gem-display').innerText = this.gemsCollected;

      this.player.exp += amount;
      if (this.player.exp >= this.player.nextExp) {
        this.levelUp();
      }

      this.updateHUDExp();
    }

    levelUp() {
      this.sound.playLevelUp();
      this.player.level++;
      this.player.exp = 0;
      this.player.nextExp = Math.floor(this.player.nextExp * 1.5) + 5;
      document.getElementById('level-display').innerText = this.player.level;

      this.showUpgradeCards();
    }

    showUpgradeCards() {
      this.isPaused = true;
      const modal = document.getElementById('levelup-modal');
      const container = document.getElementById('upgrade-cards');
      container.innerHTML = '';

      const pool = [
        {
          id: 'whip',
          icon: '🗡️',
          title: 'Holy Whip Lv.' + (this.weapons.whip.level + 1),
          desc: '성스러운 채찍 공격력 및 타격 범위 25% 증가',
          apply: () => {
            this.weapons.whip.level++;
            this.weapons.whip.damage *= 1.25;
            this.weapons.whip.range += 0.5;
            this.updateWeaponSlots();
          }
        },
        {
          id: 'orbs',
          icon: '🔮',
          title: 'Magic Orbs ' + (this.weapons.orbs.level === 0 ? '습득' : 'Lv.' + (this.weapons.orbs.level + 1)),
          desc: '주변을 공전하며 적을 밀쳐내는 마법 구체 활성화/추가',
          apply: () => {
            this.weapons.orbs.level++;
            this.setupOrbsMesh();
            this.updateWeaponSlots();
          }
        },
        {
          id: 'garlic',
          icon: '🧄',
          title: 'Garlic Aura ' + (this.weapons.garlic.level === 0 ? '습득' : 'Lv.' + (this.weapons.garlic.level + 1)),
          desc: '주변 마물을 정화하고 30% 감속시키는 신성 결계',
          apply: () => {
            this.weapons.garlic.level++;
            this.setupGarlicMesh();
            this.updateWeaponSlots();
          }
        },
        {
          id: 'cross',
          icon: '✝️',
          title: 'Holy Cross ' + (this.weapons.cross.level === 0 ? '습득' : 'Lv.' + (this.weapons.cross.level + 1)),
          desc: '관통 후 플레이어에게 복귀하는 부메랑 십자가 투사체',
          apply: () => {
            this.weapons.cross.level++;
            this.updateWeaponSlots();
          }
        },
        {
          id: 'might',
          icon: '⚡',
          title: 'Pure Might (공격력 증강)',
          desc: '모든 무기의 공격력 +20%',
          apply: () => {
            this.player.might += 0.2;
          }
        },
        {
          id: 'speed',
          icon: '👟',
          title: 'Wings of Hermes (이동속도)',
          desc: '헌터의 이동 속도 +18%',
          apply: () => {
            this.player.speed *= 1.18;
          }
        },
        {
          id: 'magnet',
          icon: '🧲',
          title: 'Attractorb (영혼 자석)',
          desc: '영혼 젬 흡수 반경 +40%',
          apply: () => {
            this.player.magnetRadius *= 1.4;
          }
        },
        {
          id: 'health',
          icon: '❤️',
          title: 'Vitality (생명력 회복)',
          desc: '체력 50 회복 및 최대 체력 +25',
          apply: () => {
            this.player.maxHp += 25;
            this.player.hp = Math.min(this.player.hp + 50, this.player.maxHp);
            this.updateHUDHp();
          }
        }
      ];

      // Pick 3 random
      const shuffled = pool.sort(() => 0.5 - Math.random()).slice(0, 3);
      for (const card of shuffled) {
        const div = document.createElement('div');
        div.className = 'upgrade-card';
        div.innerHTML = `
          <div class="card-icon">${card.icon}</div>
          <div class="card-title">${card.title}</div>
          <div class="card-desc">${card.desc}</div>
        `;
        div.onclick = () => {
          card.apply();
          modal.classList.add('hidden');
          this.isPaused = false;
        };
        container.appendChild(div);
      }

      modal.classList.remove('hidden');
    }

    updateWeaponSlots() {
      const container = document.getElementById('active-weapons');
      container.innerHTML = '';
      if (this.weapons.whip.level > 0) {
        container.innerHTML += `<div class="weapon-slot">🗡️ Whip Lv.${this.weapons.whip.level}</div>`;
      }
      if (this.weapons.orbs.level > 0) {
        container.innerHTML += `<div class="weapon-slot">🔮 Orbs Lv.${this.weapons.orbs.level}</div>`;
      }
      if (this.weapons.garlic.level > 0) {
        container.innerHTML += `<div class="weapon-slot">🧄 Garlic Lv.${this.weapons.garlic.level}</div>`;
      }
      if (this.weapons.cross.level > 0) {
        container.innerHTML += `<div class="weapon-slot">✝️ Cross Lv.${this.weapons.cross.level}</div>`;
      }
    }

    damagePlayer(amount) {
      if (this.isGameOver) return;
      this.player.hp -= amount;
      if (this.player.hp <= 0) {
        this.player.hp = 0;
        this.triggerGameOver();
      }
      this.updateHUDHp();
    }

    triggerGameOver() {
      this.isGameOver = true;
      this.sound.playGameOver();
      document.getElementById('stat-time').innerText = this.formatTime(this.gameTime);
      document.getElementById('stat-kills').innerText = this.kills;
      document.getElementById('stat-level').innerText = this.player.level;
      document.getElementById('stat-gems').innerText = this.gemsCollected;
      document.getElementById('gameover-heading').innerText = 'YOU WERE CONSUMED';
      document.getElementById('gameover-modal').classList.remove('hidden');
    }

    triggerVictory() {
      this.isGameOver = true;
      this.sound.playLevelUp();
      document.getElementById('stat-time').innerText = this.formatTime(this.gameTime);
      document.getElementById('stat-kills').innerText = this.kills;
      document.getElementById('stat-level').innerText = this.player.level;
      document.getElementById('stat-gems').innerText = this.gemsCollected;
      document.getElementById('gameover-heading').innerText = 'VICTORY! THE NIGHT IS CONQUERED';
      document.getElementById('gameover-heading').style.color = '#38bdf8';
      document.getElementById('gameover-modal').classList.remove('hidden');
    }

    // =========================================================
    // 8. HUD & UI Helpers
    // =========================================================
    formatTime(sec) {
      const m = Math.floor(sec / 60);
      const s = Math.floor(sec % 60);
      return `${m < 10 ? '0' : ''}${m}:${s < 10 ? '0' : ''}${s}`;
    }

    updateHUDTime() {
      document.getElementById('time-display').innerText = this.formatTime(this.gameTime);
    }

    updateHUDHp() {
      const pct = Math.max(0, (this.player.hp / this.player.maxHp) * 100);
      document.getElementById('hp-bar-fill').style.width = `${pct}%`;
      document.getElementById('hp-text').innerText = `${Math.ceil(this.player.hp)} / ${this.player.maxHp}`;
    }

    updateHUDExp() {
      const pct = Math.min(100, (this.player.exp / this.player.nextExp) * 100);
      document.getElementById('exp-bar-fill').style.width = `${pct}%`;
      document.getElementById('exp-text').innerText = `${this.player.exp} / ${this.player.nextExp} EXP`;
    }

    showDamageNumber(pos, amount) {
      const container = document.getElementById('damage-container');
      const num = document.createElement('div');
      num.className = 'damage-num' + (amount > 30 ? ' damage-crit' : '');
      num.innerText = Math.round(amount);

      // Project 3D coordinate to 2D screen coordinate
      const screenPos = pos.clone().project(this.camera);
      const x = ((screenPos.x + 1) * window.innerWidth) / 2;
      const y = ((-screenPos.y + 1) * window.innerHeight) / 2;

      num.style.left = `${x}px`;
      num.style.top = `${y}px`;
      container.appendChild(num);

      setTimeout(() => {
        if (num.parentNode) num.parentNode.removeChild(num);
      }, 800);
    }
  }

  // Safe start engine when DOM and THREE ready
  function initGame() {
    if (typeof THREE === 'undefined') {
      console.warn('[VampireGame] Three.js is still loading, waiting...');
      setTimeout(initGame, 150);
      return;
    }
    if (!window.vampireGame) {
      window.vampireGame = new VampireGame();
    }
  }

  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', initGame);
  } else {
    initGame();
  }
})();

