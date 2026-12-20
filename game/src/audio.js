// Procedural WebAudio for Ember Courier: engine growl, wind rush, beacon
// chimes, drop whistle and landing thuds. No audio files, no network.

export function createAudio() {
  let ctx = null;
  let engineOsc = null;
  let engineGain = null;
  let windGain = null;
  let muted = false;

  function ensure() {
    if (ctx) return true;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return false;
      ctx = new AC();
      engineOsc = ctx.createOscillator();
      engineOsc.type = 'sawtooth';
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 420;
      engineGain = ctx.createGain();
      engineGain.gain.value = 0;
      engineOsc.connect(filter);
      filter.connect(engineGain);
      engineGain.connect(ctx.destination);
      engineOsc.start();

      const len = ctx.sampleRate * 2;
      const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
      const data = buffer.getChannelData(0);
      let seed = 1234567;
      for (let i = 0; i < len; i++) {
        seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
        data[i] = (seed / 4294967296) * 2 - 1;
      }
      const noise = ctx.createBufferSource();
      noise.buffer = buffer;
      noise.loop = true;
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass';
      windFilter.frequency.value = 700;
      windGain = ctx.createGain();
      windGain.gain.value = 0;
      noise.connect(windFilter);
      windFilter.connect(windGain);
      windGain.connect(ctx.destination);
      noise.start();
      return true;
    } catch (err) {
      return false;
    }
  }

  function beep(freq, dur, type, vol, delay) {
    if (!ensure() || muted) return;
    try {
      const t = ctx.currentTime + (delay || 0);
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type || 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(vol || 0.12, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    } catch (err) { /* audio is decoration */ }
  }

  return {
    unlock() { ensure(); if (ctx && ctx.state === 'suspended') ctx.resume(); },
    toggleMute() { muted = !muted; return muted; },
    isMuted() { return muted; },
    update(flight) {
      if (!ctx || muted) return;
      try {
        const t = ctx.currentTime;
        engineOsc.frequency.setTargetAtTime(42 + flight.throttle * 66 + flight.speed * 0.35, t, 0.08);
        engineGain.gain.setTargetAtTime(flight.onGround && flight.throttle < 0.05 ? 0.015 : 0.05 + flight.throttle * 0.06, t, 0.1);
        windGain.gain.setTargetAtTime(Math.min(0.16, flight.speed * 0.0022), t, 0.12);
      } catch (err) { /* ignore */ }
    },
    pickup() { beep(660, 0.12, 'sine', 0.14); beep(990, 0.18, 'sine', 0.12, 0.09); },
    drop() { beep(880, 0.3, 'sine', 0.1); },
    perfect() { beep(784, 0.12, 'triangle', 0.16); beep(1047, 0.12, 'triangle', 0.16, 0.1); beep(1319, 0.24, 'triangle', 0.16, 0.2); },
    thud() { beep(72, 0.25, 'sine', 0.22); },
    alarm() { beep(1180, 0.1, 'square', 0.06); },
    fanfare() { beep(523, 0.14, 'triangle', 0.16); beep(659, 0.14, 'triangle', 0.16, 0.12); beep(784, 0.14, 'triangle', 0.16, 0.24); beep(1047, 0.34, 'triangle', 0.18, 0.36); },
  };
}
