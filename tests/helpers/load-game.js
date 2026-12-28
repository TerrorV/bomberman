// Loads the browser scripts listed in index.html into an isolated context with a stubbed DOM,
// so tests run the real game code without a browser or any dependencies.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..', '..');
const FRAME = 1 / 60;
const noop = () => {};

function fakeElement() {
  const listeners = {};
  return {
    style: {}, value: '', textContent: '', innerHTML: '', disabled: false,
    focus: noop,
    addEventListener: (type, fn) => { listeners[type] = fn; },
    fire: (type, event = {}) => listeners[type](event),
  };
}

function loadGame({ Peer } = {}) {
  const listeners = {};
  const stored = {};
  const elements = {};
  const element = id => (elements[id] ??= fakeElement());
  const drawn = [];
  const canvas = { width: 720, height: 674, style: {}, addEventListener: noop };
  const drawing = { canvas, fillText: text => drawn.push(String(text)) };
  const ctx = new Proxy(drawing, { get: (target, key) => (key in target ? target[key] : noop) });
  canvas.getContext = () => ctx;

  const sandbox = {
    console: { log: noop, warn: noop, error: noop },
    performance,
    Peer,
    setTimeout: (fn, ms) => setTimeout(fn, ms).unref(),
    clearTimeout,
    requestAnimationFrame: noop,
    localStorage: { getItem: key => stored[key] ?? null, setItem: (key, value) => { stored[key] = value; } },
    navigator: { maxTouchPoints: 0 },
    document: {
      body: { style: {}, classList: { add: noop, contains: () => false } },
      querySelectorAll: () => [],
      getElementById: element,
      addEventListener: noop,
    },
    addEventListener: (type, fn) => (listeners[type] ??= []).push(fn),
  };
  sandbox.window = sandbox;
  const context = vm.createContext(sandbox);

  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  for (const [, file] of html.matchAll(/src="(js\/[^"]+)"/g)) {
    vm.runInContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), context, { filename: file });
  }

  const get = name => vm.runInContext(name, context);
  const CONFIG = get('CONFIG');
  const game = new (get('Game'))(canvas);

  return {
    game,
    CONFIG,
    get,
    drawn,
    stored,
    element,
    blur: () => listeners.blur.forEach(fn => fn()),
    press: code => listeners.keydown.forEach(fn => fn({ code, preventDefault: noop })),
    release: code => listeners.keyup.forEach(fn => fn({ code, preventDefault: noop })),
    run(seconds, dt = FRAME) {
      for (let i = 0; i < Math.round(seconds / dt); i++) game.update(dt);
    },
    // Remove destructible blocks and freeze enemies in the middle of the map
    clearArena() {
      for (const row of game.mapSystem.grid) {
        row.forEach((tile, x) => { if (tile === CONFIG.TILE.BLOCK) row[x] = CONFIG.TILE.EMPTY; });
      }
      for (const enemy of game.enemies) {
        Object.assign(enemy, { gridX: 8, gridY: 6, x: 8 * CONFIG.CELL_SIZE, y: 6 * CONFIG.CELL_SIZE });
        enemy.update = () => false;
      }
    },
    place(player, gridX, gridY) {
      Object.assign(player, {
        gridX, gridY, x: gridX * CONFIG.CELL_SIZE, y: gridY * CONFIG.CELL_SIZE,
      });
    },
    addBomb(gridX, gridY, ownerIndex = 0, timer = 99) {
      const bomb = new (get('Bomb'))(gridX, gridY, CONFIG);
      Object.assign(bomb, { ownerIndex, timer });
      game.bombs.push(bomb);
      return bomb;
    },
    // End the protection at the start of a level
    unprotect: () => game.players.forEach(player => { player.invincible = 0; }),
    killAllEnemies: () => game.enemies.forEach(enemy => { enemy.alive = false; }),
  };
}

// A host and its joiners, connected by in-memory links instead of WebRTC
function loadOnlineGame(joiners = 1, { battle = false } = {}) {
  const sides = Array.from({ length: joiners + 1 }, () => loadGame());
  const [host, ...clients] = sides;

  const connect = (from, to, playerIndex) => {
    const link = { playerIndex, silentTime: 0 };
    link.conn = {
      send(data) {
        const network = to.game.network;
        // The receiver's link for the connection this arrived on
        const reply = network?.links.find(l => l.peerSide === from);
        if (reply) network._handleRawData(data, reply);
      },
      close() {},
    };
    link.peerSide = to;
    return link;
  };

  sides.forEach((side, playerIndex) => {
    const isHost = side === host;
    const network = new (side.get('NetworkManager'))();
    const links = isHost ? clients.map((c, i) => connect(host, c, i + 1)) : [connect(side, host, 0)];
    Object.assign(network, { isHost, started: true, links });
    side.played = [];
    const soundFX = side.get('soundFX');
    for (const name of side.get('SoundFX').EFFECTS) {
      const original = soundFX[name];
      soundFX[name] = () => { side.played.push(name); original.call(soundFX); };
    }
    side.get('startOnlineGame')(side.game, network, { mapSeed: 7, playerCount: sides.length, playerIndex, battle });
  });
  host.clearArena();
  host.unprotect();

  // Advance every side through the same time at their own frame rates
  const run = (seconds, hostHz = 60, clientHz = 60) => {
    let h = 0;
    let c = 0;
    while (h < seconds * hostHz || c < seconds * clientHz) {
      if (c / clientHz <= h / hostHz) { clients.forEach(client => client.game.update(1 / clientHz)); c++; }
      else { host.game.update(1 / hostHz); h++; }
    }
  };
  return { host, clients, client: clients[0], run };
}

module.exports = { loadGame, loadOnlineGame };
