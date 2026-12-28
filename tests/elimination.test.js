const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGame } = require('./helpers/load-game');

function twoPlayers() {
  const t = loadGame();
  t.CONFIG.MULTIPLAYER_MODE = true;
  t.game.start(1);
  t.clearArena();
  return t;
}
const kill = (t, player) => t.game.levelSystem._killPlayer(player);

for (const index of [0, 1]) {
  test(`play continues for the survivor when player ${index + 1} is eliminated`, () => {
    const t = twoPlayers();
    const player = t.game.players[index];
    player.lives = 1;
    kill(t, player);
    t.run(1);
    assert.equal(t.game.gameState, 'playing');
    assert.equal(player.eliminated, true);
    assert.equal(player.alive, false);
    assert.equal(t.game.players[1 - index].alive, true);
    const before = t.game.timeLeft;
    t.run(1);
    assert.ok(t.game.timeLeft < before, 'the clock keeps running');
  });
}

test('a player with lives left respawns', () => {
  const t = twoPlayers();
  const [p1] = t.game.players;
  kill(t, p1);
  t.run(1);
  assert.equal(t.game.gameState, 'playing');
  assert.equal(p1.alive, true);
  assert.equal(p1.lives, t.CONFIG.MAX_LIVES - 1);
});

test('the game ends once both players are eliminated', () => {
  const t = twoPlayers();
  for (const player of t.game.players) {
    player.lives = 1;
    kill(t, player);
    t.run(1);
  }
  assert.equal(t.game.gameState, 'gameover');
});

test('dying together: the player with lives left still respawns', () => {
  const t = twoPlayers();
  const [p1, p2] = t.game.players;
  p2.lives = 1;
  kill(t, p1);
  kill(t, p2);
  t.run(1);
  assert.equal(t.game.gameState, 'playing');
  assert.equal(p1.alive, true);
  assert.equal(p2.eliminated, true);
});
