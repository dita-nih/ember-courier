// Keyboard and mouse input for Ember Courier. Keys are tracked as a set,
// the mouse steers by its offset from screen centre, the wheel trims
// throttle and a click releases the parcel.

export function createInput(canvas) {
  const keys = new Set();
  const pressed = new Set();
  let mouseX = 0.5;
  let mouseY = 0.5;
  let mouseActive = false;
  let wheelDelta = 0;
  let clickDrop = false;

  window.addEventListener('keydown', (e) => {
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
    if (!keys.has(e.key)) pressed.add(e.key);
    keys.add(e.key);
  });
  window.addEventListener('keyup', (e) => keys.delete(e.key));
  canvas.addEventListener('mousemove', (e) => {
    const r = canvas.getBoundingClientRect();
    mouseX = (e.clientX - r.left) / r.width;
    mouseY = (e.clientY - r.top) / r.height;
    mouseActive = true;
  });
  canvas.addEventListener('mousedown', () => { clickDrop = true; });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    wheelDelta += e.deltaY < 0 ? 0.12 : -0.12;
  }, { passive: false });

  function has(...names) {
    return names.some((n) => keys.has(n));
  }

  return {
    wasPressed(key) { return pressed.has(key); },
    anyPressed(...names) { return names.some((n) => pressed.has(n)); },
    flightInput() {
      let pitch = 0;
      let bank = 0;
      if (has('ArrowUp', 'w', 'W')) pitch += 0.85;
      if (has('ArrowDown', 's', 'S')) pitch -= 0.85;
      if (has('ArrowLeft', 'a', 'A')) bank -= 0.85;
      if (has('ArrowRight', 'd', 'D')) bank += 0.85;
      if (mouseActive && pitch === 0 && bank === 0) {
        bank = (mouseX - 0.5) * 1.7;
        pitch = (0.5 - mouseY) * 1.5;
      }
      let throttleDelta = 0;
      if (has('Shift')) throttleDelta += 0.9;
      if (has('Control', 'c', 'C')) throttleDelta -= 0.9;
      const input = {
        pitch: Math.max(-1, Math.min(1, pitch)),
        bank: Math.max(-1, Math.min(1, bank)),
        throttleDelta,
        throttleSet: null,
        boost: has('f', 'F', 'b', 'B'),
        drop: pressed.has(' ') || clickDrop,
      };
      if (wheelDelta !== 0) {
        input.throttleDelta += Math.max(-1, Math.min(1, wheelDelta * 4));
        wheelDelta = 0;
      }
      clickDrop = false;
      return input;
    },
    endFrame() { pressed.clear(); },
  };
}
