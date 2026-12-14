// Visualizador de Audio Reactivo Integrado al Fondo Original (Glassmorphism & 5 Modos)
// Modos: barras, olas, anillo, particulas, pulso, apagado
(function () {
  const FRAG_BARS = `
    precision highp float;
    uniform vec2 u_res;
    uniform float u_time;
    uniform vec4 u_energy;
    uniform vec3 u_color;
    uniform float u_n;
    uniform float u_open;
    uniform float u_bars[64];

    void main() {
      vec2 uv = gl_FragCoord.xy / u_res;
      float idx = floor(uv.x * u_n);
      float h = 0.0;
      for (int i = 0; i < 64; i++) {
        if (float(i) == idx) h = u_bars[i];
      }

      // Bordes laterales con anti-aliasing (smoothstep en lugar de step)
      float gap = 0.20;
      float fx = fract(uv.x * u_n);
      float inBar = smoothstep(gap * 0.5, gap * 0.5 + 0.04, fx) * 
                    smoothstep(1.0 - gap * 0.5, 1.0 - gap * 0.5 - 0.04, fx);

      // Amplitud de altura multiplicada por 1.8
      float top = 0.05 + h * 1.8; 
      float body = 1.0 - smoothstep(top - 0.025, top + 0.025, uv.y);

      // Resplandor (glow) exponencial en las puntas pulsando con los graves (u_energy.y)
      float pulse = 1.0 + u_energy.y * 0.45;
      float glow = exp(-max(0.0, uv.y - top) * 12.0) * 0.75 * pulse * step(top * 0.8, uv.y);
      float a = inBar * (body + glow);

      // Degradado vertical: base en u_color y punta difuminada hacia blanco puro (vec3(1.0))
      vec3 coreColor = mix(u_color, vec3(1.0), smoothstep(0.0, top, uv.y));

      gl_FragColor = vec4(coreColor * pulse, a * u_open);
    }
  `;

  const FRAG_RING = `
    precision highp float;
    uniform vec2 u_res;
    uniform float u_time;
    uniform vec4 u_energy;
    uniform vec3 u_color;
    uniform float u_n;
    uniform float u_open;
    uniform float u_bars[64];

    #define PI 3.14159265359

    void main() {
      // Coordenadas normalizadas centradas en pantalla
      vec2 st = (gl_FragCoord.xy - 0.5 * u_res) / min(u_res.x, u_res.y);
      float dist = length(st);
      float angle = atan(st.y, st.x);
      if (angle < 0.0) angle += 2.0 * PI;

      // Mapeo angular al arreglo de 64 barras de audio
      float normAngle = angle / (2.0 * PI);
      float idx = floor(normAngle * u_n);
      float h = 0.0;
      for (int i = 0; i < 64; i++) {
        if (float(i) == idx) h = u_bars[i];
      }

      // Ondas radiales expansivas y dinamicas (amplitud multiplicada x1.8)
      float baseRadius = 0.22;
      float maxLen = 0.22 * 1.8;
      float outerRadius = baseRadius + h * maxLen;

      // Anti-aliasing angular entre cada rayo de la onda
      float gap = 0.25;
      float fAngle = fract(normAngle * u_n);
      float inRay = smoothstep(gap * 0.5, gap * 0.5 + 0.035, fAngle) *
                    smoothstep(1.0 - gap * 0.5, 1.0 - gap * 0.5 - 0.035, fAngle);

      // Cuerpo radial de las ondas del anillo
      float inBody = smoothstep(baseRadius - 0.012, baseRadius + 0.01, dist) *
                     (1.0 - smoothstep(outerRadius - 0.02, outerRadius + 0.02, dist));

      // Resplandor neon exponencial en las puntas y halo central reactivo
      float tipDist = abs(dist - outerRadius);
      float glowTip = exp(-tipDist * 18.0) * 0.85;
      float haloInner = exp(-abs(dist - baseRadius) * 26.0) * 0.40;

      // Pulsacion con los graves de la musica (u_energy.y)
      float pulse = 1.0 + u_energy.y * 0.50;

      // Degradado radial: color base u_color en el interior difuminado a blanco puro en las puntas
      float gradFactor = smoothstep(baseRadius, outerRadius, dist);
      vec3 coreColor = mix(u_color, vec3(1.0), gradFactor);

      float alpha = (inRay * inBody + (glowTip * inRay + haloInner) * 0.70) * pulse * u_open;
      gl_FragColor = vec4(coreColor * pulse, alpha);
    }
  `;

  window.FRAG_BARS = FRAG_BARS;
  window.FRAG_RING = FRAG_RING;

  function hexToRgb(hex) {
    const m = /^#?([a-f\d]{2})([a-f\d]{2})([a-f\d]{2})$/i.exec(hex || "#2d70ff");
    return m
      ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)]
      : [45, 112, 255];
  }

  class Visualizer {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas ? canvas.getContext("2d") : null;
      this.mode = "bars";
      this.running = false;
      this.open = 0;
      this.targetOpen = 0;
      this.playing = false;

      this.accent = [45, 112, 255];
      this.c1 = [45, 112, 255];
      this.c2 = [120, 80, 220];
      this.c0 = [10, 12, 16];

      const N = 64;
      this.bars = new Float32Array(N);
      this.smooth = new Float32Array(N);
      this.peaks = new Float32Array(N);
      this.peakSpeeds = new Float32Array(N);

      this.energy = [0, 0, 0, 0];
      this.smoothEnergy = [0, 0, 0, 0];

      this.time = 0;
      this.particles = [];
      this._initParticles();

      window.addEventListener("resize", () => this.resize());
    }

    _initParticles() {
      this.particles = [];
      const count = 55;
      for (let i = 0; i < count; i++) {
        this.particles.push({
          x: Math.random(),
          y: Math.random(),
          vx: (Math.random() - 0.5) * 0.0006,
          vy: (Math.random() - 0.5) * 0.0006,
          baseRadius: 1.5 + Math.random() * 2.2,
          radius: 2,
          phase: Math.random() * Math.PI * 2,
          alpha: 0.15 + Math.random() * 0.35,
        });
      }
    }

    resize() {
      if (!this.canvas) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = Math.floor(this.canvas.clientWidth || window.innerWidth);
      const h = Math.floor(this.canvas.clientHeight || window.innerHeight);
      if (this.canvas.width !== w * dpr || this.canvas.height !== h * dpr) {
        this.canvas.width = w * dpr;
        this.canvas.height = h * dpr;
      }
      this.w = w;
      this.h = h;
      this.dpr = dpr;
    }

    setMode(m) {
      const map = {
        barras: "bars",
        bars: "bars",
        olas: "waves",
        waves: "waves",
        anillo: "ring",
        ring: "ring",
        particulas: "particles",
        partículas: "particles",
        particles: "particles",
        pulso: "pulse",
        pulse: "pulse",
        apagado: "off",
        off: "off",
      };
      this.mode = map[m] || "bars";
    }

    setOpen(v) {
      this.targetOpen = v ? 1 : 0;
    }

    setPlaying(p) {
      this.playing = !!p;
    }

    setAccent(hex) {
      this.accent = hexToRgb(hex);
    }

    setColors(p, s, d) {
      if (p) this.c1 = [p[0], p[1], p[2]];
      if (s) this.c2 = [s[0], s[1], s[2]];
      if (d) this.c0 = [d[0], d[1], d[2]];
    }

    setEnergy(arr) {
      if (arr && arr.length === 4) {
        this.energy = arr;
      }
    }

    setBars(arr) {
      const N = 64;
      const raw = arr || [];
      for (let i = 0; i < N; i++) {
        const val = raw[i] || 0;
        const cur = this.smooth[i] || 0;
        if (val > cur) {
          this.smooth[i] = cur + (val - cur) * 0.58;
        } else {
          this.smooth[i] = cur + (val - cur) * 0.15;
        }
        this.bars[i] = this.smooth[i];

        // Picos flotantes
        if (this.bars[i] >= (this.peaks[i] || 0)) {
          this.peaks[i] = this.bars[i];
          this.peakSpeeds[i] = 0;
        } else {
          this.peakSpeeds[i] = (this.peakSpeeds[i] || 0) + 0.0018;
          this.peaks[i] = Math.max(0, this.peaks[i] - this.peakSpeeds[i]);
        }
      }
    }

    start() {
      if (this.running) return;
      this.running = true;
      this.resize();
      const loop = () => {
        if (!this.running) return;
        this.time += 0.016;
        this._update();
        this._draw();
        requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    }

    stop() {
      this.running = false;
    }

    _update() {
      this.open += (this.targetOpen - this.open) * 0.1;
      for (let i = 0; i < 4; i++) {
        this.smoothEnergy[i] += (this.energy[i] - this.smoothEnergy[i]) * 0.2;
      }
    }

    _draw() {
      const ctx = this.ctx;
      if (!ctx || !this.w || !this.h) return;

      const dpr = this.dpr || 1;
      const w = this.w;
      const h = this.h;

      if (this.open <= 0.01 || this.mode === "off") {
        if (this._hasRendered) {
          ctx.save();
          ctx.scale(dpr, dpr);
          ctx.clearRect(0, 0, w, h);
          ctx.restore();
          this._hasRendered = false;
        }
        return;
      }

      this._hasRendered = true;
      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, w, h);

      const open = Math.min(1, Math.max(0, this.open));
      const c1 = this.c1 || this.accent;
      const c2 = this.c2 || [120, 80, 220];

      switch (this.mode) {
        case "bars":
          this._drawBars(ctx, w, h, open, c1, c2);
          break;
        case "waves":
          this._drawWaves(ctx, w, h, open, c1, c2);
          break;
        case "ring":
          this._drawRing(ctx, w, h, open, c1, c2);
          break;
        case "particles":
          this._drawParticles(ctx, w, h, open, c1, c2);
          break;
        case "pulse":
          this._drawPulse(ctx, w, h, open, c1, c2);
          break;
        default:
          this._drawBars(ctx, w, h, open, c1, c2);
      }

      ctx.restore();
    }

    // 1. Barras de Espectro de Fondo Adaptadas al Ancho Completo (Full Width como las Olas)
    _drawBars(ctx, w, h, open, c1, c2) {
      // Cantidad de barras proporcional al ancho de pantalla (ocupa de 0 a w completamente)
      const count = Math.max(48, Math.min(110, Math.floor(w / 18)));
      const barW = Math.max(3, (w / count) * 0.72);
      const gap = (w / count) * 0.28;
      const maxH = Math.min(h * 0.45, 340);
      const baseY = h;

      const bass = this.smoothEnergy[1] || 0;
      const pulse = 1.0 + bass * 0.40;

      // Asegurar array de picos interpolados para la cantidad dinámica de barras
      if (!this._dynPeaks || this._dynPeaks.length !== count) {
        this._dynPeaks = new Float32Array(count);
        this._dynPeakSpeeds = new Float32Array(count);
      }

      for (let i = 0; i < count; i++) {
        // Mapeo logarítmico para que los medios y agudos bailen con energía
        // y no queden aplanados a la derecha
        const norm = i / (count - 1);
        const fftIdx = Math.pow(norm, 1.4) * 58;
        const idx0 = Math.floor(fftIdx);
        const idx1 = Math.min(63, idx0 + 1);
        const frac = fftIdx - idx0;

        const val0 = this.bars[idx0] || 0;
        const val1 = this.bars[idx1] || 0;
        let val = val0 * (1 - frac) + val1 * frac;

        // Compensación de frecuencias medias y altas para balance visual completo
        const boost = 1.0 + Math.pow(norm, 0.75) * 2.8;
        val = Math.min(1.0, val * boost);

        // Actualizar pico flotante
        if (val >= this._dynPeaks[i]) {
          this._dynPeaks[i] = val;
          this._dynPeakSpeeds[i] = 0;
        } else {
          this._dynPeakSpeeds[i] = (this._dynPeakSpeeds[i] || 0) + 0.0016;
          this._dynPeaks[i] = Math.max(0, this._dynPeaks[i] - this._dynPeakSpeeds[i]);
        }

        // Multiplicado por 1.5 para mayor amplitud vertical, desaparece suavemente en silencio
        const isPlay = this.playing;
        const bh = val * maxH * 1.5 * (isPlay ? 1 : 0);
        const alpha = Math.min(1.0, Math.max(0, (val - 0.005) * 3.5));
        if (alpha <= 0.01 || bh < 0.5) continue;

        const ph = Math.max(bh, this._dynPeaks[i] * maxH * 1.5 * (isPlay ? 1 : 0));
        const x = i * (barW + gap);
        const y = baseY - bh;

        // Degradado vertical: la base mantiene el color y la punta se difumina hacia blanco puro
        const grad = ctx.createLinearGradient(0, y, 0, baseY);
        grad.addColorStop(0, `rgba(255, 255, 255, ${Math.min(1.0, 0.80 * open * pulse)})`);
        grad.addColorStop(0.35, `rgba(${c1[0]}, ${c1[1]}, ${c1[2]}, ${0.45 * open * pulse})`);
        grad.addColorStop(0.7, `rgba(${c2[0]}, ${c2[1]}, ${c2[2]}, ${0.22 * open})`);
        grad.addColorStop(1, `rgba(${c2[0]}, ${c2[1]}, ${c2[2]}, ${0.04 * open})`);

        ctx.fillStyle = grad;
        this._roundRect(ctx, x, y, barW, bh, 3);
        ctx.fill();

        // Resplandor (glow) exponencial en las puntas de las barras
        if (bh > 12) {
          const glowAlpha = Math.min(1.0, Math.exp(-norm * 1.2) * 0.65 * open * pulse);
          ctx.fillStyle = `rgba(255, 255, 255, ${glowAlpha})`;
          ctx.beginPath();
          ctx.arc(x + barW / 2, y, barW * 0.44, 0, Math.PI * 2);
          ctx.fill();
        }

        // Pico flotante luminoso
        if (ph > bh + 2) {
          const py = baseY - ph;
          ctx.fillStyle = `rgba(255, 255, 255, ${Math.min(1.0, 0.85 * open * pulse)})`;
          this._roundRect(ctx, x, py - 2.5, barW, 2.5, 1.5);
          ctx.fill();
        }
      }
    }

    // 2. Ondas y Olas Suaves Curvas (Flujo Líquido)
    _drawWaves(ctx, w, h, open, c1, c2) {
      const bass = this.smoothEnergy[1] || 0;
      const vocal = this.smoothEnergy[3] || 0;
      const baseY = h * 0.72;
      const layers = [
        { amp: 28 + bass * 65, freq: 0.0035, speed: 1.1, c: c1, alpha: 0.16 },
        { amp: 20 + vocal * 50, freq: 0.0055, speed: -0.9, c: c2, alpha: 0.12 },
        { amp: 14 + bass * 35, freq: 0.008, speed: 1.5, c: [255, 255, 255], alpha: 0.08 },
      ];

      for (let l = 0; l < layers.length; l++) {
        const layer = layers[l];
        ctx.beginPath();
        ctx.moveTo(0, h);

        const step = 20;
        for (let x = 0; x <= w + step; x += step) {
          const phase = this.time * layer.speed;
          const y = baseY + Math.sin(x * layer.freq + phase) * layer.amp
                          + Math.cos(x * layer.freq * 0.5 + phase * 0.7) * (layer.amp * 0.4);
          if (x === 0) ctx.lineTo(x, y);
          else ctx.lineTo(x, y);
        }

        ctx.lineTo(w, h);
        ctx.closePath();

        const grad = ctx.createLinearGradient(0, baseY - 60, 0, h);
        grad.addColorStop(0, `rgba(${layer.c[0]}, ${layer.c[1]}, ${layer.c[2]}, ${layer.alpha * open})`);
        grad.addColorStop(1, `rgba(${layer.c[0]}, ${layer.c[1]}, ${layer.c[2]}, 0)`);
        ctx.fillStyle = grad;
        ctx.fill();
      }
    }

    // 3. Anillo de Espectro Circular (Alrededor de la Carátula)
    _drawRing(ctx, w, h, open, c1, c2) {
      let cx = w * 0.5;
      let cy = h * 0.5;
      let baseR = Math.min(w, h) * 0.22;

      // Detectar la posición real de la carátula en pantalla
      const artEl = document.getElementById("np-overlay-art");
      if (artEl) {
        const rect = artEl.getBoundingClientRect();
        if (rect.width > 20 && rect.height > 20) {
          cx = rect.left + rect.width / 2;
          cy = rect.top + rect.height / 2;
          baseR = Math.max(rect.width, rect.height) * 0.54;
        }
      }

      const bass = this.smoothEnergy[1] || 0;
      const count = 64;
      const stepAngle = (Math.PI * 2) / count;

      // Aura externa ondulante
      ctx.beginPath();
      for (let i = 0; i <= count; i++) {
        const idx = i % count;
        const val = this.bars[idx] || 0;
        const angle = i * stepAngle;
        const r = baseR + 8 + val * 45 * (this.playing ? 1 : 0.2) + Math.sin(angle * 6 + this.time * 2) * (4 + bass * 12);
        const x = cx + Math.cos(angle) * r;
        const y = cy + Math.sin(angle) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      ctx.strokeStyle = `rgba(${c1[0]}, ${c1[1]}, ${c1[2]}, ${0.45 * open})`;
      ctx.lineWidth = 2.5;
      ctx.shadowColor = `rgba(${c1[0]}, ${c1[1]}, ${c1[2]}, ${0.6 * open})`;
      ctx.shadowBlur = 16;
      ctx.stroke();
      ctx.shadowBlur = 0;

      // Rayos de espectro radiantes
      for (let i = 0; i < count; i += 2) {
        const val = this.bars[i] || 0;
        const angle = i * stepAngle;
        const r1 = baseR + 2;
        const r2 = r1 + val * 32 * (this.playing ? 1 : 0.2);
        const x1 = cx + Math.cos(angle) * r1;
        const y1 = cy + Math.sin(angle) * r1;
        const x2 = cx + Math.cos(angle) * r2;
        const y2 = cy + Math.sin(angle) * r2;

        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.strokeStyle = `rgba(${c2[0]}, ${c2[1]}, ${c2[2]}, ${0.35 * open})`;
        ctx.lineWidth = 2;
        ctx.stroke();
      }
    }

    // 4. Partículas Flotantes Reactivas con Constelaciones
    _drawParticles(ctx, w, h, open, c1, c2) {
      const bass = this.smoothEnergy[1] || 0;
      const speedMult = this.playing ? (1 + bass * 3) : 0.3;

      for (let i = 0; i < this.particles.length; i++) {
        const p = this.particles[i];
        p.x += p.vx * speedMult;
        p.y += p.vy * speedMult;

        if (p.x < 0) p.x = 1;
        if (p.x > 1) p.x = 0;
        if (p.y < 0) p.y = 1;
        if (p.y > 1) p.y = 0;

        const px = p.x * w;
        const py = p.y * h;
        const rad = p.baseRadius * (1 + bass * 0.8);

        ctx.beginPath();
        ctx.arc(px, py, rad, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(${c1[0]}, ${c1[1]}, ${c1[2]}, ${p.alpha * open * (0.8 + bass * 0.6)})`;
        ctx.fill();

        // Líneas de conexión tenue entre partículas cercanas
        for (let j = i + 1; j < this.particles.length; j++) {
          const p2 = this.particles[j];
          const dx = (p2.x - p.x) * w;
          const dy = (p2.y - p.y) * h;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < 95) {
            const lineAlpha = (1 - dist / 95) * 0.12 * open;
            ctx.beginPath();
            ctx.moveTo(px, py);
            ctx.lineTo(p2.x * w, p2.y * h);
            ctx.strokeStyle = `rgba(255, 255, 255, ${lineAlpha})`;
            ctx.lineWidth = 1;
            ctx.stroke();
          }
        }
      }
    }

    // 5. Línea de Pulso Neón / Osciloscopio Minimalista
    _drawPulse(ctx, w, h, open, c1, c2) {
      const cy = h * 0.78;
      const points = 80;
      const bass = this.smoothEnergy[1] || 0;
      const step = w / (points - 1);

      ctx.beginPath();
      for (let i = 0; i < points; i++) {
        const norm = i / (points - 1);
        const barIdx = Math.floor(norm * 40);
        const val = this.bars[barIdx] || 0;
        const windowEnvelope = Math.sin(norm * Math.PI); // atenuar los bordes

        const freqWave = Math.sin(i * 0.45 + this.time * 4) * val * 55 * (this.playing ? 1 : 0.1);
        const y = cy + freqWave * windowEnvelope;
        const x = i * step;

        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }

      ctx.strokeStyle = `rgba(${c1[0]}, ${c1[1]}, ${c1[2]}, ${0.5 * open})`;
      ctx.lineWidth = 2.2;
      ctx.shadowColor = `rgba(${c1[0]}, ${c1[1]}, ${c1[2]}, ${0.8 * open})`;
      ctx.shadowBlur = 14;
      ctx.stroke();
      ctx.shadowBlur = 0;
    }

    _roundRect(ctx, x, y, width, height, radius) {
      const r = Math.min(radius, width / 2, height / 2);
      ctx.beginPath();
      ctx.moveTo(x + r, y);
      ctx.lineTo(x + width - r, y);
      ctx.quadraticCurveTo(x + width, y, x + width, y + r);
      ctx.lineTo(x + width, y + height);
      ctx.lineTo(x, y + height);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    }
  }

  window.Visualizer = Visualizer;

  // -------------------------------------------------------------
  // Motor del Visualizador de la Vista "Musical"
  // Algoritmos matemáticos de reacción para los 5 modos:
  // Barras, Olas, Anillo, Partículas, Pulso y Apagado
  // -------------------------------------------------------------
  // ===================================================================
  // VISUALIZADOR MUSICAL (rediseñado). Solo afecta a #audio-canvas.
  // El karaoke (clase Visualizer, arriba) no usa nada de esto.
  // ===================================================================

  // Ajustes por widget. "sens" = sensibilidad (%), "response" = rapidez de
  // reacción (0 lenta y fluida, 100 nerviosa), "glow" = resplandor (%).
  const MUSIC_DEFAULTS = {
    bars:      { sens: 92,  response: 62, bars: 64, glow: 72 },
    waves:     { size: 160, height: 45, sens: 95,  response: 58, glow: 75 },
    ring:      { radius: 100, sens: 96,  response: 65, glow: 75, bars: 72 },
    particles: { count: 140, sens: 92,  response: 55, glow: 70 },
    pulse:     { width: 100, sens: 90,  response: 60, glow: 70 },
    off:       { sens: 0,   response: 0,  glow: 0 },
  };
  const MUSIC_SCHEMA = {
    size:     { label: "Tamaño de las olas", min: 50, max: 300, step: 5, unit: "%" },
    height:   { label: "Posición vertical (Altura)", min: 20, max: 75, step: 1, unit: "%" },
    sens:     { label: "Sensibilidad", min: 15, max: 180, step: 1, unit: "%" },
    response: { label: "Rapidez de reacción", min: 10, max: 100, step: 1, unit: "%" },
    glow:     { label: "Resplandor neón", min: 0, max: 100, step: 1, unit: "%" },
    bars:     { label: "Número de barras", min: 24, max: 128, step: 1, unit: "" },
    radius:   { label: "Tamaño del anillo", min: 50, max: 160, step: 1, unit: "%" },
    count:    { label: "Cantidad de partículas", min: 40, max: 250, step: 5, unit: "" },
    width:    { label: "Amplitud del pulso", min: 40, max: 160, step: 1, unit: "%" },
  };
  const MUSIC_KEYS = {
    bars: ["sens", "response", "bars", "glow"],
    waves: ["size", "height", "sens", "response", "glow"],
    ring: ["radius", "sens", "response", "glow"],
    particles: ["count", "sens", "response", "glow"],
    pulse: ["width", "sens", "response", "glow"],
    off: [],
  };
  const MUSIC_LABELS = { bars: "Barras", waves: "Olas", ring: "Anillo", particles: "Partículas", pulse: "Pulso", off: "Desactivado" };

  let musicOverrides = {};
  const musicListeners = [];
  const musicNotify = () => musicListeners.forEach((f) => { try { f(); } catch (e) {} });
  window.vizConfig = {
    defaults: MUSIC_DEFAULTS,
    schema: MUSIC_SCHEMA,
    keys: MUSIC_KEYS,
    labels: MUSIC_LABELS,
    load(obj) {
      musicOverrides = obj && typeof obj === "object" ? obj : {};
      if (musicOverrides.waves && (musicOverrides.waves.height === undefined || musicOverrides.waves.height > 55)) {
        musicOverrides.waves.height = 45;
      }
      if (musicOverrides.waves && (musicOverrides.waves.size === undefined || musicOverrides.waves.size < 150)) {
        musicOverrides.waves.size = 160;
      }
      musicNotify();
    },
    get(mode) { return { ...(MUSIC_DEFAULTS[mode] || {}), ...(musicOverrides[mode] || {}) }; },
    set(mode, key, val) {
      musicOverrides[mode] = { ...(musicOverrides[mode] || {}), [key]: val };
      musicNotify();
    },
    reset(mode) {
      if (mode) delete musicOverrides[mode];
      else musicOverrides = {};
      musicNotify();
    },
    all() { return musicOverrides; },
    onChange(f) { musicListeners.push(f); },
  };

  const STATIC_ZEROS = new Float32Array(64);
  const mClamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const mEase = (t) => 1 - Math.pow(1 - t, 3);
  const rgba = (c, a) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${mClamp(a, 0, 1).toFixed(3)})`;
  const mixRgb = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const avgRange = (src, s, e) => {
    let t = 0;
    const end = Math.min(e, src.length);
    for (let i = s; i < end; i++) t += src[i];
    return end > s ? t / (end - s) : 0;
  };

  // Resorte amortiguado (un valor). Reacciona al ritmo y se asienta sin brusquedad.
  function springStep(pos, vel, i, target, response, dt) {
    const k = 40 + response * 1.6;          // rigidez 40..200
    const c = 2 * Math.sqrt(k) * 0.72;      // ligeramente subamortiguado = vivo, sin rebote feo
    const step = Math.min(dt, 1 / 30);
    const a = (target - pos[i]) * k - vel[i] * c;
    vel[i] += a * step;
    pos[i] = mClamp(pos[i] + vel[i] * step, 0, 1.25);
  }

  // Curva suave que pasa por los puntos medios (sin picos angulosos).
  function smoothCurve(ctx, xs, ys) {
    ctx.moveTo(xs[0], ys[0]);
    for (let i = 1; i < xs.length - 1; i++) {
      const mx = (xs[i] + xs[i + 1]) / 2;
      const my = (ys[i] + ys[i + 1]) / 2;
      ctx.quadraticCurveTo(xs[i], ys[i], mx, my);
    }
    ctx.lineTo(xs[xs.length - 1], ys[ys.length - 1]);
  }

  class MusicRenderer {
    constructor() {
      this.mode = "bars";
      this.fade = 0;      // 0..1: transición al cambiar de visualizador
      this.t = 0;
      this.pos = [];
      this.vel = [];
      this.peaks = [];
      this.wpos = [];
      this.wvel = [];
      this.parts = null;
      this.ampPos = 0;
      this.ampVel = 0;
    }

    setMode(m) {
      if (m === this.mode) return;
      this.mode = m;
      this.fade = 0;
      this.pos = [];
      this.vel = [];
      this.peaks = [];
      this.wpos = [];
      this.wvel = [];
      this.parts = null;
      this.ampPos = 0;
      this.ampVel = 0;
    }

    // o = { c1, c2, playing, alpha, center }
    draw(ctx, w, h, dt, o) {
      if (this.mode === "off") return;
      this.t += dt;
      this.fade = Math.min(1, this.fade + dt / 0.55);
      const cfg = window.vizConfig.get(this.mode);
      const sp = window.spectrum;
      const zeros = STATIC_ZEROS;
      const src = o.playing && sp && sp.logBins ? sp.logBins(64, cfg.sens / 100) : zeros;

      ctx.save();
      ctx.globalAlpha = mClamp(o.alpha, 0, 1) * mEase(this.fade);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";

      switch (this.mode) {
        case "bars": this._bars(ctx, w, h, dt, cfg, src, o); break;
        case "waves": this._waves(ctx, w, h, dt, cfg, src, o); break;
        case "ring": this._ring(ctx, w, h, dt, cfg, src, o); break;
        case "particles": this._particles(ctx, w, h, dt, cfg, src, o); break;
        case "pulse": this._pulse(ctx, w, h, dt, cfg, src, o); break;
      }
      ctx.restore();
    }

    // ---- Barras en medio de la pantalla (simétricas arriba y abajo, blanco puro con efecto de desaparecer)
    _bars(ctx, w, h, dt, cfg, src, o) {
      const N = Math.round(mClamp(cfg.bars, 24, 128));
      if (this.pos.length !== N) {
        this.pos = new Array(N).fill(0);
        this.vel = new Array(N).fill(0);
        this.peaks = new Array(N).fill(0);
      }
      const gap = Math.max(2, (w / N) * 0.32);
      const bw = Math.max(2, w / N - gap);
      const totalW = N * (bw + gap) - gap;
      const x0 = (w - totalW) / 2;
      const centerY = h * 0.5; // En el centro vertical de la pantalla
      const maxH = Math.min(h * 0.44, 420);
      const glow = cfg.glow / 100;
      const half = (N - 1) / 2;
      const isPlay = o.playing;

      for (let i = 0; i < N; i++) {
        // Envolvente acústica: graves en el centro, agudos en los extremos
        const d = Math.abs(i - half) / half;
        const bi = Math.min(src.length - 1, Math.floor(d * (src.length - 1)));
        const target = isPlay ? src[bi] : 0;
        springStep(this.pos, this.vel, i, target, cfg.response, dt);
        const v = this.pos[i];

        // Picos arriba y abajo con gravedad suave
        if (v >= this.peaks[i]) {
          this.peaks[i] = v;
        } else {
          this.peaks[i] = Math.max(0, this.peaks[i] - dt * 0.40);
        }

        // Estilo de desaparecer: al bajar el volumen o pausar, las barras se desvanecen completamente
        const alpha = Math.min(1.0, Math.max(0, (v - 0.005) * 3.5));
        const halfH = v * maxH * 0.5;

        // Si no hay volumen o es casi nulo, no dibujar la barra (desaparece completamente)
        if (alpha <= 0.01 || halfH < 0.5) continue;

        const x = x0 + i * (bw + gap);
        const yTop = centerY - halfH;
        const totalBarH = halfH * 2;

        // Resplandor aditivo blanco suave
        if (glow > 0.01 && alpha > 0.05) {
          ctx.globalCompositeOperation = "lighter";
          ctx.fillStyle = `rgba(255, 255, 255, ${(glow * 0.22 * v * alpha).toFixed(3)})`;
          ctx.beginPath();
          ctx.roundRect(x - 2, yTop - 2, bw + 4, totalBarH + 4, (bw + 4) / 2);
          ctx.fill();
          ctx.globalCompositeOperation = "source-over";
        }

        // Barra blanca pura con degradado translúcido hacia el centro
        const g = ctx.createLinearGradient(0, yTop, 0, centerY + halfH);
        g.addColorStop(0, `rgba(255, 255, 255, ${(0.96 * alpha).toFixed(3)})`);
        g.addColorStop(0.5, `rgba(255, 255, 255, ${(0.22 * alpha).toFixed(3)})`);
        g.addColorStop(1, `rgba(255, 255, 255, ${(0.96 * alpha).toFixed(3)})`);
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.roundRect(x, yTop, bw, totalBarH, Math.min(bw / 2, 6));
        ctx.fill();

        // Picos arriba y abajo
        if (alpha > 0.10 && this.peaks[i] > v + 0.02) {
          const peakHalf = this.peaks[i] * maxH * 0.5;
          const pTop = centerY - peakHalf - 4;
          const pBottom = centerY + peakHalf + 2;
          ctx.fillStyle = `rgba(255, 255, 255, ${(0.92 * alpha).toFixed(3)})`;
          ctx.beginPath();
          ctx.roundRect(x, pTop, bw, 2.5, 1.2);
          ctx.fill();
          ctx.beginPath();
          ctx.roundRect(x, pBottom, bw, 2.5, 1.2);
          ctx.fill();
        }
      }
    }

    // ---- Olas (Estilo Cintas Siri / Sonoma Ribbon)
    _waves(ctx, w, h, dt, cfg, src, o) {
      const L = 3; // 3 capas de cintas de seda luminosa superpuestas
      const P = 100; // Curvas de alta fidelidad continua
      const need = L * P;
      if (this.wpos.length !== need) {
        this.wpos = new Array(need).fill(0);
        this.wvel = new Array(need).fill(0);
      }

      ctx.save();
      const glow = (cfg.glow || 75) / 100;
      const sens = (cfg.sens || 95) / 100;
      const isPlay = o.playing;
      const speedMult = isPlay ? 1.0 : 0.35;

      // Tamaño / Amplitud configurable de las olas (por defecto 160%, ajustable de 50% a 300%)
      const waveScale = mClamp(cfg.size !== undefined ? cfg.size : 160, 50, 300) / 100;

      const bass = avgRange(src, 0, 8) * sens;
      const mid = avgRange(src, 8, 32) * sens;
      const treble = avgRange(src, 32, 64) * sens;
      const audioDrive = (bass * 0.70 + mid * 0.35 + treble * 0.20);

      // Ubicación configurable: altura en pantalla (por defecto 45% de la pantalla = arriba/centro, ajustable entre 20% y 75%)
      const waveHPercent = mClamp(cfg.height !== undefined ? cfg.height : 45, 20, 75) / 100;
      const baseY = h * waveHPercent;
      const maxBaseAmp = Math.min(h * 0.38, 360);

      // Superposición de cintas con 'screen'
      ctx.globalCompositeOperation = "screen";

      for (let l = 0; l < L; l++) {
        const xs = [];
        const ys = [];

        // Separación vertical armónica entre capas para dar profundidad dimensional
        const layerBaseY = baseY + (l - 1) * (42 * waveScale);

        // Frecuencia espacial suave por capa para evitar aristas
        const freq = (Math.PI * 2 * (1.5 + l * 0.45)) / w;
        const speed = (1.10 + l * 0.30) * speedMult;

        // Dinámica acústica: amortiguación de resorte con inercia elástica impulsada por la energía musical y tamaño
        const layerTargetAmp = isPlay
          ? ((55 + audioDrive * maxBaseAmp) * waveScale * (1.0 - l * 0.10))
          : (30 * waveScale);
        springStep(this.wpos, this.wvel, l, layerTargetAmp, cfg.response || 60, dt);
        const amp = this.wpos[l];

        for (let p = 0; p < P; p++) {
          const x = (p / (P - 1)) * w;

          // Agudos generan micro-vibraciones acústicas sutiles en la cresta
          const trebleNoise = Math.sin(x * 0.04 + this.t * 8.0 + l * 2.0) * (treble * 6.0 * waveScale);

          // Fórmula por capa en X según especificación de Stitch:
          // y = layerBaseY - (Math.sin(x * freq + t * speed) + Math.cos(x * freq * 1.8 - t * 0.6) * 0.5) * amp + trebleNoise;
          const waveShape = Math.sin(x * freq + this.t * speed) + Math.cos(x * freq * 1.8 - this.t * 0.55) * 0.42;
          const y = layerBaseY - (waveShape * amp) + trebleNoise;

          xs.push(x);
          ys.push(y);
        }

        // Relleno degradado vertical con opacidad blanca translúcida (rgba(255, 255, 255, 0.14) a 0.0 hacia la base)
        ctx.beginPath();
        smoothCurve(ctx, xs, ys);
        ctx.lineTo(w, h);
        ctx.lineTo(0, h);
        ctx.closePath();

        const grad = ctx.createLinearGradient(0, layerBaseY - amp * 1.2, 0, h);
        const topAlpha = (0.14 - l * 0.025).toFixed(3);
        grad.addColorStop(0, `rgba(255, 255, 255, ${topAlpha})`);
        grad.addColorStop(0.4, `rgba(255, 255, 255, ${(topAlpha * 0.35).toFixed(3)})`);
        grad.addColorStop(1, "rgba(255, 255, 255, 0.0)");
        ctx.fillStyle = grad;
        ctx.fill();

        // Línea de cresta superior blanca nítida con resplandor neón
        ctx.beginPath();
        smoothCurve(ctx, xs, ys);
        ctx.strokeStyle = `rgba(255, 255, 255, ${(0.95 - l * 0.08).toFixed(3)})`;
        ctx.lineWidth = 2.2 + (L - 1 - l) * 0.4;
        ctx.shadowBlur = Math.round((14 + (L - 1 - l) * 2) * glow);
        ctx.shadowColor = "rgba(255, 255, 255, 0.85)";
        ctx.stroke();

        // Puntos/perlas luminosas etéreas a lo largo de las crestas
        if (glow > 0.1) {
          ctx.fillStyle = "rgba(255, 255, 255, 0.90)";
          ctx.shadowBlur = Math.round(8 * glow);
          ctx.shadowColor = "rgba(255, 255, 255, 0.95)";
          const dotInterval = 10;
          for (let p = (l * 3); p < P; p += dotInterval) {
            const px = xs[p];
            const py = ys[p];
            ctx.beginPath();
            ctx.arc(px, py, 2.2 - l * 0.35, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.shadowBlur = 0; // Resetear siempre shadowBlur
      }

      ctx.restore();
    }

    // ---- Anillo radial 360° circular y uniforme alrededor de Miku
    _ring(ctx, w, h, dt, cfg, src, o) {
      const N = Math.round(mClamp(cfg.bars, 32, 128));
      if (this.pos.length !== N) {
        this.pos = new Array(N).fill(0);
        this.vel = new Array(N).fill(0);
        this.peaks = new Array(N).fill(0);
      }
      const cx = o.center ? o.center.x : w / 2;
      const cy = o.center ? o.center.y : h / 2;
      const baseR = (o.center ? o.center.r : Math.min(w, h) * 0.18) * (cfg.radius / 100);
      const maxRadialLen = Math.min(w, h) * 0.16;
      const glow = cfg.glow / 100;

      // Audio general
      const bassVal = avgRange(src, 0, 8);
      const avgEnergy = avgRange(src, 0, src.length);
      const isPlay = o.playing;

      // Pulso circular uniforme: todo el anillo se expande hacia afuera en un círculo perfecto con el beat
      const pulseExpand = isPlay ? bassVal * 16 : 0;
      const liveBaseRadius = baseR + pulseExpand;

      // Halo / viñeta central suave
      let halo = ctx.createRadialGradient(cx, cy, 0, cx, cy, liveBaseRadius * 1.35);
      halo.addColorStop(0, `rgba(255, 255, 255, ${(0.05 + (isPlay ? bassVal * 0.12 : 0)).toFixed(3)})`);
      halo.addColorStop(0.7, "rgba(255, 255, 255, 0.015)");
      halo.addColorStop(1, "transparent");
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(cx, cy, liveBaseRadius * 1.35, 0, Math.PI * 2);
      ctx.fill();

      // Círculo base blanco translúcido
      ctx.beginPath();
      ctx.arc(cx, cy, liveBaseRadius, 0, Math.PI * 2);
      ctx.strokeStyle = "rgba(255, 255, 255, 0.32)";
      ctx.lineWidth = 1.8;
      ctx.stroke();

      const lw = mClamp((2 * Math.PI * liveBaseRadius) / N * 0.52, 2, 6);

      for (let i = 0; i < N; i++) {
        // Distribución armónica simétrica 360° (izquierda y derecha en perfecto espejo armónico)
        const sym = i <= N / 2 ? i / (N / 2) : (N - i) / (N / 2); // 0 a 1
        const bi = Math.min(src.length - 1, Math.floor(Math.pow(sym, 1.1) * (src.length - 1)));

        // Target unificado que garantiza expansión CIRCULAR perfecta:
        // La energía general y los graves expanden todo el perímetro como un halo circular,
        // mientras la frecuencia local proporciona el movimiento dinámico individual a cada barra
        const freqVal = src[bi];
        const rawTarget = isPlay ? (freqVal * 0.65 + avgEnergy * 0.20 + bassVal * 0.15) : 0;

        springStep(this.pos, this.vel, i, rawTarget, cfg.response, dt);
        const v = this.pos[i];

        const barLen = v * maxRadialLen;
        const alpha = Math.min(1.0, Math.max(0, (v - 0.005) * 3.5));

        // Picos
        if (v >= this.peaks[i]) {
          this.peaks[i] = v;
        } else {
          this.peaks[i] = Math.max(0, this.peaks[i] - dt * 0.36);
        }

        // Si no hay volumen o es silencio, las barras desaparecen y solo queda el círculo base
        if (alpha <= 0.01 || barLen < 0.5) continue;

        // Ángulo de cada barra (distribución uniforme 360°)
        const ang = (i / N) * Math.PI * 2 - Math.PI / 2;
        const cs = Math.cos(ang);
        const sn = Math.sin(ang);

        const x1 = cx + cs * liveBaseRadius;
        const y1 = cy + sn * liveBaseRadius;
        const x2 = cx + cs * (liveBaseRadius + barLen);
        const y2 = cy + sn * (liveBaseRadius + barLen);

        // Resplandor aditivo blanco
        if (glow > 0.01 && alpha > 0.05) {
          ctx.globalCompositeOperation = "lighter";
          ctx.strokeStyle = `rgba(255, 255, 255, ${(glow * 0.24 * v * alpha).toFixed(3)})`;
          ctx.lineWidth = lw * 2.2;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
          ctx.globalCompositeOperation = "source-over";
        }

        // Rayo principal blanco puro que se desvanece suavemente
        const rayGrad = ctx.createLinearGradient(x1, y1, x2, y2);
        rayGrad.addColorStop(0, `rgba(255, 255, 255, ${(0.35 * alpha).toFixed(3)})`);
        rayGrad.addColorStop(1, `rgba(255, 255, 255, ${(0.96 * alpha).toFixed(3)})`);
        ctx.strokeStyle = rayGrad;
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();

        // Picos flotantes
        if (alpha > 0.10 && this.peaks[i] > v + 0.02) {
          const peakLen = this.peaks[i] * maxRadialLen;
          const px = cx + cs * (liveBaseRadius + peakLen + 3);
          const py = cy + sn * (liveBaseRadius + peakLen + 3);
          ctx.fillStyle = `rgba(255, 255, 255, ${(0.92 * alpha).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(px, py, Math.min(lw * 0.65, 2.4), 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // ---- Partículas blancas flotantes con resplandor neón
    _particles(ctx, w, h, dt, cfg, src, o) {
      const n = Math.round(mClamp(cfg.count, 40, 250));
      if (!this.parts || this.parts.length !== n) {
        this.parts = Array.from({ length: n }, () => ({
          x: Math.random(),
          y: Math.random(),
          a: Math.random() * Math.PI * 2,
          s: 0.3 + Math.random() * 0.7,
        }));
      }
      const bass = avgRange(src, 0, 8);
      const all = avgRange(src, 0, src.length);
      const energy = mClamp(all * 1.2 + bass * 0.6, 0, 1.5);
      const speed = (0.03 + energy * 0.18) * (o.playing ? 1 : 0.25);
      const step = Math.min(dt, 1 / 30);
      const glow = cfg.glow / 100;

      for (const p of this.parts) {
        p.a += Math.sin(this.t * 0.4 + p.s * 10) * 0.8 * step;
        p.x += Math.cos(p.a) * speed * p.s * step;
        p.y += Math.sin(p.a) * speed * p.s * step;
        if (p.x < 0) p.x += 1;
        if (p.x > 1) p.x -= 1;
        if (p.y < 0) p.y += 1;
        if (p.y > 1) p.y -= 1;
        const px = p.x * w;
        const py = p.y * h;
        const r = (1.2 + p.s * 1.8) * (1 + bass * 1.1);

        // Resplandor aditivo blanco
        ctx.globalCompositeOperation = "lighter";
        ctx.fillStyle = `rgba(255, 255, 255, ${(glow * 0.20 * (1 + bass)).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, r * 3.0, 0, Math.PI * 2);
        ctx.fill();

        // Partícula blanca
        ctx.globalCompositeOperation = "source-over";
        ctx.fillStyle = `rgba(255, 255, 255, ${(0.65 + bass * 0.35).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, py, r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // ---- Pulso (Estilo Fibra Multifilar / Quantum Ribbon Strands)
    _pulse(ctx, w, h, dt, cfg, src, o) {
      // Ubicación: Centro vertical exacto de la pantalla (cy = h * 0.5)
      const cy = h * 0.5;

      ctx.save();
      const glow = (cfg.glow || 70) / 100;
      const sens = (cfg.sens || 90) / 100;
      const isPlay = o.playing;

      // Valores de audio espectrales
      const rawBass = avgRange(src, 0, 8) * sens;
      const rawTreble = avgRange(src, 32, 64) * sens;

      // Físicas elásticas: amortiguación suave que colapsa armónicamente al pausar o silenciar
      const targetBass = isPlay ? Math.min(1.2, rawBass) : 0;
      const targetTreble = isPlay ? Math.min(1.2, rawTreble) : 0;
      const step = Math.min(dt, 1 / 30);
      const k = 40 + (cfg.response || 60) * 1.6;
      const c = 2 * Math.sqrt(k) * 0.72;

      this.ampVel += ((targetBass - this.ampPos) * k - this.ampVel * c) * step;
      this.ampPos = mClamp(this.ampPos + this.ampVel * step, 0, 1.5);
      const bass = this.ampPos;
      const treble = targetTreble;

      // Fusión aditiva: ctx.globalCompositeOperation = 'lighter'
      ctx.globalCompositeOperation = "lighter";

      const stepX = Math.max(4, Math.floor(w / 180));
      const time = this.t;

      // Haz de 7 hebras de fibra óptica luminosa entrelazadas
      for (let i = 0; i < 7; i++) {
        // Desfase helicoidal entre hebras: phase = i * 0.72 + time * 3.2
        const phase = i * 0.72 + time * 3.2;
        const strandProgress = (i - 3) / 3; // -1 a +1 centrado
        const isCenter = (i === 3);

        const xs = [];
        const ys = [];

        const widthMult = ((cfg.width || 100) / 100);
        // Modulación elástica del haz según el bombo (kick/bass) y amplitud configurable
        const strandAmp = (bass * 85 * widthMult) * (0.35 + 0.65 * Math.sin(phase * 0.5));

        for (let x = 0; x <= w + stepX; x += stepX) {
          const nx = x / w;
          // Envolvente focal parabólica para concentrar la energía en el centro y desvanecer extremos
          const env = Math.pow(Math.sin(Math.PI * mClamp(nx, 0, 1)), 1.6);

          // Fórmulas exactas especificadas por Stitch:
          const wavePrimary = Math.sin(nx * 14 + phase) * strandAmp;
          const waveTreble = Math.cos(nx * 38 - time * 6) * (treble * 12);
          const y = cy + (wavePrimary + waveTreble + strandProgress * 18 * env) * env;

          xs.push(x);
          ys.push(y);
        }

        ctx.beginPath();
        smoothCurve(ctx, xs, ys);

        // La hebra central es más gruesa con resplandor amplio, las secundarias más finas
        if (isCenter) {
          ctx.strokeStyle = "rgba(255, 255, 255, 0.98)";
          ctx.lineWidth = 2.2;
          ctx.shadowBlur = Math.round(16 * glow);
          ctx.shadowColor = "rgba(255, 255, 255, 0.95)";
        } else {
          const alpha = 0.50 + 0.35 * Math.sin(phase);
          ctx.strokeStyle = `rgba(255, 255, 255, ${mClamp(alpha, 0.25, 0.85).toFixed(3)})`;
          ctx.lineWidth = 1.2;
          ctx.shadowBlur = Math.round(8 * glow);
          ctx.shadowColor = "rgba(255, 255, 255, 0.70)";
        }

        ctx.stroke();
        ctx.shadowBlur = 0; // Resetear siempre shadowBlur
      }

      ctx.restore();
    }
  }

  function musicAccent() {
    const raw = (getComputedStyle(document.documentElement).getPropertyValue("--accent") || "").trim();
    return /^#?[0-9a-f]{6}$/i.test(raw) ? hexToRgb(raw) : [45, 112, 255];
  }

  let cachedCenter = null;
  let centerFrameTick = 0;
  function musicMikuCenter(canvas, w, h) {
    centerFrameTick++;
    if (cachedCenter && centerFrameTick % 20 !== 0) {
      return cachedCenter;
    }
    const mikuEl = typeof document !== "undefined"
      ? (document.getElementById("musical-miku-anim") || document.querySelector(".musical-miku-wrap") || document.querySelector(".np-dance"))
      : null;
    if (mikuEl && canvas) {
      const cr = canvas.getBoundingClientRect();
      const mr = mikuEl.getBoundingClientRect();
      if (cr.width && mr.width && mr.left > 0) {
        const sx = w / cr.width;
        const sy = h / cr.height;
        const cx = (mr.left - cr.left + mr.width / 2) * sx;
        const cy = (mr.top - cr.top + mr.height / 2) * sy;
        const r = Math.max(mr.width * sx, mr.height * sy) * 0.58;
        cachedCenter = {
          x: cx,
          y: cy,
          r: Math.max(r, Math.min(w, h) * 0.16),
        };
        return cachedCenter;
      }
    }
    cachedCenter = {
      x: w / 2,
      y: h / 2,
      r: Math.min(w, h) * 0.17,
    };
    return cachedCenter;
  }

  class MusicalEngine {
    constructor() {
      this.canvas = null;
      this.ctx = null;
      this.width = 0;
      this.height = 0;
      this.dpr = 1;
      this.currentMode = "barras";
      this.renderer = new MusicRenderer();
      this.animationId = null;
      this.isRunning = false;
      this.loopId = 0;
      this.last = 0;
      this.accent = [45, 112, 255];
      this.frameNo = 0;
      this.resize = this.resize.bind(this);
    }

    init() {
      this.canvas = document.getElementById("audio-canvas");
      if (!this.canvas) return;
      this.ctx = this.canvas.getContext("2d");
      window.removeEventListener("resize", this.resize);
      window.addEventListener("resize", this.resize);
      this.resize();

      const modeButtons = document.querySelectorAll("#visualizer-modes .mode-btn, #musical-modes-pill .mode-btn");
      modeButtons.forEach((btn) => {
        btn.onclick = () => {
          modeButtons.forEach((b) => b.classList.remove("btn-active"));
          btn.classList.add("btn-active");
          this.setMode(btn.dataset.vmode || btn.innerText.toLowerCase());
        };
      });
    }

    setMode(vmode) {
      const v = String(vmode || "").toLowerCase();
      if (v.includes("bar")) this.currentMode = "barras";
      else if (v.includes("ola") || v.includes("wav")) this.currentMode = "olas";
      else if (v.includes("anillo") || v.includes("ring")) this.currentMode = "anillo";
      else if (v.includes("part")) this.currentMode = "particulas";
      else if (v.includes("puls")) this.currentMode = "pulso";
      else if (v.includes("apag") || v.includes("off")) this.currentMode = "apagado";
      else this.currentMode = "barras";

      const map = {
        barras: "bars",
        olas: "waves",
        anillo: "ring",
        particulas: "particles",
        pulso: "pulse",
        apagado: "off",
      };
      this.renderer.setMode(map[this.currentMode] || "bars");
      if (typeof document !== "undefined" && document.body) {
        document.body.classList.toggle("miku-centro", this.currentMode === "anillo");
      }
    }

    resize() {
      if (!this.canvas) return;
      // Densidad de píxeles optimizada (hasta 2x) para nitidez y máxima fluidez a 60 FPS
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = this.canvas.clientWidth || window.innerWidth || 1280;
      const h = this.canvas.clientHeight || window.innerHeight || 720;
      this.width = w;
      this.height = h;
      this.dpr = dpr;
      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
        this.canvas.width = targetW;
        this.canvas.height = targetH;
      }
      if (this.ctx) this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    _frame(dt) {
      const ctx = this.ctx;
      if (!ctx || !this.width || !this.height) return;
      const audioEl = document.getElementById("audio");
      if (window.spectrum && audioEl) {
        window.spectrum.ensure(audioEl);
        window.spectrum.resume();
      }
      if (this.frameNo % 30 === 0) this.accent = musicAccent();
      this.frameNo++;

      const playing = !!audioEl && !audioEl.paused && !audioEl.ended;
      const c1 = this.accent;
      const c2 = mixRgb(this.accent, [255, 255, 255], 0.45);
      const center = this.renderer.mode === "ring" ? musicMikuCenter(this.canvas, this.width, this.height) : null;

      ctx.clearRect(0, 0, this.width, this.height);
      this.renderer.draw(ctx, this.width, this.height, dt, { c1, c2, playing, alpha: 1, center });
    }

    start() {
      if (!this.canvas || !this.ctx) this.init();
      if (!this.canvas || !this.ctx || this.isRunning) return;
      this.isRunning = true;
      this.resize();
      const id = ++this.loopId;
      this.last = performance.now();
      const loop = (now) => {
        // si se paró o arrancó otro bucle, este se retira: nunca hay dos a la vez
        if (!this.isRunning || id !== this.loopId) return;
        const dt = mClamp((now - this.last) / 1000, 0, 0.05);
        this.last = now;
        this._frame(dt);
        this.animationId = requestAnimationFrame(loop);
      };
      this.animationId = requestAnimationFrame(loop);
    }

    stop() {
      this.isRunning = false;
      if (this.animationId) {
        cancelAnimationFrame(this.animationId);
        this.animationId = null;
      }
      if (this.ctx && this.width && this.height) {
        this.ctx.clearRect(0, 0, this.width, this.height);
      }
    }
  }

  window.musicalEngine = new MusicalEngine();
})();
