// ui.js — HUD rendering, start screen, game over/win overlays, high score

class UI {
  constructor(ctx, canvas) {
    this.ctx = ctx;
    this.canvas = canvas;
  }

  // --- HUD ---
  renderHUD(state) {
    if (!state.mapSystem) return;

    if (CONFIG.MULTIPLAYER_MODE) {
      this._renderMultiplayerHUD(state);
    } else {
      this._renderSinglePlayerHUD(state);
    }
  }

  _renderSinglePlayerHUD(state) {
    const ctx = this.ctx;
    const fontSize = 18;
    ctx.font = `bold ${fontSize}px Segoe UI, Arial`;
    ctx.textBaseline = 'middle';
    const y = CONFIG.HUD_HEIGHT / 2;

    // Score (top-left)
    ctx.fillStyle = '#fff';
    ctx.textAlign = 'left';
    ctx.fillText(`Score: ${state.score}`, 16, y);

    // Right-side stats
    ctx.textAlign = 'right';
    let statsArr = [
      `🔥 ${state.player.fireRange}/${CONFIG.FIRE_RANGE_MAX}`,
      `💣 ${state.player.bombsPlaced}/${state.player.bombCount}`,
    ];
    if (state.player.speedBoostTimer > 0) {
      statsArr.push(`⚡ ${Math.ceil(state.player.speedBoostTimer)}s`);
    } else {
      statsArr.push(`👾 ${state.enemies.filter(e => e.alive).length}`);
    }
    statsArr.push(state.lives > 0 ? '❤️'.repeat(state.lives) : '');
    ctx.fillText(statsArr.filter(Boolean).join(' '), this.canvas.width - 16, y);

    this._renderTimer(state, this.canvas.width / 2 - 60);
  }

  // Timer with urgency coloring
  _renderTimer(state, x) {
    const ctx = this.ctx;
    const mins = Math.floor(state.timeLeft / 60);
    const secs = Math.floor(state.timeLeft) % 60;
    const urgent = state.timeLeft <= 30;
    ctx.fillStyle = urgent ? '#e74c3c' : '#fff';
    ctx.font = `bold ${urgent ? 22 : 18}px Segoe UI, Arial`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${mins}:${secs.toString().padStart(2, '0')}`, x, CONFIG.HUD_HEIGHT / 2);
  }

  _renderMultiplayerHUD(state) {
    const ctx = this.ctx;
    const canvas = this.canvas;
    const numPlayers = state.players.length;
    const timerWidth = 80;
    const sectionWidth = (canvas.width - timerWidth) / numPlayers;
    ctx.textBaseline = 'middle';

    // Top bar background
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fillRect(0, 0, canvas.width, 50);

    for (let i = 0; i < numPlayers; i++) {
      const player = state.players[i];
      const x = sectionWidth * i;

      // Background strip in player color
      ctx.fillStyle = CONFIG.PLAYER_COLORS[i] + '40'; // 40 = ~25% opacity hex
      ctx.fillRect(x, 0, sectionWidth, 50);

      // Border between players
      if (i > 0) {
        ctx.strokeStyle = '#fff';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, 50);
        ctx.stroke();
      }

      // Player label + eliminated status
      ctx.fillStyle = CONFIG.PLAYER_COLORS[i];
      ctx.font = 'bold 14px monospace';
      ctx.textAlign = 'left';
      const you = state.network && i === state.localPlayerIndex ? ' (you)' : '';
      const label = `P${i + 1}${you}${player.eliminated ? ' ✗' : ''}`;
      ctx.fillText(label, x + 4, 12);

      ctx.fillStyle = '#fff';
      ctx.font = '13px monospace';
      if (state.battle) {
        ctx.fillText(`Wins: ${player.wins} of ${CONFIG.BATTLE_WINS}`, x + 4, 32);
        continue;
      }

      // Score
      ctx.fillText(`Score: ${player.score || 0}`, x + 4, 28);

      // Lives
      ctx.fillText(`Lives: ${player.lives || 0}`, x + 4, 42);
    }

    this._renderTimer(state, canvas.width - timerWidth / 2);
  }

  // --- Start screen ---
  renderStartScreen(state) {
    const ctx = this.ctx;
    const canvas = this.canvas;

    ctx.fillStyle = 'rgba(0,0,0,0.7)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = '#fff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    ctx.font = 'bold 64px Segoe UI, Arial';
    ctx.fillText('BOMBERMAN', canvas.width / 2, canvas.height / 2 - 100);

    // Mode indicator
    ctx.font = 'bold 20px Segoe UI, Arial';
    ctx.fillStyle = !CONFIG.MULTIPLAYER_MODE ? '#2ecc71' : state.battle ? '#e74c3c' : '#3498db';
    ctx.fillText(
      !CONFIG.MULTIPLAYER_MODE ? '1-Player' : state.battle ? '2-Player Battle' : '2-Player Co-op',
      canvas.width / 2, canvas.height / 2 - 50
    );

    if (Math.floor(Date.now() / 500) % 2) {
      ctx.font = 'bold 22px Segoe UI, Arial';
      ctx.fillStyle = '#f1c40f';
      ctx.fillText('Press ENTER to play!', canvas.width / 2, canvas.height / 2);
    }

    ctx.font = '16px Segoe UI, Arial';
    ctx.fillStyle = '#bbb';
    ctx.fillText('TAB or tap mode above — Change mode', canvas.width / 2, canvas.height / 2 + 50);

    if (CONFIG.MULTIPLAYER_MODE) {
      ctx.fillStyle = '#2ecc71';
      ctx.fillText('P1: WASD + Space', canvas.width / 2, canvas.height / 2 + 80);
      ctx.fillStyle = '#3498db';
      ctx.fillText('P2: Arrows + Enter', canvas.width / 2, canvas.height / 2 + 100);
    } else {
      ctx.fillStyle = '#bbb';
      ctx.fillText('WASD / Arrows — Move  |  Space — Bomb  |  R — Restart', canvas.width / 2, canvas.height / 2 + 80);
    }

    // Online multiplayer button - visible touch zone at bottom
    const btnY = canvas.height / 2 + 140;
    const btnW = 280;
    const btnH = 44;

    // Button background
    ctx.fillStyle = 'rgba(231, 76, 60, 0.2)';
    ctx.strokeStyle = '#e74c3c';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(canvas.width / 2 - btnW / 2, btnY - btnH / 2, btnW, btnH, 8);
    ctx.fill();
    ctx.stroke();

    // Button text
    ctx.fillStyle = '#e74c3c';
    ctx.font = 'bold 18px Segoe UI, Arial';
    ctx.fillText('🌐  Online Multiplayer', canvas.width / 2, btnY);

    // Keyboard hint
    ctx.fillStyle = '#666';
    ctx.font = '13px Segoe UI, Arial';
    ctx.fillText('(Press O key)', canvas.width / 2, btnY + btnH / 2 + 10);
  }

  // --- Game over / win text ---
  renderStateText(state) {
    if (state.gameState === 'finalWin') {
      this.renderGameComplete(state);
      return;
    }
    if (state.gameState !== 'gameover') return;
    const gameOverText = state.timeLeft <= 0 ? "TIME'S UP!" : 'GAME OVER';
    const ctx = this.ctx;
    const canvas = this.canvas;
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 36px Segoe UI, Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (CONFIG.MULTIPLAYER_MODE) {
      const title = state.battle ? `PLAYER ${state.roundWinner + 1} WINS THE MATCH!` : gameOverText;
      ctx.fillText(title, canvas.width / 2, canvas.height / 2 - 40);
      this._renderResults(state);
    } else {
      ctx.fillText(gameOverText, canvas.width / 2, canvas.height / 2);
    }
    ctx.fillStyle = '#f1c40f';
    ctx.font = '20px Segoe UI, Arial';
    ctx.fillText(
      state.isOnlineClient ? 'Waiting for the host to restart...' : 'Press R or tap to play again',
      canvas.width / 2, canvas.height / 2 + Math.max(80, state.players.length * 30 + 20)
    );
    if (!state.battle) this.renderHighScore(state);
  }

  // Everyone's score, or round wins in a battle
  _renderResults(state) {
    const { ctx, canvas } = this;
    ctx.font = '24px Segoe UI, Arial';
    state.players.forEach((player, i) => {
      const result = state.battle ? `${player.wins} ${player.wins === 1 ? 'win' : 'wins'}` : `${player.score} pts`;
      ctx.fillStyle = CONFIG.PLAYER_COLORS[i];
      ctx.fillText(`P${i + 1}: ${result}`, canvas.width / 2, canvas.height / 2 + i * 30);
    });
  }

  // --- Battle: round result ---
  renderRoundOver(state) {
    if (state.gameState !== 'roundover') return;
    const { ctx, canvas } = this;
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const isDraw = state.roundWinner < 0;
    ctx.fillStyle = isDraw ? '#fff' : CONFIG.PLAYER_COLORS[state.roundWinner];
    ctx.font = 'bold 36px Segoe UI, Arial';
    const title = !isDraw ? `PLAYER ${state.roundWinner + 1} WINS THE ROUND!`
      : state.timeLeft <= 0 ? "TIME'S UP! IT'S A DRAW" : "IT'S A DRAW!";
    ctx.fillText(title, canvas.width / 2, canvas.height / 2 - 50);
    this._renderResults(state);

    ctx.fillStyle = '#bbb';
    ctx.font = '18px Segoe UI, Arial';
    ctx.fillText(
      `First to ${CONFIG.BATTLE_WINS} wins. Next round in ${Math.max(1, Math.ceil(state._levelTimer))}s...`,
      canvas.width / 2, canvas.height / 2 + state.players.length * 30 + 20
    );
  }

  // --- Game complete (all levels cleared) ---
  renderGameComplete(state) {
    const ctx = this.ctx;
    const canvas = this.canvas;
    const w = canvas.width / 2;
    const h = canvas.height / 2;

    // Dark overlay
    ctx.fillStyle = 'rgba(0,0,0,0.75)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Title
    ctx.fillStyle = '#f1c40f';
    ctx.font = 'bold 52px Segoe UI, Arial';
    ctx.fillText('🏆 GAME COMPLETE! 🏆', w, h - 100);

    // Final score
    ctx.fillStyle = '#fff';
    ctx.font = 'bold 36px Segoe UI, Arial';
    ctx.fillText(`Final Score: ${state.score}`, w, h - 30);

    // High score
    ctx.fillStyle = '#2ecc71';
    ctx.font = '24px Segoe UI, Arial';
    const isNew = state.score >= state.highScore;
    if (isNew) {
      ctx.fillText('⭐ NEW HIGH SCORE! ⭐', w, h + 20);
    } else {
      ctx.fillText(`High Score: ${state.highScore}`, w, h + 20);
    }

    // Restart prompt
    ctx.fillStyle = '#f1c40f';
    ctx.font = '20px Segoe UI, Arial';
    if (Math.floor(Date.now() / 600) % 2) {
      ctx.fillText('Press ENTER to play again', w, h + 75);
    }
  }

  // --- Level transition ---
  renderLevelTransition(state) {
    if (state.gameState !== 'levelwin') return;
    const ctx = this.ctx;
    const canvas = this.canvas;

    // Semi-transparent overlay
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    // Level cleared
    ctx.fillStyle = '#2ecc71';
    ctx.font = 'bold 48px Segoe UI, Arial';
    ctx.fillText(`LEVEL ${state.level} CLEARED!`, canvas.width / 2, canvas.height / 2 - 60);

    if (CONFIG.MULTIPLAYER_MODE) {
      // Each player's score
      ctx.font = 'bold 24px Segoe UI, Arial';
      state.players.forEach((player, i) => {
        ctx.fillStyle = CONFIG.PLAYER_COLORS[i];
        ctx.fillText(`P${i + 1}: ${player.score} pts`, canvas.width / 2, canvas.height / 2 - 10 + i * 34);
      });
    } else {
      // Score gained
      ctx.fillStyle = '#f1c40f';
      ctx.font = 'bold 28px Segoe UI, Arial';
      ctx.fillText(`+${state._levelTransitionScore} pts`, canvas.width / 2, canvas.height / 2 - 10);

      // Total score
      ctx.fillStyle = '#fff';
      ctx.font = '22px Segoe UI, Arial';
      ctx.fillText(`Total: ${state.score}`, canvas.width / 2, canvas.height / 2 + 30);
    }

    // Countdown
    const secs = Math.ceil(state._levelTimer);
    ctx.fillStyle = '#bbb';
    ctx.font = '18px Segoe UI, Arial';
    ctx.fillText(`Next level in ${secs}s...`, canvas.width / 2, canvas.height / 2 + Math.max(70, state.players.length * 34 + 10));
  }

  // --- High score ---
  renderHighScore(state) {
    const ctx = this.ctx;
    const canvas = this.canvas;
    ctx.fillStyle = '#f1c40f';
    ctx.font = 'bold 16px Segoe UI, Arial';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText(`High Score: ${state.highScore}`, canvas.width / 2, canvas.height - 12);
  }
}
