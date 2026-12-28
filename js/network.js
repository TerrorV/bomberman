// network.js — PeerJS-based P2P network for Bomberman multiplayer
// Uses PeerJS hosted signaling (no server needed) with simple room codes
// Host-authoritative: the host runs the game and sends snapshots, the client sends input

const PEER_OPTIONS = {
  debug: 1,
  config: {
    iceServers: [
      { urls: 'stun:stun.l.google.com:19302' },
      { urls: 'stun:stun1.l.google.com:19302' },
      { urls: 'stun:stun2.l.google.com:19302' },
    ],
  },
};

class NetworkManager {
  constructor(game = null) {
    this.game = game;
    this.isHost = false;
    this.isConnected = false;
    this.roomCode = '';
    this.ping = 0;

    // PeerJS
    this.peer = null;
    this.conn = null;

    // Callbacks
    this.onConnect = null;
    this.onDisconnect = null;
    this.onMessage = null; // receives each parsed message

    // Timers, in seconds
    this._pingTimer = 0;
    this._silentTime = 0;    // since the last message from the other player
    this._stateSendTimer = 0;

    // Host: sounds since the last snapshot
    this._pendingSounds = [];

    // Client: newest snapshot not yet applied, and movement towards the last applied one
    this._pendingState = null;
    this._interpTimer = 0;
    this._lastExplosionId = 0;
  }

  // ========== Generate a readable room code ==========

  static generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0, 1
    let code = '';
    for (let i = 0; i < 6; i++) code += chars[Math.floor(Math.random() * chars.length)];
    return code;
  }

  // ========== Host: create a room ==========

  /** Resolves with the room code once other players can join. */
  startHosting() {
    this.isHost = true;
    const peer = new Peer('bm-' + NetworkManager.generateRoomCode(), PEER_OPTIONS);
    this.peer = peer;

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Could not create a room - try again')), 10000);

      peer.on('open', (peerId) => {
        clearTimeout(timeout);
        this.roomCode = peerId.replace('bm-', '');
        resolve(this.roomCode);
      });

      peer.on('error', (err) => {
        clearTimeout(timeout);
        if (this.peer !== peer) return; // cancelled
        console.error('[Network] Host peer error:', err);
        if (err.type === 'unavailable-id' && !this.roomCode) {
          // Someone else has this code: try another
          peer.destroy();
          this.startHosting().then(resolve, reject);
        } else {
          reject(err);
        }
      });

      // Phones drop the signaling connection when the host switches apps to share the code
      peer.on('disconnected', () => {
        setTimeout(() => {
          if (this.peer === peer && this.roomCode && !peer.destroyed && !this.isConnected) peer.reconnect();
        }, 1000);
      });

      peer.on('connection', conn => this._acceptConnection(conn));
    });
  }

  _acceptConnection(conn) {
    if (this.isConnected) {
      // The room already has two players: say so instead of replacing the current one
      conn.on('open', () => {
        conn.send(JSON.stringify({ type: 'full' }));
        setTimeout(() => conn.close(), 1000);
      });
      return;
    }
    this._setupConnection(conn);
  }

  // ========== Client: join an existing room ==========

  /** Resolves once connected to the host. */
  joinRoom(roomCode) {
    this.isHost = false;
    const peer = new Peer(undefined, PEER_OPTIONS);
    this.peer = peer;

    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Could not reach the host - check the code')), 15000);
      const fail = (err) => {
        clearTimeout(timeout);
        reject(err);
      };

      peer.on('open', () => {
        const conn = peer.connect('bm-' + roomCode, { reliable: true });
        this._setupConnection(conn);
        conn.on('open', () => {
          clearTimeout(timeout);
          resolve();
        });
        conn.on('error', fail);
      });

      peer.on('error', (err) => {
        fail(err.type === 'peer-unavailable' ? new Error('Room not found - check the code') : err);
      });
    });
  }

  // ========== Connection setup (both sides) ==========

  _setupConnection(conn) {
    this.conn = conn;

    conn.on('data', (data) => {
      if (conn === this.conn) this._handleRawData(data);
    });

    conn.on('open', () => {
      if (conn !== this.conn) {
        conn.close(); // another player connected first
        return;
      }
      this.isConnected = true;
      this._silentTime = 0;
      if (this.onConnect) this.onConnect();
    });

    conn.on('close', () => {
      if (conn === this.conn) this._connectionLost();
    });

    conn.on('error', err => console.error('[Network] Connection error:', err));
  }

  _connectionLost() {
    if (!this.isConnected) return;
    this.isConnected = false;
    if (this.onDisconnect) this.onDisconnect();
  }

  // ========== Send / Receive ==========

  sendMessage(message) {
    if (this.conn && this.isConnected) this.conn.send(JSON.stringify(message));
  }

  sendInput(moveDir, bombDown) {
    this.sendMessage({ type: 'input', moveDir, bombDown });
  }

  _handleRawData(data) {
    let msg;
    try {
      msg = JSON.parse(data);
    } catch (e) {
      return;
    }
    if (!msg) return;
    this._silentTime = 0;
    if (this.onMessage) this.onMessage(msg);

    if (msg.type === 'state' && !this.isHost) {
      this._receiveState(msg.data);
    } else if (msg.type === 'input' && this.isHost) {
      this._applyRemoteInput(msg);
    } else if (msg.type === 'ping') {
      this.sendMessage({ type: 'pong', timestamp: msg.timestamp });
    } else if (msg.type === 'pong') {
      this.ping = Math.round(performance.now() - msg.timestamp);
    }
  }

  /** Call once per frame (dt in seconds). May end the game if the other player is gone. */
  tick(dt) {
    this._silentTime += dt;
    if (this._silentTime > CONFIG.DISCONNECT_TIMEOUT) {
      this._connectionLost();
      return;
    }

    this._pingTimer -= dt;
    if (this._pingTimer <= 0) {
      this._pingTimer = 2;
      this.sendMessage({ type: 'ping', timestamp: performance.now() });
    }

    if (this.isHost) {
      this._stateSendTimer -= dt;
      if (this._stateSendTimer <= 0) {
        this._stateSendTimer = CONFIG.STATE_INTERVAL;
        const sounds = this._pendingSounds.splice(0);
        this.sendMessage({ type: 'state', data: { ...this.serializeState(), sounds } });
      }
    }
  }

  // ========== Host ==========

  queueSound(name) {
    this._pendingSounds.push(name);
  }

  _applyRemoteInput({ moveDir, bombDown }) {
    const player = this.game?.players[1];
    if (!player) return;
    // Direction only: the host decides how fast players move
    player._remoteMoveDir = {
      dx: Math.sign(Number(moveDir?.dx) || 0),
      dy: Math.sign(Number(moveDir?.dy) || 0),
    };
    player._remoteInputAge = 0;
    // Cleared by the host once handled, so a quick press between two frames is not lost
    if (bombDown) player._remoteBombDown = true;
  }

  serializeState() {
    const g = this.game;
    return {
      level: g.level,
      timeLeft: g.timeLeft,
      gameState: g.gameState,
      levelTimer: g._levelTimer,
      map: g.mapSystem.serialize(),
      players: g.players.map(p => ({
        x: p.x, y: p.y,
        gridX: p.gridX, gridY: p.gridY,
        moveDirX: p._moveDirX, moveDirY: p._moveDirY,
        alive: p.alive,
        eliminated: p.eliminated,
        invincible: p.invincible,
        lives: p.lives,
        score: p.score,
        fireRange: p.fireRange,
        bombCount: p.bombCount,
        bombsPlaced: p.bombsPlaced,
        speedBoostTimer: p.speedBoostTimer,
      })),
      bombs: g.bombs.map(b => ({
        gridX: b.gridX, gridY: b.gridY,
        timer: b.timer,
        ownerIndex: b.ownerIndex,
      })),
      explosions: g.explosions.map(e => ({
        id: e.id,
        fireCells: e.fireCells,
        timer: e.timer,
      })),
      enemies: g.enemies.map(e => ({
        x: e.x, y: e.y,
        gridX: e.gridX, gridY: e.gridY,
        alive: e.alive,
        type: e.type,
        dir: e.dir,
      })),
      powerups: g.powerups.map(p => ({
        gridX: p.gridX, gridY: p.gridY,
        type: p.type,
      })),
    };
  }

  // ========== Client ==========

  _receiveState(state) {
    this._pendingState = state;
    for (const name of state.sounds || []) {
      if (SoundFX.EFFECTS.includes(name)) soundFX[name]();
    }
  }

  /** Call once per frame: apply the newest snapshot, then glide players and enemies towards it. */
  updateClient(dt) {
    if (this._pendingState) {
      this.applyState(this._pendingState);
      this._pendingState = null;
      this._interpTimer = 0;
    }

    this._interpTimer += dt;
    const progress = Math.min(1, this._interpTimer / CONFIG.STATE_INTERVAL);
    for (const entity of [...this.game.players, ...this.game.enemies]) {
      if (!entity._netTo) continue;
      entity.x = entity._netFrom.x + (entity._netTo.x - entity._netFrom.x) * progress;
      entity.y = entity._netFrom.y + (entity._netTo.y - entity._netFrom.y) * progress;
    }
  }

  // Copy everything except the position, which is reached gradually by updateClient()
  _applyEntity(entity, { x, y, ...rest }) {
    Object.assign(entity, rest);
    const jump = Math.max(Math.abs(x - entity.x), Math.abs(y - entity.y));
    const isRespawn = jump > CONFIG.CELL_SIZE * 1.5;
    entity._netFrom = isRespawn ? { x, y } : { x: entity.x, y: entity.y };
    entity._netTo = { x, y };
  }

  applyState(state) {
    const g = this.game;
    g.level = state.level;
    g.timeLeft = state.timeLeft;
    g.gameState = state.gameState;
    g._levelTimer = state.levelTimer;
    g.mapSystem.deserialize(state.map);

    state.players.forEach(({ moveDirX, moveDirY, ...sp }, i) => {
      const player = g.players[i];
      this._applyEntity(player, sp);
      player._moveDirX = player._lastMoveDirX = moveDirX;
      player._moveDirY = player._lastMoveDirY = moveDirY;
    });

    // Later levels have more enemies than the client started with
    g.enemies.length = Math.min(g.enemies.length, state.enemies.length);
    state.enemies.forEach((se, i) => {
      g.enemies[i] ??= new Enemy(CONFIG, se.gridX, se.gridY, se.type);
      this._applyEntity(g.enemies[i], se);
    });

    // Reuse existing objects so their animations keep running
    const sameCell = a => b => a.gridX === b.gridX && a.gridY === b.gridY;
    g.bombs = state.bombs.map(sb => Object.assign(
      g.bombs.find(sameCell(sb)) || new Bomb(sb.gridX, sb.gridY, CONFIG), sb));
    g.powerups = state.powerups.map(sp => Object.assign(
      g.powerups.find(sameCell(sp)) || new PowerUp(sp.gridX, sp.gridY, sp.type), sp));

    g.explosions = state.explosions.map((se) => {
      const explosion = g.explosions.find(e => e.id === se.id) || new Explosion(se.fireCells, CONFIG);
      Object.assign(explosion, se);
      if (se.id > this._lastExplosionId) {
        this._lastExplosionId = se.id;
        for (const cell of se.fireCells) g.particles.burst(cell.x, cell.y, 'radial', 6);
      }
      return explosion;
    });
  }

  // ========== Cleanup ==========

  disconnect() {
    const { conn, peer } = this;
    this.conn = null;
    this.peer = null;
    this.isConnected = false;
    if (conn) conn.close();
    if (peer) peer.destroy();
  }
}
