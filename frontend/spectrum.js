// Analizador de espectro del audio (Web Audio API)
// Conecta el <audio> a un AnalyserNode para que el visualizador reaccione.
(function () {
  let ctx = null;
  let analyser = null;
  let source = null;
  let data = null;
  // Efectos de SwiftTube (ecualizador de 3 bandas + volumen de fundido).
  // Con todo a 0 dB y ganancia 1 el sonido es idéntico al original.
  let eqLow = null, eqMid = null, eqHigh = null, fxGain = null;
  let eqPending = { low: 0, mid: 0, high: 0 };
  let sensitivityGain = 0.85; // 85% sensibilidad por defecto (vibrante, musical y espaciosa)

  function ensure(audioEl) {
    if (ctx) {
      if (ctx.state === "suspended") ctx.resume();
      return true;
    }
    if (!audioEl) return false;
    try {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      source = ctx.createMediaElementSource(audioEl);
      analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.minDecibels = -85;
      analyser.maxDecibels = 0;
      analyser.smoothingTimeConstant = 0.80;

      const inputEl = document.getElementById("set-audio-sens");
      if (inputEl) {
        const initVal = parseInt(inputEl.value);
        if (!isNaN(initVal)) setSensitivity(initVal);
      }

      // Cadena: fuente → graves → medios → agudos → fundido → analizador → salida
      try {
        eqLow = ctx.createBiquadFilter(); eqLow.type = "lowshelf"; eqLow.frequency.value = 120;
        eqMid = ctx.createBiquadFilter(); eqMid.type = "peaking"; eqMid.frequency.value = 1100; eqMid.Q.value = 0.8;
        eqHigh = ctx.createBiquadFilter(); eqHigh.type = "highshelf"; eqHigh.frequency.value = 6500;
        fxGain = ctx.createGain();
        eqLow.gain.value = eqPending.low; eqMid.gain.value = eqPending.mid; eqHigh.gain.value = eqPending.high;
        source.connect(eqLow); eqLow.connect(eqMid); eqMid.connect(eqHigh); eqHigh.connect(fxGain);
        fxGain.connect(analyser);
      } catch (fxErr) {
        console.warn("[spectrum] sin ecualizador", fxErr);
        eqLow = eqMid = eqHigh = fxGain = null;
        source.connect(analyser);
      }
      analyser.connect(ctx.destination);
      data = new Uint8Array(analyser.frequencyBinCount);
      if (ctx.state === "suspended") ctx.resume();
      return true;
    } catch (e) {
      console.error("[spectrum] no se pudo crear el analizador", e);
      return false;
    }
  }

  function setSensitivity(val) {
    const num = parseFloat(val);
    if (!isNaN(num)) {
      if (num <= 0) {
        // Mapeo legacy desde decibelios (-100dB a 0dB)
        const norm = Math.max(0, Math.min(1, (num + 100) / 100));
        sensitivityGain = 0.40 + (1 - norm) * 1.10;
      } else {
        // Rango porcentaje 15% a 180% -> ganancia 0.15 a 1.80
        sensitivityGain = Math.max(0.15, Math.min(1.80, num / 100));
      }
    }
  }

  function setMaxDecibels(val) {
    setSensitivity(val);
  }

  function getSensitivity() {
    return sensitivityGain;
  }

  function getMaxDecibels() {
    return Math.round(sensitivityGain * 100);
  }

  function resume() {
    if (ctx && ctx.state === "suspended") ctx.resume();
  }

  // Descomposición precisa en 3 bandas de energía acústica calibradas (graves, medios, agudos)
  function bands() {
    if (!analyser || !data) return { bass: 0, mid: 0, treble: 0, level: 0 };
    analyser.getByteFrequencyData(data);
    const n = data.length; // 512 bins (fftSize = 1024)

    const avg = (start, end) => {
      let sum = 0;
      let peak = 0;
      for (let i = start; i < end; i++) {
        const val = data[i];
        sum += val;
        if (val > peak) peak = val;
      }
      return ((sum / Math.max(1, end - start)) * 0.60 + peak * 0.40) / 255;
    };

    const sens = sensitivityGain;
    let b = avg(1, 7) * 1.35 * sens;
    let m = avg(7, 75) * 1.50 * sens;
    let t = avg(75, Math.min(n, 360)) * 1.95 * sens;

    // Compresión suave para evitar saturación de bloques
    const softKnee = (v) => (v < 0.45 ? v : 0.45 + 0.45 * Math.tanh((v - 0.45) / 0.55));
    const bass = softKnee(b);
    const mid = softKnee(m);
    const treble = softKnee(t);
    const level = (bass * 0.45 + mid * 0.35 + treble * 0.20);

    return { bass, mid, treble, level };
  }

  // Reparte el espectro en `count` barras con escala logarítmica musical calibrada (38 Hz - 15.5 kHz)
  // con graves con pegada potente y agudos suaves y detallados
  function bars(count) {
    const out = new Float32Array(count);
    if (!analyser || !data) return out;
    analyser.getByteFrequencyData(data);
    const n = data.length; // 512 bins
    const sampleRate = (ctx && ctx.sampleRate) || 44100;
    const binHz = sampleRate / (analyser.fftSize || 1024);

    const minFreq = 38;
    const maxFreq = 15500;
    const logMin = Math.log10(minFreq);
    const logMax = Math.log10(maxFreq);

    // Nivel ambiental de energía para que las frecuencias sutiles bailen orgánicamente con el ritmo
    let totalSum = 0;
    for (let k = 1; k < Math.min(n, 360); k++) totalSum += data[k];
    const generalCadence = (totalSum / Math.min(n, 360)) / 255;

    for (let i = 0; i < count; i++) {
      const t0 = i / count;
      const t1 = (i + 1) / count;
      const f0 = Math.pow(10, logMin + t0 * (logMax - logMin));
      const f1 = Math.pow(10, logMin + t1 * (logMax - logMin));

      const binStart = Math.max(1, Math.floor(f0 / binHz));
      const binEnd = Math.max(binStart + 1, Math.min(n, Math.ceil(f1 / binHz)));

      let sum = 0;
      let peak = 0;
      for (let k = binStart; k < binEnd; k++) {
        const val = data[k];
        sum += val;
        if (val > peak) peak = val;
      }
      const rawAvg = sum / Math.max(1, binEnd - binStart);
      const rawEnergy = (rawAvg * 0.60 + peak * 0.40) / 255;

      // Ponderación armónica calibrada:
      // Graves (norm bajo): pegada contundente y con buen cuerpo
      // Agudos (norm alto): suaves, brillantes y nunca chillones ni planos
      const norm = i / Math.max(1, count - 1);
      const harmonicWeight = 1.25 + (1 - norm) * 0.20 + Math.pow(norm, 0.8) * 0.45;

      // Aplicar ganancia master de sensibilidad
      let scaled = Math.max(rawEnergy * harmonicWeight, generalCadence * 0.12 + rawEnergy * harmonicWeight * 0.88) * sensitivityGain;

      // Compresor dinámico musical multi-etapa:
      // Permite que las barras crezcan altas y vivas sin chocar contra una pared plana
      let v = 0;
      if (scaled < 0.45) {
        v = scaled;
      } else if (scaled < 0.85) {
        v = 0.45 + (scaled - 0.45) * 0.88;
      } else {
        v = 0.802 + 0.16 * Math.tanh((scaled - 0.85) / 0.45);
      }

      out[i] = Math.max(0.015, Math.min(0.96, v));
    }
    return out;
  }

  function getAudio() {
    return {
      analyser,
      dataArray: data || new Uint8Array(512),
      bufferLength: data ? data.length : 512
    };
  }

  // Nuevo (solo para el visualizador musical): bandas logaritmicas con
  // sensibilidad propia. `gain` en 0..1.8 (0.85 = 85%). No altera bars() ni bands().
  let cachedLogBinsOut = null;
  function logBins(count, gain) {
    if (!cachedLogBinsOut || cachedLogBinsOut.length !== count) {
      cachedLogBinsOut = new Float32Array(count);
    }
    const out = cachedLogBinsOut;
    if (!analyser || !data || count <= 0) return out;
    analyser.getByteFrequencyData(data);
    const n = data.length;
    const g = gain == null ? sensitivityGain : gain;
    const binHz = (ctx ? ctx.sampleRate : 44100) / analyser.fftSize;
    const lmin = Math.log10(40);
    const lmax = Math.log10(16000);
    for (let i = 0; i < count; i++) {
      const f0 = Math.pow(10, lmin + (i / count) * (lmax - lmin));
      const f1 = Math.pow(10, lmin + ((i + 1) / count) * (lmax - lmin));
      const b0 = Math.max(1, Math.floor(f0 / binHz));
      const b1 = Math.max(b0 + 1, Math.min(n, Math.ceil(f1 / binHz)));
      let sum = 0;
      let peak = 0;
      for (let k = b0; k < b1; k++) {
        const v = data[k];
        sum += v;
        if (v > peak) peak = v;
      }
      const e = ((sum / (b1 - b0)) * 0.55 + peak * 0.45) / 255;
      const tilt = 1 + (i / count) * 1.1;
      const x = e * tilt * g;
      // compresion suave: lo bajo pasa, lo alto se comprime sin aplastarse
      out[i] = x < 0.6 ? Math.max(0, x) : 0.6 + 0.4 * Math.tanh((x - 0.6) / 0.4);
    }
    return out;
  }

  // --- Efectos: ecualizador y fundidos (los usa st-extras.js) ---
  function setEq(low, mid, high) {
    eqPending = { low: +low || 0, mid: +mid || 0, high: +high || 0 };
    if (!ctx || !eqLow) return;
    const t = ctx.currentTime;
    eqLow.gain.setTargetAtTime(eqPending.low, t, 0.05);
    eqMid.gain.setTargetAtTime(eqPending.mid, t, 0.05);
    eqHigh.gain.setTargetAtTime(eqPending.high, t, 0.05);
  }
  // Lleva el volumen de fundido a `to` (0..1) en `secs` segundos.
  function fade(to, secs) {
    if (!ctx || !fxGain) return false;
    const g = fxGain.gain, t = ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    if (!secs || secs <= 0) g.setValueAtTime(to, t);
    else g.linearRampToValueAtTime(to, t + secs);
    return true;
  }
  function fxReady() { return !!(ctx && fxGain); }

  window.spectrum = {
    setEq,
    fade,
    fxReady,
    logBins,
    ensure,
    resume,
    bands,
    bars,
    getAudio,
    setSensitivity,
    getSensitivity,
    setMaxDecibels,
    getMaxDecibels
  };
})();