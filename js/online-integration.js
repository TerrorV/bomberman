// online-integration.js - Starts and ends online games
// Per-frame work is in Game.update(); messages and snapshots are in NetworkManager

function startOnlineGame(game, network, mapSeed) {
  network.game = game;
  network.onDisconnect = () => leaveOnlineGame(game, 'The other player disconnected');
  game.network = network;
  game.isOnlineHost = network.isHost;
  game.isOnlineClient = !network.isHost;
  game.localPlayerIndex = network.isHost ? 0 : 1;
  CONFIG.MULTIPLAYER_MODE = true;
  // The client doesn't run the game, so the host tells it which sounds to play
  soundFX.onEffect = network.isHost ? name => network.queueSound(name) : null;
  game.start(mapSeed);
}

// Return to the start screen, showing the reason in the online menu
function leaveOnlineGame(game, message) {
  game.network.onDisconnect = null;
  game.network.disconnect();
  game.network = null;
  game.isOnlineHost = false;
  game.isOnlineClient = false;
  game.localPlayerIndex = 0;
  CONFIG.MULTIPLAYER_MODE = false;
  soundFX.onEffect = null;
  game.mapSystem = null;
  game.gameState = 'start';
  game._touchTap = false;
  game.setupTouch();
  game.connectionUI?.show(message);
}

// Registered after game.js, so the game instance exists by the time this runs
window.addEventListener('DOMContentLoaded', () => {
  game.connectionUI = new ConnectionUI();
  game.connectionUI.init();
  game.connectionUI.onConnected = (network, mapSeed) => startOnlineGame(game, network, mapSeed);
});
