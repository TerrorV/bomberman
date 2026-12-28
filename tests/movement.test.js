const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGame, loadOnlineGame } = require('./helpers/load-game');

function distanceIn1s(hz, setup = () => {}) {
  const t = loadGame();
  t.game.start(1);
  t.clearArena();
  setup(t.game.players[0]);
  t.press('KeyD');
  t.run(1, 1 / hz);
  return t.game.players[0].x;
}

for (const hz of [30, 60, 75, 120, 144, 240]) {
  test(`player covers 180px per second at ${hz} Hz`, () => {
    assert.ok(Math.abs(distanceIn1s(hz) - 180) < 0.01, `x=${distanceIn1s(hz)}`);
  });
}

test('speed boost is 1.5x at any refresh rate', () => {
  for (const hz of [60, 144]) {
    const x = distanceIn1s(hz, player => { player.speedBoostTimer = 5; });
    assert.ok(Math.abs(x - 270) < 0.01, `${hz} Hz: x=${x}`);
  }
});

test('a long pause does not skip game time or move the player through walls', () => {
  const t = loadGame();
  t.game.start(1);
  t.clearArena();
  const [player] = t.game.players;
  t.place(player, 0, 1); // indestructible wall at (1,1)
  t.press('KeyD');
  t.game.update(400);
  assert.equal(t.game.gameState, 'playing');
  assert.ok(t.game.timeLeft > t.CONFIG.GAME_TIME - 1);
  assert.equal(player.gridX, 0);
});

for (const [hostHz, clientHz] of [[60, 60], [144, 60], [60, 144], [30, 60]]) {
  test(`online joiner moves at normal speed (host ${hostHz} Hz, joiner ${clientHz} Hz)`, () => {
    const { host, client, run } = loadOnlineGame();
    const player = host.game.players[1];
    const start = player.x;
    client.press('ArrowLeft');
    run(1, hostHz, clientHz);
    const distance = start - player.x;
    assert.ok(Math.abs(distance - 180) <= 8, `moved ${distance}px`);
  });
}

test('online joiner stops when they release the key or their input stops arriving', () => {
  for (const stop of [
    ({ client }) => client.release('ArrowLeft'),
    ({ client }) => { client.game.network.links[0].conn.send = () => {}; },
  ]) {
    const pair = loadOnlineGame();
    pair.client.press('ArrowLeft');
    pair.run(0.3);
    stop(pair);
    pair.run(0.4);
    const { x } = pair.host.game.players[1];
    pair.run(0.5);
    assert.equal(pair.host.game.players[1].x, x);
  }
});

test("the host's arrow keys do not move the online joiner", () => {
  const { host, client, run } = loadOnlineGame();
  client.game.network.links[0].conn.send = () => {};
  const { x } = host.game.players[1];
  host.press('ArrowLeft');
  run(0.5);
  assert.equal(host.game.players[1].x, x);
});
