// online-integration.js - Starts and ends online games
// Per-frame work is in Game.update(); messages and snapshots are in NetworkManager

function startOnlineGame(game, network, { mapSeed, playerCount, playerIndex, battle }) {
  network.game = game;
  network.onPlayerLeft = leaver => game.stateManager.removePlayer(leaver);
  network.onDisconnect = () => leaveOnlineGame(
    game, network.isHost ? 'Everyone else disconnected' : 'The host disconnected');
  game.network = network;
  game.isOnlineHost = network.isHost;
  game.isOnlineClient = !network.isHost;
  game.localPlayerIndex = playerIndex;
  game.onlinePlayerCount = playerCount;
  game.absentPlayers.clear();
  CONFIG.MULTIPLAYER_MODE = true;
  game.battle = battle;
  // The client doesn't run the game, so the host tells it which sounds to play
  soundFX.onEffect = network.isHost ? name => network.queueSound(name) : null;
  game.start(mapSeed);
}

// Return to the start screen, showing the reason in the online menu
function leaveOnlineGame(game, message) {
  game.absentPlayers.clear();
  game.network.onDisconnect = null;
  game.network.disconnect();
  game.network = null;
  game.isOnlineHost = false;
  game.isOnlineClient = false;
  game.localPlayerIndex = 0;
  CONFIG.MULTIPLAYER_MODE = false;
  game.battle = false;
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
  game.connectionUI.onConnected = (network, settings) => startOnlineGame(game, network, settings);
});

// Closing the page tells the others straight away, instead of after the disconnect timeout
window.addEventListener('pagehide', () => {
  if (game.network) leaveOnlineGame(game);
  else if (game.connectionUI?.isVisible) game.connectionUI.hide();
});
