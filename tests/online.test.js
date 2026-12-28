const test = require('node:test');
const assert = require('node:assert/strict');
const { loadOnlineGame } = require('./helpers/load-game');

test('joiner sees and hears an explosion once', () => {
  const { host, client, run } = loadOnlineGame();
  host.place(host.game.players[0], 0, 6);
  host.addBomb(6, 0, 0, 0.1);
  run(0.3);
  assert.equal(client.game.explosions.length, 1);
  assert.equal(
    JSON.stringify(client.game.explosions[0].fireCells),
    JSON.stringify(host.game.explosions[0].fireCells),
  );
  assert.ok(client.game.particles.list.length > 0);
  run(2);
  assert.equal(client.game.explosions.length, 0);
  for (const side of [host, client]) {
    assert.equal(side.played.filter(name => name === 'explosion').length, 1);
  }
});

test('joiner sees a death, the respawn and the level change', () => {
  const { host, client, run } = loadOnlineGame();
  run(0.2);
  host.game.levelSystem._killPlayer(host.game.players[1]);
  run(0.2);
  assert.equal(client.game.gameState, 'dying');
  assert.equal(client.game.players[1].alive, false);
  run(1);
  assert.equal(client.game.gameState, 'playing');
  assert.equal(client.game.players[1].lives, 2);
  host.killAllEnemies();
  run(0.3);
  assert.equal(client.game.gameState, 'levelwin');
});

test('joiner sees game over, and the new game when the host restarts', () => {
  const { host, client, run } = loadOnlineGame();
  run(0.2);
  host.game.timeLeft = 0.05;
  run(0.3);
  assert.equal(client.game.gameState, 'gameover');
  client.press('KeyR');
  run(0.3);
  assert.equal(client.game.gameState, 'gameover', 'only the host restarts');
  host.press('KeyR');
  run(0.3);
  assert.equal(host.game.gameState, 'playing');
  assert.equal(client.game.gameState, 'playing');
  assert.equal(
    JSON.stringify(client.game.mapSystem.grid), JSON.stringify(host.game.mapSystem.grid));
});

for (const key of ['KeyA', 'ArrowLeft']) {
  test(`joiner can move with ${key}`, () => {
    const { host, client, run } = loadOnlineGame();
    const { x } = host.game.players[1];
    client.press(key);
    run(0.5);
    assert.ok(host.game.players[1].x < x);
    assert.equal(host.game.players[0].x, 0);
  });
}

test("joiner's touch buttons control the joiner", () => {
  const { host, client, run } = loadOnlineGame();
  const { prototype } = client.get('TouchControls');
  prototype.show = prototype.hide = () => {};
  client.game.isTouchDevice = true;
  client.game.setupTouch();
  assert.equal(client.game.touchControls.length, 1);
  const [controls] = client.game.touchControls;
  const { x } = host.game.players[1];
  // What a touch on the left button does
  const code = client.CONFIG.PLAYER_KEYBINDINGS[controls.slot].left;
  client.game.inputManager.playerInputs[controls.playerIndex].keys[code] = true;
  run(0.5);
  assert.ok(host.game.players[1].x < x);
});

test('a bomb press shorter than a host frame still places a bomb', () => {
  const { host, client } = loadOnlineGame();
  client.game.network.sendInput({ dx: 0, dy: 0 }, true);
  client.game.network.sendInput({ dx: 0, dy: 0 }, false);
  host.game.update(1 / 60);
  assert.equal(host.game.bombs.length, 1);
  assert.equal(host.game.bombs[0].ownerIndex, 1);
});

test('joiner cannot send a faster speed', () => {
  const { host, client } = loadOnlineGame();
  const [, p2] = host.game.players;
  const { x } = p2;
  for (const dx of [-50, '-9', null, {}, 'junk']) {
    client.game.network.sendInput({ dx, dy: 0 }, false);
    const before = p2.x;
    host.game.update(1 / 60);
    assert.ok(before - p2.x <= 3.01, `dx=${dx}`);
  }
  assert.ok(Number.isFinite(p2.x) && p2.x < x);
});

test('movement is smooth between snapshots', () => {
  const { client, run } = loadOnlineGame();
  client.press('KeyA');
  run(0.3);
  const steps = [];
  for (let i = 0; i < 30; i++) {
    const before = client.game.players[1].x;
    run(1 / 60);
    steps.push(before - client.game.players[1].x);
  }
  assert.ok(Math.max(...steps) < 6, `largest step ${Math.max(...steps)}px`);
});

for (const [name, drop] of [
  ['closes the connection', (left, stayed) => stayed.game.network._dropLink(stayed.game.network.links[0])],
  ['goes silent', (left) => { left.game.update = () => {}; left.game.network._handleRawData = () => {}; }],
]) {
  for (const leaver of ['host', 'client']) {
    test(`the other player returns to the menu when the ${leaver} ${name}`, () => {
      const pair = loadOnlineGame();
      const stayed = leaver === 'host' ? pair.client : pair.host;
      let message;
      stayed.game.connectionUI = { show: text => { message = text; } };
      pair.run(0.3);
      drop(pair[leaver], stayed);
      pair.run(11);
      const { game, CONFIG } = stayed;
      assert.equal(game.gameState, 'start');
      assert.equal(message, leaver === 'host' ? 'The host disconnected' : 'Everyone else disconnected');
      assert.deepEqual(
        [game.network, game.isOnlineHost, game.isOnlineClient, game.localPlayerIndex, CONFIG.MULTIPLAYER_MODE],
        [null, false, false, 0, false]);
      game.render();
      game.start(1);
      stayed.run(0.1);
      assert.equal(game.gameState, 'playing');
      assert.equal(game.players.length, 1);
    });
  }
}
