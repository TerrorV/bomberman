const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGame, loadOnlineGame } = require('./helpers/load-game');

test('clearing all enemies shows the transition, then starts the next level', () => {
  const t = loadGame();
  t.game.start(1);
  t.killAllEnemies();
  t.run(0.1);
  assert.equal(t.game.gameState, 'levelwin');
  t.run(3);
  assert.equal(t.game.gameState, 'playing');
  assert.equal(t.game.level, 2);
  assert.equal(t.game.enemies.filter(e => e.alive).length, 5);
});

test('score and lives carry over to the next level', () => {
  const t = loadGame();
  t.game.start(1);
  t.game.score = 400;
  t.game.lives = 1;
  t.killAllEnemies();
  t.run(3);
  assert.equal(t.game.level, 2);
  assert.equal(t.game.score, 400);
  assert.equal(t.game.lives, 1);
});

test('the transition shows points gained this level separately from the total', () => {
  const t = loadGame();
  t.game.start(1);
  t.game.score = 400;
  t.killAllEnemies();
  t.run(3);
  t.game.score += 500;
  t.killAllEnemies();
  t.run(0.1);
  t.drawn.length = 0;
  t.game.render();
  assert.ok(t.drawn.includes('+500 pts'), t.drawn.join(' | '));
  assert.ok(t.drawn.includes('Total: 900'), t.drawn.join(' | '));
});

test('two-player score, lives and elimination carry over', () => {
  const t = loadGame();
  t.CONFIG.MULTIPLAYER_MODE = true;
  t.game.start(1);
  const [p1, p2] = t.game.players;
  Object.assign(p1, { score: 200, lives: 0, alive: false, eliminated: true });
  Object.assign(p2, { score: 300, lives: 2 });
  t.killAllEnemies();
  t.run(3);
  const [n1, n2] = t.game.players;
  assert.equal(t.game.level, 2);
  assert.deepEqual([n1.score, n1.lives, n1.alive, n1.eliminated], [200, 0, false, true]);
  assert.deepEqual([n2.score, n2.lives, n2.alive, n2.eliminated], [300, 2, true, false]);
});

test('restarting after game over begins a new game at level 1', () => {
  const t = loadGame();
  t.game.start(1);
  t.killAllEnemies();
  t.run(3);
  t.game.score = 900;
  t.game.gameOver();
  t.press('KeyR');
  t.run(0.05);
  assert.equal(t.game.gameState, 'playing');
  assert.equal(t.game.level, 1);
  assert.equal(t.game.score, 0);
  assert.equal(t.game.lives, t.CONFIG.MAX_LIVES);
});

test('losing the last life on the same frame as the last enemy is still game over', () => {
  const t = loadGame();
  t.game.start(1);
  t.clearArena();
  t.game.lives = 1;
  t.killAllEnemies();
  t.unprotect();
  t.addBomb(0, 0, 0, 0.001);
  t.run(3);
  assert.equal(t.game.gameState, 'gameover');
});

test('clearing the final level shows the completion screen', () => {
  const t = loadGame();
  t.game.start(1);
  t.game.level = t.CONFIG.MAX_LEVEL;
  t.killAllEnemies();
  t.run(0.1);
  assert.equal(t.game.gameState, 'finalWin');
});

test('online joiner sees the extra enemies on the next level', () => {
  const { host, client, run } = loadOnlineGame();
  run(0.3);
  host.killAllEnemies();
  run(3);
  assert.equal(host.game.level, 2);
  assert.equal(client.game.level, 2);
  assert.equal(client.game.enemies.length, host.game.enemies.length);
  assert.equal(
    client.game.enemies.map(e => e.type).join(),
    host.game.enemies.map(e => e.type).join(),
  );
});
