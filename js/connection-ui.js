// connection-ui.js — Simple room-code UI for PeerJS multiplayer
// Host sees a room code, client enters the code to join

class ConnectionUI {
  constructor() {
    this.isVisible = false;
    this.onConnected = null; // (network, mapSeed) once both players are in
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

    this.hostBtn.addEventListener('click', () => this._startHost());
    this.joinBtn.addEventListener('click', () => this._showJoinInput());
    this.closeBtn.addEventListener('click', () => this.hide());
    this.joinRoomBtn.addEventListener('click', () => this._joinRoom());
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

  _finish(network, mapSeed) {
    this._network = null; // now belongs to the game
    this._close();
    this.onConnected(network, mapSeed);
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
        '<div style="font-size:12px;color:#888;margin-top:8px;">Share this code with your friend</div>';
      this._setStatus('Waiting for player to join...');

      await new Promise(resolve => { network.onConnect = resolve; });
      if (this._network !== network) return;

      const mapSeed = Math.floor(Math.random() * 2147483647);
      network.sendMessage({ type: 'seed', value: mapSeed });
      this._finish(network, mapSeed);
    } catch (err) {
      if (this._network !== network) return;
      this._cancelAttempt();
      this._resetState();
      this._setStatus('Error: ' + err.message);
    }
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
      const mapSeed = await this._waitForSeed(network);
      if (this._network !== network) return;
      this._finish(network, mapSeed);
    } catch (err) {
      if (this._network !== network) return;
      this._cancelAttempt();
      this.joinRoomBtn.disabled = false;
      this._setStatus('Error: ' + err.message);
    }
  }

  // The host sends the map seed to start the game, or says the room is full
  _waitForSeed(network) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('The host did not start the game')), 10000);
      const settle = (fn, value) => {
        clearTimeout(timeout);
        network.onMessage = null;
        network.onDisconnect = null;
        fn(value);
      };
      network.onMessage = (msg) => {
        if (msg.type === 'seed') settle(resolve, msg.value);
        if (msg.type === 'full') settle(reject, new Error('This room already has two players'));
      };
      network.onDisconnect = () => settle(reject, new Error('The host disconnected'));
    });
  }
}
