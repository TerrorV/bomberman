const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGame, loadOnlineGame } = require('./helpers/load-game');

test('four players start in different corners that are always clear', () => {
  const { host } = loadOnlineGame(3);
  const cells = host.game.players.map(p => `${p.gridX},${p.gridY}`);
  assert.deepEqual([...cells].sort(), ['0,0', '0,12', '14,0', '14,12']);
  const MapSystem = host.get('MapSystem');
  for (let seed = 0; seed < 200; seed++) {
    const map = MapSystem.create(host.CONFIG, 1 + (seed % 10), seed);
    for (const { x, y } of host.CONFIG.PLAYER_START_POSITIONS) {
      const dx = x ? -1 : 1;
      const dy = y ? -1 : 1;
      assert.ok(map.isWalkable(x, y) && map.isWalkable(x + dx, y) && map.isWalkable(x, y + dy));
    }
  }
});

test('each joiner controls only their own player', () => {
  const { host, clients, run } = loadOnlineGame(3);
  const keys = ['KeyW', 'KeyS', 'KeyW']; // vertically away from their corners
  clients.forEach((client, i) => {
    const before = host.game.players.map(p => p.y);
    client.press(keys[i]);
    run(0.4);
    client.release(keys[i]);
    run(0.2);
    host.game.players.forEach((p, n) => {
      assert.equal(p.y !== before[n], n === i + 1, `joiner ${i + 1}, player ${n + 1}`);
    });
  });
});

test('every joiner sees every player and bomb owner', () => {
  const { host, clients, run } = loadOnlineGame(3);
  clients.forEach(client => client.press('Space'));
  run(0.3);
  assert.deepEqual([...host.game.bombs].map(b => b.ownerIndex).sort(), [1, 2, 3]);
  for (const client of clients) {
    assert.deepEqual([...client.game.bombs].map(b => b.ownerIndex).sort(), [1, 2, 3]);
  }
});

test('the others keep playing when one joiner leaves, on every later level', () => {
  const { host, clients, run } = loadOnlineGame(3);
  run(0.2);
  host.game.network._dropLink(host.game.network.links[1]); // player 3
  run(0.3);
  const out = side => [...side.game.players].map(p => p.eliminated);
  assert.equal(host.game.gameState, 'playing');
  assert.deepEqual(out(host), [false, false, true, false]);
  assert.deepEqual(out(clients[2]), [false, false, true, false]);

  const { y } = host.game.players[3];
  clients[2].press('KeyW');
  run(0.3);
  assert.ok(host.game.players[3].y < y, 'player 4 still controls player 4');

  host.killAllEnemies();
  run(3);
  assert.equal(host.game.level, 2);
  assert.deepEqual(out(host), [false, false, true, false]);

  host.game.gameOver();
  host.press('KeyR');
  run(0.3);
  assert.equal(host.game.gameState, 'playing');
  assert.deepEqual(out(host), [false, false, true, false], 'still absent after a restart');
});

test('a joiner who goes silent is dropped without stopping the others', () => {
  const { host, clients, run } = loadOnlineGame(2);
  run(0.2);
  clients[0].game.update = () => {};
  clients[0].game.network._handleRawData = () => {};
  run(11);
  assert.equal(host.game.network.links.length, 1);
  assert.equal(host.game.players[1].eliminated, true);
  assert.equal(clients[1].game.gameState, 'playing');
});

test('the game ends if the last surviving player leaves', () => {
  const { host, clients, run } = loadOnlineGame(2);
  for (const i of [0, 1]) {
    host.game.players[i].lives = 1;
    host.game.levelSystem._killPlayer(host.game.players[i]);
    run(1);
  }
  assert.equal(host.game.gameState, 'playing');
  host.game.network._dropLink(host.game.network.links[1]);
  run(0.3);
  assert.equal(host.game.gameState, 'gameover');
  assert.equal(clients[0].game.gameState, 'gameover');
});

test('players are protected at the start of a level, then vulnerable', () => {
  const t = loadGame();
  t.game.start(1);
  t.clearArena();
  t.addBomb(0, 0, 0, 0.01);
  t.run(2);
  assert.equal(t.game.lives, t.CONFIG.MAX_LIVES);
  t.run(1.5);
  t.addBomb(0, 0, 0, 0.01);
  t.run(0.2);
  assert.equal(t.game.lives, t.CONFIG.MAX_LIVES - 1);
});

test('two players on one device still means two', () => {
  const t = loadGame();
  t.CONFIG.MULTIPLAYER_MODE = true;
  t.game.start(1);
  assert.equal(t.game.players.length, 2);
});

test('the score bar shows all four players and marks yours', () => {
  const { clients, run } = loadOnlineGame(3);
  run(0.2);
  clients[1].drawn.length = 0;
  clients[1].game.render();
  for (const label of ['P1', 'P2', 'P3 (you)', 'P4']) assert.ok(clients[1].drawn.includes(label), label);
});
