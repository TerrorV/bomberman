// timer.js — Level timer countdown, win/timeout check

class Timer {
  constructor(game) {
    this.game = game;
  }

  // Update timer and check win/timeout
  update(dt) {
    // A death earlier in this frame has already decided the next state
    if (this.game.gameState !== 'playing') return this.game.gameState;

    if (this.game.battle) {
      this.game.stateManager.updateBattle(dt);
      return this.game.gameState;
    }

    this.game.timeLeft -= dt;
    if (this.game.timeLeft <= 0) {
      this.game.timeLeft = 0;
      this.game.gameOver();
      return 'timeout';
    }

    // Check win condition
    if (this.game.enemies.every(e => !e.alive)) {
      this.game.win();
      return 'win';
    }

    return 'playing';
  }
}
