// Loads the browser scripts listed in index.html into an isolated context with a stubbed DOM,
// so tests run the real game code without a browser or any dependencies.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..', '..');
const FRAME = 1 / 60;
const noop = () => {};

function loadGame() {
  const listeners = {};
  const stored = {};
  const drawn = [];
  const canvas = { width: 720, height: 624, style: {}, addEventListener: noop };
  const drawing = { canvas, fillText: text => drawn.push(String(text)) };
  const ctx = new Proxy(drawing, { get: (target, key) => (key in target ? target[key] : noop) });
  canvas.getContext = () => ctx;

  const sandbox = {
    console: { log: noop, warn: noop, error: noop },
    performance,
    setTimeout: noop,
    clearTimeout: noop,
    requestAnimationFrame: noop,
    localStorage: { getItem: key => stored[key] ?? null, setItem: (key, value) => { stored[key] = value; } },
    navigator: { maxTouchPoints: 0 },
    document: {
      body: { style: {}, classList: { add: noop, contains: () => false } },
      querySelectorAll: () => [],
      getElementById: () => null,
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
    killAllEnemies: () => game.enemies.forEach(enemy => { enemy.alive = false; }),
  };
}

// Host and joiner connected by an in-memory link instead of WebRTC
function loadOnlinePair() {
  const host = loadGame();
  const client = loadGame();
  for (const [side, index] of [[host, 0], [client, 1]]) {
    const network = new (side.get('NetworkManager'))(side.game);
    Object.assign(network, { isHost: index === 0, localPlayerIndex: index, isConnected: true });
    side.CONFIG.MULTIPLAYER_MODE = true;
    side.game.network = network;
    side.game.localPlayerIndex = index;
  }
  host.game.isOnlineHost = true;
  client.game.isOnlineClient = true;
  host.game.network.conn = { send: data => client.game.network._handleRawData(data) };
  client.game.network.conn = { send: data => host.game.network._handleRawData(data) };
  host.game.start(7);
  client.game.start(7);
  host.game.network.startStateSync();
  host.clearArena();

  // Advance both sides through the same time at their own frame rates
  const run = (seconds, hostHz = 60, clientHz = 60) => {
    let h = 0;
    let c = 0;
    while (h < seconds * hostHz || c < seconds * clientHz) {
      if (c / clientHz <= h / hostHz) { client.game.update(1 / clientHz); c++; }
      else { host.game.update(1 / hostHz); h++; }
    }
  };
  return { host, client, run };
}

module.exports = { loadGame, loadOnlinePair };
