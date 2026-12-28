const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGame, loadOnlineGame } = require('./helpers/load-game');

function localBattle() {
  const t = loadGame();
  t.CONFIG.MULTIPLAYER_MODE = true;
  t.game.battle = true;
  t.game.start(1);
  t.clearArena();
  t.unprotect();
  return t;
}
const kill = (t, index) => t.game.levelSystem._killPlayer(t.game.players[index]);
const wins = t => [...t.game.players].map(p => p.wins);

test('Tab goes through one player, co-op and battle', () => {
  const t = loadGame();
  const mode = () => [t.CONFIG.MULTIPLAYER_MODE, t.game.battle];
  const seen = [mode()];
  for (let i = 0; i < 3; i++) {
    t.press('Tab');
    t.run(0.05);
    t.release('Tab');
    t.run(0.05);
    seen.push(mode());
  }
  assert.deepEqual(seen, [[false, false], [true, false], [true, true], [false, false]]);
});

test('a battle has no enemies and does not end by itself', () => {
  const t = localBattle();
  assert.equal(t.game.enemies.length, 0);
  t.run(5);
  assert.equal(t.game.gameState, 'playing');
});

test("a player caught by another's bomb is out, and the survivor wins the round", () => {
  const t = localBattle();
  t.addBomb(13, 12, 0, 0.05); // next to player 2
  t.run(0.2);
  assert.equal(t.game.players[1].alive, false);
  assert.equal(t.game.gameState, 'playing', 'no pause when someone dies');
  t.run(1.2);
  assert.equal(t.game.gameState, 'roundover');
  assert.equal(t.game.roundWinner, 0);
  assert.deepEqual(wins(t), [1, 0]);
  t.drawn.length = 0;
  t.game.render();
  assert.ok(t.drawn.includes('PLAYER 1 WINS THE ROUND!'));
});

test('the next round brings everyone back on a new map with power-ups reset', () => {
  const t = localBattle();
  t.game.players[0].fireRange = 6;
  kill(t, 1);
  t.run(1.2);
  t.run(3.1);
  assert.equal(t.game.gameState, 'playing');
  assert.deepEqual(wins(t), [1, 0]);
  assert.ok(t.game.players.every(p => p.alive && !p.eliminated && p.invincible > 0));
  assert.equal(t.game.players[0].fireRange, t.CONFIG.FIRE_RANGE);
  assert.ok(t.game.timeLeft > t.CONFIG.BATTLE_TIME - 1);
});

test('the last survivor dying before the round ends makes it a draw', () => {
  const t = localBattle();
  kill(t, 1);
  t.run(0.5);
  kill(t, 0);
  t.run(0.1);
  assert.equal(t.game.gameState, 'roundover');
  assert.equal(t.game.roundWinner, -1);
  assert.deepEqual(wins(t), [0, 0]);
});

test("a death does not hurt players standing next to it", () => {
  const t = localBattle();
  t.place(t.game.players[0], 4, 0);
  t.place(t.game.players[1], 5, 0);
  kill(t, 1);
  t.run(0.5);
  assert.equal(t.game.players[0].alive, true);
});

test('running out of time is a draw', () => {
  const t = localBattle();
  t.game.timeLeft = 0.05;
  t.run(0.2);
  assert.equal(t.game.gameState, 'roundover');
  assert.deepEqual(wins(t), [0, 0]);
  t.drawn.length = 0;
  t.game.render();
  assert.ok(t.drawn.includes("TIME'S UP! IT'S A DRAW"));
});

test('three round wins take the match, and a restart begins a new one', () => {
  const t = localBattle();
  for (let round = 1; round <= 3; round++) {
    kill(t, 0);
    t.run(1.2);
    assert.deepEqual(wins(t), [0, round]);
    if (round < 3) t.run(3.1);
  }
  assert.equal(t.game.gameState, 'gameover');
  t.drawn.length = 0;
  t.game.render();
  assert.ok(t.drawn.includes('PLAYER 2 WINS THE MATCH!'));
  t.press('KeyR');
  t.run(0.05);
  assert.equal(t.game.gameState, 'playing');
  assert.equal(t.game.battle, true);
  assert.deepEqual(wins(t), [0, 0]);
});

test("co-op says time's up instead of declaring winners", () => {
  for (const multiplayer of [false, true]) {
    const t = loadGame();
    t.CONFIG.MULTIPLAYER_MODE = multiplayer;
    t.game.start(1);
    t.clearArena();
    t.game.timeLeft = 0.05;
    t.run(0.2);
    t.drawn.length = 0;
    t.game.render();
    assert.ok(t.drawn.includes("TIME'S UP!"));
    assert.ok(!t.drawn.some(text => text.includes('WIN')));
  }
});

test('online: four players battle and every screen shows the same result', () => {
  const { host, clients, run } = loadOnlineGame(3, { battle: true });
  run(0.2);
  kill(host, 0);
  run(0.3);
  assert.equal(host.game.gameState, 'playing', 'three left, so the round goes on');
  assert.equal(clients[0].game.players[0].alive, false);
  kill(host, 1);
  kill(host, 3);
  run(1.3);
  for (const side of [host, ...clients]) {
    assert.equal(side.game.gameState, 'roundover');
    assert.equal(side.game.roundWinner, 2);
    assert.deepEqual(wins(side), [0, 0, 1, 0]);
    assert.ok(side.played.includes('win'));
    side.game.render();
    assert.ok(side.drawn.includes('PLAYER 3 WINS THE ROUND!'));
  }
  run(3.2);
  for (const side of [host, ...clients]) {
    assert.equal(side.game.gameState, 'playing');
    assert.ok([...side.game.players].every(p => p.alive));
  }
});

test('online: a player leaving counts as out, and stays out in later rounds', () => {
  const { host, clients, run } = loadOnlineGame(2, { battle: true });
  run(0.2);
  host.game.network._dropLink(host.game.network.links[0]); // player 2
  run(0.3);
  assert.equal(host.game.gameState, 'playing');
  kill(host, 0);
  run(1.3);
  assert.equal(clients[1].game.roundWinner, 2);
  run(3.2);
  assert.deepEqual([...clients[1].game.players].map(p => p.alive), [true, false, true]);
  assert.equal(host.game.gameState, 'playing');
});
