// connection-ui.js — Simple room-code UI for PeerJS multiplayer
// Host sees a room code, client enters the code to join

class ConnectionUI {
  constructor() {
    this.isVisible = false;
    this.onConnected = null; // (network, settings) when the host starts the game
    this._network = null;    // the attempt in progress; anything else has been cancelled
  }

  init() {
    this.overlay = document.getElementById('connection-overlay');
    this.hostBtn = document.getElementById('btn-host');
    this.joinBtn = document.getElementById('btn-join');
    this.closeBtn = document.getElementById('btn-close-connection');
    this.statusEl = document.getElementById('connection-status');
    this.roomCodeDisplay = document.getElementById('room-code-display');
    this.roomCodeInputWrapper = document.getElementById('room-code-input-wrapper');
    this.roomCodeInput = document.getElementById('room-code-input');
    this.joinRoomBtn = document.getElementById('btn-join-room');
    this.playersEl = document.getElementById('lobby-players');
    this.startBtn = document.getElementById('btn-start-online');
    this.modeBtn = document.getElementById('btn-mode');

    this.hostBtn.addEventListener('click', () => this._startHost());
    this.joinBtn.addEventListener('click', () => this._showJoinInput());
    this.closeBtn.addEventListener('click', () => this.hide());
    this.joinRoomBtn.addEventListener('click', () => this._joinRoom());
    this.startBtn.addEventListener('click', () => this._startGame());
    this.modeBtn.addEventListener('click', () => this._network?.setBattle(!this._network.battle));
    this.roomCodeInput.addEventListener('keydown', e => {
      if (e.key === 'Enter' && !this.joinRoomBtn.disabled) this._joinRoom();
    });

    this._resetState();
  }

  show(message = '') {
    this.overlay.style.display = 'flex';
    this.isVisible = true;
    this._resetState();
    this._setStatus(message);
  }

  /** Close the menu, cancelling any attempt in progress. */
  hide() {
    this._cancelAttempt();
    this._close();
  }

  _close() {
    this.overlay.style.display = 'none';
    this.isVisible = false;
    this._resetState();
    document.activeElement?.blur(); // give the keyboard back to the game
  }

  _resetState() {
    this.hostBtn.style.display = '';
    this.joinBtn.style.display = '';
    this.roomCodeDisplay.style.display = 'none';
    this.roomCodeInputWrapper.style.display = 'none';
    this.roomCodeInput.value = '';
    this.playersEl.innerHTML = '';
    this.startBtn.style.display = 'none';
    this.modeBtn.style.display = 'none';
    this.joinRoomBtn.disabled = false;
    this._setStatus('');
  }

  _hideButtons() {
    this.hostBtn.style.display = 'none';
    this.joinBtn.style.display = 'none';
  }

  _setStatus(msg) {
    this.statusEl.textContent = msg;
  }

  // ===== Attempts =====

  _beginAttempt() {
    this._cancelAttempt();
    this._network = new NetworkManager();
    return this._network;
  }

  _cancelAttempt() {
    const network = this._network;
    this._network = null;
    if (network) network.disconnect();
  }

  _finish(network, settings) {
    this._network = null; // now belongs to the game
    this._close();
    this.onConnected(network, settings);
  }

  _renderPlayers(playerCount, playerIndex) {
    this.playersEl.innerHTML = CONFIG.PLAYER_COLORS.slice(0, playerCount).map((color, i) => (
      `<span style="display:inline-block;margin:4px;padding:6px 12px;border-radius:6px;font-weight:bold;` +
      `border:2px solid ${color};color:${color};">P${i + 1}${i === playerIndex ? ' (you)' : ''}</span>`
    )).join('');
  }

  // ===== Host Flow =====

  async _startHost() {
    this._hideButtons();
    this._setStatus('Creating room...');
    const network = this._beginAttempt();

    try {
      const roomCode = await network.startHosting();
      if (this._network !== network) return;

      this.roomCodeDisplay.style.display = 'block';
      this.roomCodeDisplay.innerHTML =
        '<div style="font-size:14px;color:#aaa;margin-bottom:8px;">Your Room Code</div>' +
        '<div style="font-size:48px;font-weight:bold;letter-spacing:8px;color:#2ecc71;font-family:monospace;">' + roomCode + '</div>' +
        '<div style="font-size:12px;color:#888;margin-top:8px;">Share this code with up to 3 friends</div>';
      network.onLobbyChange = () => this._renderHostLobby();
      this._renderHostLobby();
    } catch (err) {
      if (this._network !== network) return;
      this._cancelAttempt();
      this._resetState();
      this._setStatus('Error: ' + err.message);
    }
  }

  _renderHostLobby() {
    const playerCount = this._network.links.length + 1;
    this._renderPlayers(playerCount, 0);
    this.modeBtn.style.display = '';
    this.modeBtn.textContent = this._network.battle
      ? 'Mode: Battle, last one standing (tap to change)'
      : 'Mode: Co-op, clear the enemies (tap to change)';
    this.startBtn.style.display = playerCount > 1 ? '' : 'none';
    this.startBtn.textContent = `Start with ${playerCount} players`;
    this._setStatus(playerCount === 1 ? 'Waiting for players to join...'
      : playerCount < CONFIG.MAX_PLAYERS ? 'Start now, or wait for more players' : 'Everyone is in!');
  }

  _startGame() {
    const network = this._network;
    if (!network?.isConnected) return;
    this._finish(network, network.startGame());
  }

  // ===== Join Flow =====

  _showJoinInput() {
    this._hideButtons();
    this.roomCodeInputWrapper.style.display = 'block';
    this.roomCodeInput.focus();
    this._setStatus('Enter the room code from the host');
  }

  async _joinRoom() {
    const code = this.roomCodeInput.value.trim().toUpperCase();
    if (code.length !== 6) {
      this._setStatus('Please enter the 6-character room code');
      return;
    }

    this._setStatus('Connecting to room ' + code + '...');
    this.joinRoomBtn.disabled = true;
    const network = this._beginAttempt();

    try {
      await network.joinRoom(code);
      if (this._network !== network) return;
      const settings = await this._waitForStart(network);
      if (this._network !== network) return;
      this._finish(network, settings);
    } catch (err) {
      if (this._network !== network) return;
      this._cancelAttempt();
      this._resetState();
      this._showJoinInput();
      this.roomCodeInput.value = code;
      this._setStatus('Error: ' + err.message);
    }
  }

  // The host's lobby updates arrive until it starts the game, or it turns us away
  _waitForStart(network) {
    return new Promise((resolve, reject) => {
      const settle = (fn, value) => {
        network.onMessage = null;
        network.onDisconnect = null;
        fn(value);
      };
      network.onMessage = (msg) => {
        if (msg.type === 'lobby') {
          this.roomCodeInputWrapper.style.display = 'none';
          this._renderPlayers(msg.playerCount, msg.playerIndex);
          this._setStatus(`You're in! Mode: ${msg.battle ? 'Battle' : 'Co-op'}. Waiting for the host to start...`);
        }
        if (msg.type === 'start') settle(resolve, msg);
        if (msg.type === 'full') settle(reject, new Error('This room is full'));
        if (msg.type === 'started') settle(reject, new Error('This game has already started'));
      };
      network.onDisconnect = () => settle(reject, new Error('The host disconnected'));
    });
  }
}
