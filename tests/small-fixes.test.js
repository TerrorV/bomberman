const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGame } = require('./helpers/load-game');

function start({ twoPlayer = false } = {}) {
  const t = loadGame();
  t.CONFIG.MULTIPLAYER_MODE = twoPlayer;
  t.game.start(1);
  t.clearArena();
  return t;
}

for (const key of ['KeyD', 'ArrowRight']) {
  test(`${key} moves the player in single-player`, () => {
    const t = start();
    t.press(key);
    t.run(0.5);
    assert.ok(t.game.players[0].x > 0);
  });
}

test('in two-player mode each key set moves only its own player', () => {
  const t = start({ twoPlayer: true });
  const [p1, p2] = t.game.players;
  const startX = p2.x;
  t.press('ArrowLeft');
  t.run(0.5);
  assert.equal(p1.x, 0);
  assert.ok(p2.x < startX);
});

test('power-ups carry over to the next level but the speed boost does not', () => {
  const t = start();
  Object.assign(t.game.players[0], { fireRange: 5, bombCount: 4, speedBoostTimer: 5 });
  t.killAllEnemies();
  t.run(3);
  const [player] = t.game.players;
  assert.equal(t.game.level, 2);
  assert.deepEqual([player.fireRange, player.bombCount, player.bombsPlaced], [5, 4, 0]);
  assert.equal(player.speedBoostTimer, 0);
});

test('power-ups do not carry over to a new game', () => {
  const t = start();
  t.game.players[0].fireRange = 5;
  t.game.gameOver();
  t.press('KeyR');
  t.run(0.05);
  assert.equal(t.game.players[0].fireRange, t.CONFIG.FIRE_RANGE);
});

test('dying with a bomb still ticking elsewhere does not grant extra bombs', () => {
  const t = start();
  const [player] = t.game.players;
  t.place(player, 14, 12);
  t.addBomb(0, 12, 0, 1.5);
  player.bombsPlaced = 1;
  t.game.levelSystem._killPlayer(player);
  t.run(0.7);
  assert.equal(player.bombsPlaced, 1);
  t.run(1.5);
  assert.equal(t.game.bombs.length, 0);
  assert.equal(player.bombsPlaced, 0);
});

test("a bomb cleared by one player's respawn is returned to its owner", () => {
  const t = start({ twoPlayer: true });
  const [p1, p2] = t.game.players;
  t.place(p1, 4, 0);
  t.addBomb(5, 0, 1);
  p2.bombsPlaced = 1;
  t.game.levelSystem._killPlayer(p1);
  t.run(1);
  assert.equal(t.game.bombs.length, 0);
  assert.equal(p2.bombsPlaced, 0);
});

test('the high score is saved at game over, without restarting', () => {
  const t = start();
  t.game.score = 500;
  t.game.lives = 1;
  t.game.levelSystem._killPlayer(t.game.players[0]);
  t.run(0.1);
  assert.equal(t.stored.bomberman_highscore, '500');
});

test('losing window focus releases held keys', () => {
  const t = start();
  t.press('KeyD');
  t.run(0.2);
  t.blur();
  const { x } = t.game.players[0];
  t.run(0.5);
  assert.equal(t.game.players[0].x, x);
});

test('effects appear at the pickup and stay near the explosion', () => {
  const t = start();
  t.game.powerups.push(new (t.get('PowerUp'))(0, 0, t.CONFIG.POWERUP_FIRE));
  t.game._updatePlaying(1 / 60);
  assert.equal(t.game.particles.list.length, 12);
  for (const p of t.game.particles.list) assert.deepEqual([p.x, p.y], [0.5, 0.5]);

  t.game.particles.list = [];
  t.game.particles.burst(7, 6, 'radial', 50);
  const particles = [...t.game.particles.list];
  for (let i = 0; i < 30; i++) particles.forEach(p => p.alive() && p.update(1 / 60));
  for (const p of particles) assert.ok(Math.hypot(p.x - 7.5, p.y - 6.5) < 4, `${p.x},${p.y}`);
});

test('touch controls follow the players on this device', () => {
  const t = loadGame();
  const { prototype } = t.get('TouchControls');
  prototype.show = prototype.hide = () => {};
  const controlled = () => t.game.touchControls.map(c => c.playerIndex).join();
  t.game.isTouchDevice = true;
  t.game.setupTouch();
  assert.equal(controlled(), '0');
  t.game._onCanvasTap(360, 100); // mode switch on the start screen
  assert.equal(controlled(), '0,1');
  t.game._onCanvasTap(360, 100); // battle
  assert.equal(controlled(), '0,1');
  t.game._onCanvasTap(360, 100); // back to one player
  assert.equal(controlled(), '0');
});
