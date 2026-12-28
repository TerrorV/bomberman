// game.js - Main game loop with multiplayer support

class Game {
  constructor(canvas) {
    this.ctx = canvas.getContext('2d');
    this.inputManager = new InputManager();
    this.ui = new UI(this.ctx, this.ctx.canvas);
    // Register default player inputs so start screen can detect key presses
    this.inputManager.addPlayerInput({
      up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD', bomb: 'Space'
    });
    this.inputManager.addPlayerInput({
      up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight', bomb: 'Enter'
    });

    // state
    this.mapSystem = null;
    this.players = [];          // replaces this.player
    this.currentPlayer = 0;     // index of player whose turn (for death/respawn)
    this.enemies = [];
    this.bombs = [];
    this.explosions = [];
    this.powerups = [];
    this.gameState = 'start';
    this.score = 0;             // single-player score (backward compat)
    this.level = 1;
    this.bombCooldown = 0;
    this.deathAnimTimer = 0;
    this.timeLeft = CONFIG.GAME_TIME;
    this.lives = CONFIG.MAX_LIVES; // single-player lives (backward compat)
    this.particles = new ParticleSystem();
    this.powerupSystem = new PowerUpSystem(this);
    this.timer = new Timer(this);
    this.levelSystem = new Level(this);
    this.highScore = this._loadHighScore();
    this.isTouchDevice = false;
    this.touchControls = [];     // one per local player
    this.stateManager = new GameStateManager(this);
    this._levelTimer = 0;
    this._levelTransitionStep = 0;
    this._levelTransitionScore = 0;
    this._levelStartScore = 0;

    // Battle mode: last one standing, instead of co-op against enemies
    this.battle = false;
    this.roundWinner = -1;       // player index, or -1 for a draw
    this._roundEndTimer = 0;

    // Online play (see online-integration.js)
    this.network = null;
    this.connectionUI = null;
    this.isOnlineHost = false;
    this.isOnlineClient = false;
    this.localPlayerIndex = 0;   // which player is on this device
    this.onlinePlayerCount = 0;
    this.absentPlayers = new Set(); // host: indexes of players who left this online game
  }

  _detectTouch() {
    if ('ontouchstart' in window || navigator.maxTouchPoints > 0) {
      document.body.classList.add('touch-device');
      this.isTouchDevice = true;
      this.setupTouch();
    }
  }

  // Two players sharing this device, as opposed to single-player or online
  get isLocalTwoPlayer() {
    return CONFIG.MULTIPLAYER_MODE && !this.isOnlineHost && !this.isOnlineClient;
  }

  get playerCount() {
    if (this.isOnlineHost || this.isOnlineClient) return this.onlinePlayerCount;
    return CONFIG.MULTIPLAYER_MODE ? CONFIG.LOCAL_PLAYERS : 1;
  }

  // Show one set of touch controls per player on this device
  setupTouch() {
    if (!this.isTouchDevice) return;
    const localPlayers = this.isLocalTwoPlayer ? [0, 1] : [this.localPlayerIndex];
    if (this.touchControls.map(c => c.playerIndex).join() === localPlayers.join()) return;
    this.touchControls.forEach(c => c.hide());
    this.touchControls = localPlayers.map((playerIndex, slot) => new TouchControls(this, playerIndex, slot));
    this.touchControls.forEach(c => c.show());
    resizeCanvas(this.ctx.canvas);
  }

  // Start screen: 1 player -> 2-player co-op -> 2-player battle -> 1 player
  _nextMode() {
    const wasCoop = CONFIG.MULTIPLAYER_MODE && !this.battle;
    CONFIG.MULTIPLAYER_MODE = !this.battle;
    this.battle = wasCoop;
    this.setupTouch();
  }

  start(mapSeed) { this.stateManager.start(mapSeed); }
  gameOver() { this.stateManager.gameOver(); }
  win() { this.stateManager.win(); }
  restart() { this.stateManager.restart(); }
  respawn() { this.stateManager.respawn(); }

  _getGridOffset() {
    const cs = CONFIG.CELL_SIZE;
    const canvas = this.ctx.canvas;
    return {
      cx: (canvas.width - cs * CONFIG.COLS) / 2,
      cy: CONFIG.HUD_HEIGHT,
      cs,
      canvas,
    };
  }

  // Returns the first alive player (for backward compatibility with single-player code paths)
  get player() {
    if (this.players.length > 0) return this.players[0];
    return null;
  }

  // B5+B6: returns true if a bomb or enemy in the grid cell blocks this player
  _isBlocked(gx, gy, player) {
    // Classic rule: a player standing on a bomb can walk off it, but nobody can walk onto one
    const hasBomb = this.bombs.some(b => b.gridX === gx && b.gridY === gy);
    if (hasBomb && !player.occupiesCell(gx, gy)) return true;
    // Check alive enemies
    for (const enemy of this.enemies) {
      if (enemy.alive && enemy.gridX === gx && enemy.gridY === gy) {
        return true;
      }
    }
    return false;
  }

  // Find the nearest alive player to an enemy (for AI targeting)
  _nearestAlivePlayer(enemy) {
    let nearest = null;
    let minDist = Infinity;
    for (const player of this.players) {
      if (!player.alive) continue;
      const dist = Math.abs(enemy.gridX - player.gridX) + Math.abs(enemy.gridY - player.gridY);
      if (dist < minDist) {
        minDist = dist;
        nearest = player;
      }
    }
    return nearest;
  }

  render() {
    const ctx = this.ctx;
    const canvas = ctx.canvas;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const { cs, cx, cy } = this._getGridOffset();

    // Only render game elements when mapSystem exists (not on start screen)
    if (this.mapSystem) {
      // Map
      this.mapSystem.render(ctx, cx, cy);

      // Powerups
      this.powerups.forEach(p => p.render(ctx, cx, cy, CONFIG));

      // Bombs
      this.bombs.forEach(b => b.render(ctx, cx, cy, CONFIG));

      // Explosions
      this.explosions.forEach(e => e.render(ctx, cx, cy, CONFIG));

      // Particles
      if (['playing', 'dying', 'roundover'].includes(this.gameState)) {
        this.particles.render(ctx, cx, cy, cs);
      }

      // Players - render all
      for (const player of this.players) {
        player.render(ctx, cx, cy);
      }

      // Enemies
      this.enemies.forEach(e => e.render(ctx, cx, cy, CONFIG));
    }

    // HUD
    this.ui.renderHUD(this);

    // Start screen
    if (this.gameState === 'start') {
      this.ui.renderStartScreen(this);
    }

    // Game state text
    this.ui.renderStateText(this);

    // Level transition overlay
    this.ui.renderLevelTransition(this);
    this.ui.renderRoundOver(this);
  }

  update(dt) {
    dt = Math.min(Math.max(dt, 0), CONFIG.MAX_FRAME_TIME);
    if (this.isOnlineClient) {
      this._updateOnlineClient(dt);
      return;
    }
    if (this.gameState === 'playing') {
      this._updatePlaying(dt);
    }
    this.particles.update(dt);
    if (this.gameState === 'dying') {
      this.deathAnimTimer -= dt;
      this.explosions = this.explosions.filter(e => !e.update(dt));
      const { cs, cx, cy } = this._getGridOffset();
      this.explosions.forEach(e => e.render(this.ctx, cx, cy, CONFIG));
      if (this.deathAnimTimer <= 0) {
        this._handlePlayerDeath();
      }
    }
    // Save straight away: the player may close the page instead of restarting
    if (this.gameState === 'gameover' || this.gameState === 'finalWin') this._checkHighScore();
    // Restart on R or tap (mobile)
    const anyRestart = this.inputManager.playerInputs.some(inp => inp.isPressed('KeyR'));
    if ((this.gameState === 'gameover' || this.gameState === 'finalWin') && (anyRestart || this._touchTap)) {
      this._touchTap = false;
      this.start();
    }
    if (this.gameState === 'finalWin') {
      const anyEnter = this.inputManager.playerInputs.some(inp => inp.isPressed('Enter'));
      if (anyEnter) {
        this.start();
      }
    }
    // Battle: show the round result, then play on
    if (this.gameState === 'roundover') {
      this.explosions = this.explosions.filter(e => !e.update(dt));
      this._levelTimer -= dt;
      if (this._levelTimer <= 0) this.stateManager.nextRound();
    }
    // Level transition countdown
    if (this.gameState === 'levelwin') {
      this._levelTimer -= dt;
      if (this._levelTimer <= 0) {
        this.stateManager.advanceLevel();
      }
    }
    if (this.gameState === 'start') {
      if (this.connectionUI?.isVisible) {
        this.inputManager.updateAll();
        return;
      }
      // Check key presses BEFORE updateAll() so isPressed() edge detection works
      // Toggle multiplayer mode with Tab
      const anyTab = this.inputManager.playerInputs.some(inp => inp.isPressed('Tab'));
      // Open online multiplayer menu with O
      const anyO = this.inputManager.playerInputs.some(inp => inp.isPressed('KeyO'));
      // Start game if any player presses their bomb key or Enter
      const anyStart = this.inputManager.playerInputs.some(
        inp => inp.bombPressed || inp.isPressed('Enter')
      );
      this.inputManager.updateAll();
      if (anyTab) {
        this._nextMode();
      }
      if (anyO) {
        this.connectionUI?.show();
        return;
      }
      if (anyStart || this._touchTap) { this.start(); this.gameState = 'playing'; this._touchTap = false; }
      return;
    }
    this.inputManager.updateAll();
    // In every state, so the client also sees deaths, level changes and game over
    if (this.isOnlineHost) this.network.tick(dt);
  }

  // The host runs the game; the client sends input and shows the host's snapshots
  _updateOnlineClient(dt) {
    const { input } = this.players[this.localPlayerIndex];
    this.network.sendInput(input.moveDir, input.bombDown);
    this.network.updateClient(dt);

    // Keep animations moving between snapshots
    this.bombs.forEach(b => b.update(dt));
    this.powerups.forEach(p => p.update(dt));
    this.enemies.forEach(e => { e.blinkTimer += dt; });
    this.explosions = this.explosions.filter(e => !e.update(dt));
    this.particles.update(dt);

    this.inputManager.updateAll();
    this.network.tick(dt); // last: ends the game if the host is gone
  }

   _onCanvasTap(x, y) {
     // Ignore canvas taps when connection overlay is visible
     if (this.connectionUI && this.connectionUI.isVisible) {
       return;
     }
     if (this.gameState === 'start') {
       const canvasW = this.ctx.canvas.width;
       const canvasH = this.ctx.canvas.height;
       // Detect tap on the "Online Multiplayer" button using actual button boundaries
       // Button is rendered in UI.renderStartScreen() at:
       //   btnY = canvasH/2 + 140, btnW = 280, btnH = 44
       const btnY = canvasH / 2 + 140;
       const btnW = 280;
       const btnH = 44;
       const btnLeft = canvasW / 2 - btnW / 2;
       const btnRight = canvasW / 2 + btnW / 2;
       const btnTop = btnY - btnH / 2;
       const btnBottom = btnY + btnH / 2;
       // Add 10px padding around the button for a more generous touch target
       const pad = 10;
       if (x >= btnLeft - pad && x <= btnRight + pad && y >= btnTop - pad && y <= btnBottom + pad) {
         if (this.connectionUI) {
           this.connectionUI.show();
         }
         return;
       }
       // Upper half of screen (above the title): toggle mode (1P / 2P)
       if (y < canvasH / 2 - 50) {
         this._nextMode();
         return;
       }
       // Middle area: start game
       this._touchTap = true;
       return;
     }
    if (this.gameState === 'gameover' || this.gameState === 'finalWin') {
      this._touchTap = true;
    }
  }

  _updatePlaying(dt) {
    const cs = CONFIG.CELL_SIZE;
    const canvas = this.ctx.canvas;

    // 1. Each player moves independently
    for (const player of this.players) {
      if (!player.alive) continue;
      let dir;
      if (this.isOnlineHost && player.playerIndex !== this.localPlayerIndex) {
        // Keep the last remote direction between messages, so speed doesn't depend on message rate
        player._remoteInputAge += dt;
        if (player._remoteInputAge > CONFIG.REMOTE_INPUT_TIMEOUT) player._remoteMoveDir = null;
        dir = player._remoteMoveDir || { dx: 0, dy: 0 };
      } else {
        dir = player.input.moveDir;
      }
      if (dir.dx !== 0 || dir.dy !== 0) {
        player.move(dir.dx, dir.dy, dt, this.mapSystem, (gx, gy) => this._isBlocked(gx, gy, player));
      }
    }

    // 2. Each player can place bombs
    for (const player of this.players) {
      if (!player.alive) continue;
      if (!player._bombCooldown) player._bombCooldown = 0;
      player._bombCooldown -= dt;

      let bombTrigger;
      if (this.isOnlineHost && player.playerIndex !== this.localPlayerIndex) {
        bombTrigger = player._remoteBombDown || false;
        // Clear after consuming (edge-trigger)
        player._remoteBombDown = false;
      } else {
        bombTrigger = player.input.bombDown;
      }
      if (player._bombCooldown <= 0 && bombTrigger) {
        const alreadyHasBomb = this.bombs.some(b => b.gridX === player.gridX && b.gridY === player.gridY);
        if (!alreadyHasBomb) {
          const bombData = player.placeBomb();
          if (bombData) {
            bombData.ownerIndex = player.playerIndex;
            const bomb = new Bomb(bombData.gridX, bombData.gridY, CONFIG);
            bomb.ownerIndex = player.playerIndex;
            this.bombs.push(bomb);
            soundFX.place();
            player._bombCooldown = 0.15;
          }
        } else {
          player._bombCooldown = 0.15;
        }
      }
    }

    // 3. Update bombs (with chain reaction support)
    const newExplosions = [];
    const explodedSet = new Set();

    const processBomb = (bomb) => {
      const bombKey = bomb.gridX + ',' + bomb.gridY;
      if (explodedSet.has(bombKey)) return;
      explodedSet.add(bombKey);

      // Find the fire range of the owner
      let ownerFireRange = CONFIG.FIRE_RANGE;
      if (bomb.ownerIndex >= 0) {
        const owner = this.players.find(p => p.playerIndex === bomb.ownerIndex);
        if (owner) ownerFireRange = owner.fireRange;
      } else {
        // Fallback to first player's fire range for backward compat
        ownerFireRange = this.players[0]?.fireRange || CONFIG.FIRE_RANGE;
      }

      const fireCells = bomb.explode(CONFIG, ownerFireRange, {
        WALL_CHECK: (x, y) => this.mapSystem.isWall(x, y),
        BLOCK_CHECK: (x, y) => this.mapSystem.isBlock(x, y),
        BOMB_CHECK: (x, y) => {
          const checkKey = x + ',' + y;
          for (const other of this.bombs) {
            const otherKey = other.gridX + ',' + other.gridY;
            if (other.gridX === x && other.gridY === y && !explodedSet.has(otherKey)) {
              processBomb(other);
              return true;
            }
          }
          return false;
        },
      });
      newExplosions.push(new Explosion(fireCells, CONFIG));
      // Spawn particles for each fire cell
      for (const cell of fireCells) {
        this.particles.burst(cell.x, cell.y, 'radial', 6);
      }
      // Decrement bombs placed for the owner
      if (bomb.ownerIndex >= 0) {
        const owner = this.players.find(p => p.playerIndex === bomb.ownerIndex);
        if (owner) owner.bombsPlaced--;
      } else {
        // Backward compat: decrement first player
        if (this.players[0]) this.players[0].bombsPlaced--;
      }
    };

    this.bombs = this.bombs.filter(bomb => {
      const expired = bomb.update(dt);
      if (expired) {
        processBomb(bomb);
        return false;
      }
      return true;
    });

    // Remove bombs that were chain-detonated
    this.bombs = this.bombs.filter(bomb => {
      const key = bomb.gridX + ',' + bomb.gridY;
      if (explodedSet.has(key)) return false;
      return true;
    });

    // 4. Process explosions - track destroyed blocks BEFORE destroying, then spawn powerups
    let hasExplosion = false;
    const destroyedBlockCells = [];
    for (const exp of newExplosions) {
      hasExplosion = true;
      for (const cell of exp.fireCells) {
        if (this.mapSystem.isBlock(cell.x, cell.y)) {
          destroyedBlockCells.push({ x: cell.x, y: cell.y });
          this.mapSystem.destroyBlock(cell.x, cell.y);
        }
      }
    }
    if (hasExplosion) {
      soundFX.explosion();
    }
    this.powerupSystem.spawnFromDestroyedBlocks(destroyedBlockCells);

    // Merge new explosions
    const existingKeys = new Set(this.explosions.map(e => e.fireCells.map(c => c.x + ',' + c.y).join('-')));
    for (const exp of newExplosions) {
      const key = exp.fireCells.map(c => c.x + ',' + c.y).join('-');
      if (!existingKeys.has(key)) {
        this.explosions.push(exp);
      }
    }

    // Update explosions
    this.explosions = this.explosions.filter(exp => !exp.update(dt));

    // Kill enemies hit by explosions
    this.levelSystem.killEnemiesInExplosions(this.explosions, newExplosions);

    // Check ALL players for explosion hits
    for (const player of this.players) {
      this.levelSystem.checkPlayerExplosionHit(player, this.explosions, newExplosions);
    }

    // 6. Update enemies - target nearest player
    for (const enemy of this.enemies) {
      if (!enemy.alive) continue;
      const targetPlayer = this._nearestAlivePlayer(enemy);
      if (targetPlayer) {
        enemy.update(dt, this.mapSystem, targetPlayer, (gx, gy) => {
          for (const bomb of this.bombs) {
            if (bomb.gridX === gx && bomb.gridY === gy) return true;
          }
          return false;
        });
        this.levelSystem.checkEnemyCollision(enemy, this.players);
      }
    }

    // 7. Check powerup pickup for ALL players + speed timer
    this.powerupSystem.processPickupForAll(this.players, dt);

    // 8. Timer countdown + win check
    const timerResult = this.timer.update(dt);
    if (timerResult === 'timeout' || timerResult === 'win') {
      return;
    }
  }

  _generateDeathExplosion(gx, gy) {
    return this.levelSystem._generateDeathExplosion(gx, gy);
  }

  _loadHighScore() {
    return this.levelSystem._loadHighScore();
  }

  _saveHighScore() {
    this.levelSystem._saveHighScore();
  }

  _checkHighScore() {
    this.levelSystem._checkHighScore();
  }

  _handlePlayerDeath() {
    this.levelSystem.handleDeath();
  }
}

let game = null;
let lastTime = 0;

function gameLoop(timestamp) {
  const dt = (timestamp - lastTime) / 1000;
  lastTime = timestamp;

  game.update(dt);
  game.render();
  requestAnimationFrame(gameLoop);
}

function resizeCanvas(canvas) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const cs = CONFIG.CELL_SIZE;
  const gw = cs * CONFIG.COLS;
  const gh = CONFIG.HUD_HEIGHT + cs * CONFIG.ROWS;

  canvas.width = gw;
  canvas.height = gh;

  // Keep the canvas above the touch controls
  let touchOverlayHeight = 0;
  document.querySelectorAll('.touch-overlay').forEach(el => { touchOverlayHeight += el.offsetHeight; });
  document.body.style.paddingBottom = `${touchOverlayHeight}px`;
  const availableHeight = vh - touchOverlayHeight;

  const scaleX = vw / gw;
  const scaleY = availableHeight / gh;
  const scale = Math.min(scaleX, scaleY);

  canvas.style.width = `${Math.floor(gw * scale)}px`;
  canvas.style.height = `${Math.floor(gh * scale)}px`;
}

function init() {
  const canvas = document.getElementById('gameCanvas');
  game = new Game(canvas);
  game._detectTouch();
  lastTime = performance.now();
  requestAnimationFrame(gameLoop);

  resizeCanvas(canvas);
  window.addEventListener('resize', () => resizeCanvas(canvas));

  // Taps also arrive as clicks, so a separate touch listener would handle them twice
  canvas.addEventListener('click', e => {
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width * canvas.width;
    const y = (e.clientY - rect.top) / rect.height * canvas.height;
    game._onCanvasTap(x, y);
  });
}

  window.addEventListener('DOMContentLoaded', init);
