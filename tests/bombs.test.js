const test = require('node:test');
const assert = require('node:assert/strict');
const { loadGame } = require('./helpers/load-game');

function arena(twoPlayer = false) {
  const t = loadGame();
  t.CONFIG.MULTIPLAYER_MODE = twoPlayer;
  t.game.start(1);
  t.clearArena();
  return t;
}

for (const [key, bomb, start] of [
  ['KeyD', [6, 4], [4, 4]], ['KeyA', [2, 4], [4, 4]],
  ['KeyS', [4, 6], [4, 4]], ['KeyW', [4, 2], [4, 4]],
]) {
  test(`a bomb blocks a player walking into it with ${key}`, () => {
    const t = arena();
    const [player] = t.game.players;
    t.place(player, ...start);
    t.addBomb(...bomb);
    t.press(key);
    t.run(2);
    assert.notDeepEqual([player.gridX, player.gridY], bomb);
    const distance = Math.abs(player.gridX - bomb[0]) + Math.abs(player.gridY - bomb[1]);
    assert.equal(distance, 1, 'stops in the cell next to the bomb');
  });
}

test('a player can walk off a bomb they just placed, but not back onto it', () => {
  const t = arena();
  const [player] = t.game.players;
  t.press('Space');
  t.run(0.05);
  t.release('Space');
  assert.equal(t.game.bombs.length, 1);
  t.game.bombs[0].timer = 99;
  t.press('KeyD');
  t.run(0.5);
  t.release('KeyD');
  assert.ok(player.gridX >= 1, 'left the bomb cell');
  t.press('KeyA');
  t.run(2);
  assert.equal(player.gridX, 1);
});

test('a player straddling two cells can leave the bomb in either direction', () => {
  for (const [key, moved] of [['KeyD', x => x > 230], ['KeyA', x => x < 130]]) {
    const t = arena();
    const [player] = t.game.players;
    t.place(player, 4, 0);
    player.x -= 20; // body overlaps cells 3 and 4, centre still in cell 4
    t.addBomb(4, 0);
    t.press(key);
    t.run(1);
    assert.ok(moved(player.x), `${key}: x=${player.x}`);
  }
});

test("one player standing on a bomb does not let the other walk onto it", () => {
  const t = arena(true);
  const [p1, p2] = t.game.players;
  t.place(p1, 4, 0);
  t.place(p2, 6, 0);
  t.addBomb(4, 0);
  t.press('ArrowLeft');
  t.run(2);
  assert.equal(p2.gridX, 5);
});
