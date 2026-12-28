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
    this.battle = false;  // host: the chosen game mode
    this.started = false; // host: the game has begun, so nobody else can join
    this.roomCode = '';
    this.ping = 0;

    // PeerJS
    this.peer = null;
    // Open connections as { conn, playerIndex, silentTime }
    // Host: one per joiner, in player order. Client: just the host.
    this.links = [];

    // Callbacks
    this.onLobbyChange = null; // host: someone joined or left before the start
    this.onPlayerLeft = null;  // host: (playerIndex) left during the game, others remain
    this.onDisconnect = null;  // nobody left to play with
    this.onMessage = null;     // receives each parsed message

    // Timers, in seconds
    this._pingTimer = 0;
    this._stateSendTimer = 0;

    // Host: sounds since the last snapshot
    this._pendingSounds = [];

    // Client: newest snapshot not yet applied, and movement towards the last applied one
    this._pendingState = null;
    this._interpTimer = 0;
    this._lastExplosionId = 0;
  }

  get isConnected() {
    return this.links.length > 0;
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
          if (this.peer === peer && this.roomCode && !peer.destroyed && !this.started) peer.reconnect();
        }, 1000);
      });

      peer.on('connection', conn => this._acceptConnection(conn));
    });
  }

  _acceptConnection(conn) {
    conn.on('open', () => {
      const isFull = this.links.length >= CONFIG.MAX_PLAYERS - 1;
      if (this.started || isFull) {
        conn.send(JSON.stringify({ type: this.started ? 'started' : 'full' }));
        setTimeout(() => conn.close(), 1000);
        return;
      }
      this._addLink(conn);
      this._updateLobby();
    });
  }

  // Number the joiners and tell everyone who is in
  _updateLobby() {
    this.links.forEach((link, i) => { link.playerIndex = i + 1; });
    const playerCount = this.links.length + 1;
    for (const link of this.links) {
      this._sendTo(link, {
        type: 'lobby', playerCount, playerIndex: link.playerIndex, battle: this.battle,
      });
    }
    if (this.onLobbyChange) this.onLobbyChange();
  }

  setBattle(battle) {
    this.battle = battle;
    this._updateLobby();
  }

  /** Close the room and start everyone's game. Returns the host's own game settings. */
  startGame() {
    this.started = true;
    const settings = {
      mapSeed: Math.floor(Math.random() * 2147483647),
      playerCount: this.links.length + 1,
      battle: this.battle,
    };
    for (const link of this.links) {
      this._sendTo(link, { type: 'start', ...settings, playerIndex: link.playerIndex });
    }
    return { ...settings, playerIndex: 0 };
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
        conn.on('open', () => {
          clearTimeout(timeout);
          this._addLink(conn);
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

  // conn must be open
  _addLink(conn) {
    const link = { conn, playerIndex: 0, silentTime: 0 };
    this.links.push(link);
    conn.on('data', data => this._handleRawData(data, link));
    conn.on('close', () => this._dropLink(link));
    conn.on('error', err => console.error('[Network] Connection error:', err));
  }

  _dropLink(link) {
    if (!this.links.includes(link)) return;
    this.links = this.links.filter(other => other !== link);
    link.conn.close();

    if (this.isHost && !this.started) {
      this._updateLobby();
    } else if (this.isConnected) {
      if (this.onPlayerLeft) this.onPlayerLeft(link.playerIndex);
    } else if (this.onDisconnect) {
      this.onDisconnect();
    }
  }

  // ========== Send / Receive ==========

  _sendTo(link, message) {
    link.conn.send(JSON.stringify(message));
  }

  /** Send to everyone connected: all joiners from the host, or the host from a client. */
  sendMessage(message) {
    // Two decimals are plenty for positions and timers, and keep snapshots small
    const text = JSON.stringify(message, (key, value) => (
      typeof value === 'number' ? Math.round(value * 100) / 100 : value));
    for (const link of this.links) link.conn.send(text);
  }

  sendInput(moveDir, bombDown) {
    this.sendMessage({ type: 'input', moveDir, bombDown });
  }

  _handleRawData(data, link) {
    if (!this.links.includes(link)) return;
    let msg;
    try {
      msg = JSON.parse(data);
    } catch (e) {
      return;
    }
    if (!msg) return;
    link.silentTime = 0;
    if (this.onMessage) this.onMessage(msg);

    if (msg.type === 'state' && !this.isHost) {
      this._receiveState(msg.data);
    } else if (msg.type === 'input' && this.isHost) {
      this._applyRemoteInput(msg, link.playerIndex);
    } else if (msg.type === 'ping') {
      this._sendTo(link, { type: 'pong', timestamp: msg.timestamp });
    } else if (msg.type === 'pong') {
      this.ping = Math.round(performance.now() - msg.timestamp);
    }
  }

  /** Call once per frame (dt in seconds). May end the game if everyone else is gone. */
  tick(dt) {
    for (const link of [...this.links]) {
      link.silentTime += dt;
      if (link.silentTime > CONFIG.DISCONNECT_TIMEOUT) this._dropLink(link);
    }
    if (!this.isConnected) return;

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

  _applyRemoteInput({ moveDir, bombDown }, playerIndex) {
    const player = this.game?.players[playerIndex];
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
      roundWinner: g.roundWinner,
      map: g.mapSystem.serialize(),
      players: g.players.map(p => ({
        x: p.x, y: p.y,
        gridX: p.gridX, gridY: p.gridY,
        moveDirX: p._moveDirX, moveDirY: p._moveDirY,
        alive: p.alive,
        eliminated: p.eliminated,
        invincible: p.invincible,
        lives: p.lives,
        wins: p.wins,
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
    g.roundWinner = state.roundWinner;
    g.mapSystem.deserialize(state.map);

    state.players.forEach(({ moveDirX, moveDirY, ...sp }, i) => {
      const player = g.players[i];
      if (g.battle && player.alive && !sp.alive) g.particles.burst(sp.gridX, sp.gridY, 'radial', 30);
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
    const { links, peer } = this;
    this.links = [];
    this.peer = null;
    links.forEach(link => link.conn.close());
    if (peer) peer.destroy();
  }
}
