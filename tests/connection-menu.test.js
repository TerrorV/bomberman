const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const { loadGame } = require('./helpers/load-game');

// In-memory PeerJS: same events and calls as the parts of the real library the game uses
function fakePeerJS() {
  const rooms = new Map();
  class Conn extends EventEmitter {
    send(data) { setImmediate(() => this.other.emit('data', data)); }
    close() {
      if (this.closed) return;
      this.closed = this.other.closed = true;
      setImmediate(() => { this.emit('close'); this.other.emit('close'); });
    }
  }
  return class Peer extends EventEmitter {
    constructor(id = `peer-${Math.random()}`) {
      super();
      this.conns = [];
      rooms.set(id, this);
      this.id = id;
      setImmediate(() => { if (!this.destroyed) this.emit('open', id); });
    }
    connect(id) {
      const near = new Conn();
      const far = new Conn();
      near.other = far;
      far.other = near;
      this.conns.push(near);
      setImmediate(() => {
        const host = rooms.get(id);
        if (!host) {
          this.emit('error', Object.assign(new Error('unavailable'), { type: 'peer-unavailable' }));
          return;
        }
        host.conns.push(far);
        host.emit('connection', far);
        setImmediate(() => { far.emit('open'); near.emit('open'); });
      });
      return near;
    }
    destroy() {
      this.destroyed = true;
      rooms.delete(this.id);
      this.conns.forEach(conn => conn.close());
    }
  };
}

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(setImmediate); };

function menu(Peer) {
  const t = loadGame({ Peer });
  const ui = new (t.get('ConnectionUI'))();
  ui.init();
  ui.onConnected = (network, seed) => t.get('startOnlineGame')(t.game, network, seed);
  t.game.connectionUI = ui;
  ui.show();
  return Object.assign(t, {
    ui,
    status: () => t.element('connection-status').textContent,
    async host() {
      t.element('btn-host').fire('click');
      await settle();
      return ui._network.roomCode;
    },
    async startOnline() {
      t.element('btn-start-online').fire('click');
      await settle();
    },
    async join(code) {
      t.element('btn-join').fire('click');
      t.element('room-code-input').value = code;
      t.element('room-code-input').fire('keydown', { key: 'Enter' });
      await settle();
    },
  });
}

const shown = (t, id) => t.element(id).style.display !== 'none';

test('host and join with a room code, using Enter', async () => {
  const Peer = fakePeerJS();
  const [host, client] = [menu(Peer), menu(Peer)];
  const code = await host.host();
  assert.equal(shown(host, 'btn-start-online'), false, 'cannot start alone');
  await client.join(code.toLowerCase());
  assert.equal(client.status(), "You're in! Mode: Co-op. Waiting for the host to start...");
  assert.equal(client.game.gameState, 'start');
  await host.startOnline();
  assert.equal(host.game.gameState, 'playing');
  assert.equal(client.game.gameState, 'playing');
  assert.equal(host.game.isOnlineHost, true);
  assert.equal(client.game.isOnlineClient, true);
  assert.equal(client.ui.isVisible, false);
});

test('four players can join; a fifth is told the room is full', async () => {
  const Peer = fakePeerJS();
  const host = menu(Peer);
  const clients = [menu(Peer), menu(Peer), menu(Peer)];
  const code = await host.host();
  for (const client of clients) await client.join(code);
  assert.equal(host.element('btn-start-online').textContent, 'Start with 4 players');
  const fifth = menu(Peer);
  await fifth.join(code);
  assert.equal(fifth.status(), 'Error: This room is full');
  await host.startOnline();
  const grid = JSON.stringify(host.game.mapSystem.grid);
  [host, ...clients].forEach((side, i) => {
    assert.equal(side.game.players.length, 4);
    assert.equal(side.game.localPlayerIndex, i);
    assert.equal(JSON.stringify(side.game.mapSystem.grid), grid);
  });
});

test('the host picks the mode and joiners see it', async () => {
  const Peer = fakePeerJS();
  const [host, client] = [menu(Peer), menu(Peer)];
  const code = await host.host();
  assert.match(host.element('btn-mode').textContent, /Co-op/);
  await client.join(code);
  host.element('btn-mode').fire('click');
  await settle();
  assert.match(host.element('btn-mode').textContent, /Battle/);
  assert.match(client.status(), /Mode: Battle/);
  await host.startOnline();
  for (const { game } of [host, client]) {
    assert.equal(game.battle, true);
    assert.equal(game.enemies.length, 0);
  }
  host.game.network.disconnect();
  await settle();
  assert.equal(client.game.battle, false, 'back to normal after leaving');
});

test('leaving the lobby frees the place and renumbers the others', async () => {
  const Peer = fakePeerJS();
  const [host, a, b] = [menu(Peer), menu(Peer), menu(Peer)];
  const code = await host.host();
  await a.join(code);
  await b.join(code);
  assert.match(b.element('lobby-players').innerHTML, /P3 \(you\)/);
  a.element('btn-close-connection').fire('click');
  await settle();
  assert.match(b.element('lobby-players').innerHTML, /P2 \(you\)/);
  assert.equal(host.element('btn-start-online').textContent, 'Start with 2 players');
  await host.startOnline();
  assert.equal(b.game.localPlayerIndex, 1);
  assert.equal(b.game.gameState, 'playing');
});

test('nobody can join once the game has started', async () => {
  const Peer = fakePeerJS();
  const [host, client, late] = [menu(Peer), menu(Peer), menu(Peer)];
  const code = await host.host();
  await client.join(code);
  await host.startOnline();
  await late.join(code);
  assert.equal(late.status(), 'Error: This game has already started');
  assert.equal(late.game.gameState, 'start');
  assert.equal(host.game.gameState, 'playing');
  assert.equal(host.game.network.links.length, 1);
});

test('the host cancelling the lobby tells the joiners', async () => {
  const Peer = fakePeerJS();
  const [host, client] = [menu(Peer), menu(Peer)];
  await client.join(await host.host());
  host.element('btn-close-connection').fire('click');
  await settle();
  assert.equal(client.status(), 'Error: The host disconnected');
});

test('a wrong code shows an error and can be retried', async () => {
  const Peer = fakePeerJS();
  const [host, client] = [menu(Peer), menu(Peer)];
  const code = await host.host();
  await client.join('AAAAAA');
  assert.equal(client.status(), 'Error: Room not found - check the code');
  await client.join(code);
  await host.startOnline();
  assert.equal(client.game.gameState, 'playing');
});

test('cancelling while waiting closes the room', async () => {
  const Peer = fakePeerJS();
  const [host, client] = [menu(Peer), menu(Peer)];
  const code = await host.host();
  assert.notEqual(host.element('btn-close-connection').style.display, 'none');
  host.element('btn-close-connection').fire('click');
  assert.equal(host.ui.isVisible, false);
  await client.join(code);
  assert.equal(client.status(), 'Error: Room not found - check the code');
  assert.equal(host.game.gameState, 'start');
});

test('leaving the page ends the game for the other player', async () => {
  const Peer = fakePeerJS();
  const [host, client] = [menu(Peer), menu(Peer)];
  await client.join(await host.host());
  await host.startOnline();
  host.game.network.disconnect();
  await settle();
  assert.equal(client.game.gameState, 'start');
  assert.equal(client.ui.isVisible, true);
  assert.equal(client.status(), 'The host disconnected');
});

test('keys do not start a local game while the menu is open', () => {
  const t = menu(fakePeerJS());
  for (const key of ['Enter', 'Space', 'Tab']) {
    t.press(key);
    t.run(0.05);
    t.release(key);
  }
  assert.equal(t.game.gameState, 'start');
  assert.equal(t.CONFIG.MULTIPLAYER_MODE, false);
  t.element('btn-close-connection').fire('click');
  t.press('Enter');
  t.run(0.05);
  assert.equal(t.game.gameState, 'playing');
});
