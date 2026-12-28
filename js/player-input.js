// player-input.js - Per-player input handling
class PlayerInput {
  constructor(keyBindings) {
    this.keys = {};
    this.prevKeys = {};
    this.bindings = keyBindings; // { up, down, left, right, bomb }: a key code or a list of them
  }

  isDown(code) { return !!this.keys[code]; }
  isPressed(code) { return !!this.keys[code] && !this.prevKeys[code]; }
  setKey(code, value) { this.keys[code] = value; }
  update() { this.prevKeys = { ...this.keys }; }

  _codes(action) { return [].concat(this.bindings[action]); }
  _actionDown(action) { return this._codes(action).some(code => this.isDown(code)); }

  get moveDir() {
    let dx = 0, dy = 0;
    if (this._actionDown('left')) dx -= 1;
    if (this._actionDown('right')) dx += 1;
    if (this._actionDown('up')) dy -= 1;
    if (this._actionDown('down')) dy += 1;
    return { dx, dy };
  }

  get bombPressed() {
    return this._codes('bomb').some(code => this.isPressed(code));
  }

  get bombDown() {
    return this._actionDown('bomb');
  }
}