// ============================================================
// Gamepad support — additive-only input layer.
// Polls the Gamepad API once per frame and publishes pad state on
// this singleton. Nothing here touches keyboard/mouse state in
// main.js: every consumer ORs these flags onto its own inputs, so
// plugging in a controller can only add behavior, never steal it.
// Button indices follow the standard Xbox-style layout.
// ============================================================
const Gamepad = (() => {
  const DEADZONE = 0.18; // per-axis; below this the stick reads as neutral

  let prev = []; // previous frame's pressed bits, for edge detection
  const state = {
    active: false,
    moveX: 0, moveY: 0,     // left stick, deadzoned (x right+, y forward = negative)
    lookX: 0, lookY: 0,     // right stick, deadzoned
    fireHeld: false,        // RT held (auto/burst sustain)
    firePressed: false,     // RT edge this frame (semi/pump/throw + burst start)
    ads: false,             // LT held
    jump: false,            // A held
    reloadPressed: false,   // X edge this frame
  };

  function firstPad() {
    if (typeof navigator === 'undefined' || !navigator.getGamepads) return null;
    let pads;
    try { pads = navigator.getGamepads(); } catch { return null; }
    for (const gp of pads) if (gp && gp.connected !== false) return gp;
    return null;
  }

  function btn(gp, i) {
    const b = gp.buttons[i];
    if (!b) return { pressed: false, value: 0 };
    // Older Firefox exposes buttons as bare booleans or {pressed} only.
    const pressed = b.pressed === true || (typeof b === 'boolean' ? b : false);
    let value = typeof b.value === 'number' ? b.value : (pressed ? 1 : 0);
    return { pressed, value };
  }

  function axis(gp, i) {
    const v = gp.axes[i];
    if (typeof v !== 'number') return 0;
    return Math.abs(v) <= DEADZONE ? 0 : v;
  }

  function update() {
    // reset per-frame flags first; edges below are computed against prev.
    const bits = [];
    state.active = false;
    state.moveX = 0; state.moveY = 0;
    state.lookX = 0; state.lookY = 0;
    state.fireHeld = false; state.ads = false; state.jump = false;

    const gp = firstPad();
    if (gp) {
      state.active = true;
      state.moveX = axis(gp, 0);
      state.moveY = axis(gp, 1);
      state.lookX = axis(gp, 2);
      state.lookY = axis(gp, 3);

      const rt = btn(gp, 7), lt = btn(gp, 6), a = btn(gp, 0), x = btn(gp, 2);
      state.fireHeld = rt.pressed;
      state.ads = lt.pressed;
      state.jump = a.pressed;
      bits.push(rt.pressed, lt.pressed, a.pressed, x.pressed);
      state.firePressed = bits[0] && !prev[0];
      state.reloadPressed = bits[3] && !prev[3];
    }
    prev = bits;
  }

  // #19: short dual-rumble pulse on the active pad's vibration actuator.
  // Additive by design — no pad, no actuator, or reduced motion all make this
  // a silent no-op, and a throwing playEffect can never break gameplay.
  // Returns true only when a pulse actually went out (checks stub it to count).
  function rumble(opts = {}) {
    if (typeof UI !== 'undefined' && UI.settings && UI.settings.reducedMotion) return false;
    const gp = firstPad();
    const act = gp && gp.vibrationActuator;
    if (!act || typeof act.playEffect !== 'function') return false;
    try {
      act.playEffect('dual-rumble', {
        duration: opts.duration != null ? opts.duration : 120,
        strongMagnitude: opts.strong != null ? opts.strong : 0.6,
        weakMagnitude: opts.weak != null ? opts.weak : 0.4,
      });
      return true;
    } catch (e) { return false; }
  }

  // publish update on the same singleton consumers read flags from, so a
  // pad-agnostic call site is just `Gamepad.update()` in loop() and
  // `Gamepad.fireHeld` at consumption points.
  state.update = update;
  state.rumble = rumble;
  return state;
})();