// particles.js — small pure particle system (death bursts + hit sparks).
// No DOM at import time; render(ctx, camX, camY) is only called from the
// browser. Deterministic (no Math.random) so tests can assert on counts.

const MAX_PARTICLES = 160; // hard cap; oldest are discarded

export function createParticles() {
  const parts = [];

  function add(p) {
    if (parts.length >= MAX_PARTICLES) parts.shift();
    parts.push(p);
  }

  return {
    parts,

    // Death burst: a ring of pixels with radial velocity + gravity.
    burst(x, y, color, n = 12, speed = 3) {
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + (i % 2 ? 0.35 : 0);
        const s = speed * (0.6 + ((i * 37) % 10) / 15);
        add({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 26, color, size: 2 });
      }
    },

    // Hit sparks: few, fast-decaying.
    spark(x, y, color, n = 5, speed = 2) {
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + 0.8;
        add({ x, y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed - 0.5, life: 12, color, size: 1 });
      }
    },

    // Step 10: richer death burst — cyan core ring + white sparks +
    // red/steel debris (color variety within the sprite palette).
    deathBurst(x, y) {
      this.burst(x, y, '#00d0e8', 12, 3); // core
      this.spark(x, y, '#f0f0f8', 6, 2); // sparks
      for (let i = 0; i < 5; i++) { // small debris, longer-lived
        const a = (i / 5) * Math.PI * 2 + 0.4;
        add({
          x, y,
          vx: Math.cos(a) * 1.6,
          vy: Math.sin(a) * 1.6 - 0.8,
          life: 34,
          color: i % 2 ? '#e03030' : '#8090a0',
          size: 2,
        });
      }
    },

    // Step 10: checkpoint sparkle — rising ring of white/cyan pixels.
    sparkle(x, y) {
      for (let i = 0; i < 16; i++) {
        const a = (i / 16) * Math.PI * 2;
        add({
          x, y,
          vx: Math.cos(a) * 2.2,
          vy: Math.sin(a) * 1.6 - 0.4,
          life: 22,
          color: i % 3 === 0 ? '#00d0e8' : '#f0f0f8',
          size: 2,
          g: 0.3,
        });
      }
    },

    // Step 10: dash trail — brief zero-gravity pixel at the trailing edge.
    trail(x, y, color = '#00d0e8') {
      add({ x, y, vx: 0, vy: 0, life: 12, color, size: 2, g: 0 });
    },

    update() {
      for (const p of parts) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.15 * (p.g !== undefined ? p.g : 1); // gravity (g=0: trail)
        p.vx *= 0.96; // drag
        p.life--;
      }
      let i = parts.length - 1;
      while (i >= 0) {
        if (parts[i].life <= 0) parts.splice(i, 1);
        i--;
      }
    },

    render(ctx, camX, camY) {
      for (const p of parts) {
        ctx.fillStyle = p.color;
        ctx.fillRect(Math.round(p.x - camX), Math.round(p.y - camY), p.size, p.size);
      }
    },

    clear() {
      parts.length = 0;
    },
  };
}
