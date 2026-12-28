// game-state.js - Game state management: start, win, death, restart, transitions

class GameStateManager {
  constructor(game) {
    this.game = game;
  }

  /** Start a new game from level 1. */
  start(mapSeed = null) {
    this.game.level = 1;
    this.game.score = 0;
    this.game.lives = CONFIG.MAX_LIVES;
    this._startLevel(mapSeed);
  }

  /** Build the map, players and enemies for the current level. */
  _startLevel(mapSeed = null) {
    soundFX.init();

    // Generate map (use provided seed for online sync, or random)
    this.game.mapSystem = MapSystem.create(CONFIG, this.game.level || 1, mapSeed);

    // Create players
    this.game.players = [];
    const numPlayers = this.game.playerCount;

    // Clear old inputs to prevent accumulation on restart
    this.game.inputManager.playerInputs = [];

    for (let i = 0; i < numPlayers; i++) {
      const player = new Player(CONFIG, i);
      player.input = this.game.inputManager.addPlayerInput(
        this.game.isLocalTwoPlayer ? CONFIG.PLAYER_KEYBINDINGS[i] : CONFIG.SOLO_KEYBINDINGS
      );
      player.invincible = CONFIG.START_PROTECTION;
      if (this.game.absentPlayers.has(i)) {
        player.eliminated = true;
        player.alive = false;
      }
      this.game.players.push(player);
    }

    // Reset state
    this.game._levelStartScore = this.game.score;
    this.game.bombCooldown = 0;
    this.game.timeLeft = CONFIG.GAME_TIME;
    this.game.gameState = 'playing';
    this.game.enemies = [];
    this.game.bombs = [];
    this.game.explosions = [];
    this.game.powerups = [];

    // Spawn enemies
    const count = Math.min(
      CONFIG.ENEMY_COUNT + (this.game.level - 1) * CONFIG.ENEMY_ADD_PER_LEVEL,
      CONFIG.MAX_ENEMY_COUNT
    );
    const types = Object.values(CONFIG.ENEMY_TYPES);
    for (let i = 0; i < count; i++) {
      const spawn = CONFIG.ENEMY_SPAWNS[i % CONFIG.ENEMY_SPAWNS.length];
      const type = i < types.length ? types[i] : types[Math.floor(Math.random() * types.length)];
      this.game.enemies.push(new Enemy(CONFIG, spawn.x, spawn.y, type));
    }

    // Touch controls
    this.game.setupTouch();
  }

  /** Online host: someone left, so the others carry on without them. */
  removePlayer(playerIndex) {
    this.game.absentPlayers.add(playerIndex);
    const player = this.game.players[playerIndex];
    player.eliminated = true;
    player.alive = false;
    if (this.game.gameState !== 'finalWin' && this.game.players.every(p => p.eliminated)) {
      this.gameOver();
    }
  }

  gameOver() {
    this.game.gameState = 'gameover';
  }

  win() {
    if (this.game.level >= CONFIG.MAX_LEVEL) {
      this.game.gameState = 'finalWin';
      return;
    }
    this.game._levelTransitionScore = this.game.score - this.game._levelStartScore;
    this.game._levelTimer = CONFIG.LEVEL_TRANSITION_COUNTDOWN;
    this.game._levelTransitionStep = 1;
    this.game.gameState = 'levelwin';
  }

  restart() {
    this.game._checkHighScore();
    this.start();
  }

  respawn() {
    this.game.lives--;
    if (this.game.lives <= 0) {
      this.game.gameState = 'gameover';
      return;
    }
    this.game.bombs = this.game.bombs.filter(b => {
      const d = Math.abs(b.gridX - this.game.player.gridX) + Math.abs(b.gridY - this.game.player.gridY);
      return d > 2;
    });
    this.game.explosions = [];
    this.game.player.reset();
    this.game.player.invincible = 3;
    this.game.gameState = 'playing';
  }

  /** Start the next level, keeping score, lives, power-ups and eliminations. */
  advanceLevel() {
    const previousPlayers = this.game.players;
    this.game.level++;
    this._startLevel();
    for (const player of this.game.players) {
      const previous = previousPlayers[player.playerIndex];
      player.score = previous.score;
      player.lives = previous.lives;
      player.fireRange = previous.fireRange;
      player.bombCount = previous.bombCount;
      player.eliminated = previous.eliminated;
      player.alive = !previous.eliminated;
    }
  }

  handleDeath() {
    if (this.game.lives <= 0) {
      this.gameState = 'gameover';
      return;
    }
    // Clear bombs/explosions near player
    this.game.bombs = this.game.bombs.filter(b => {
      const d = Math.abs(b.gridX - this.game.player.gridX) + Math.abs(b.gridY - this.game.player.gridY);
      return d > 2;
    });
    this.game.explosions = [];
    this.game.player.reset();
    this.game.player.invincible = 3;
    this.game.gameState = 'playing';
  }
}
