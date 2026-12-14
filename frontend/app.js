// YTMiku - renderer
(function () {
  "use strict";

  window.onerror = function(msg, url, line, col, err) {
    console.error("GLOBAL ERROR:", msg, "at", url, ":", line, ":", col, err ? err.stack : "");
  };
  window.onunhandledrejection = function(e) {
    console.error("GLOBAL REJECTION:", e.reason);
  };

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const I = (name) => (window.ICONS && window.ICONS[name]) || "";
  const ALBUM_PLACEHOLDER = "data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160' viewBox='0 0 24 24' fill='none'><rect width='24' height='24' rx='4' fill='%23191c20'/><circle cx='12' cy='12' r='4.5' fill='%2322272d'/><circle cx='12' cy='12' r='1.8' fill='%23191c20'/><path d='M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z' fill='rgba(255,255,255,0.25)'/></svg>";

  const audio = $("#audio");
  if (audio) audio.crossOrigin = "anonymous";

  let cachedLoggedIn = false;
  try {
    cachedLoggedIn = localStorage.getItem("ytm_logged_in") === "1";
  } catch {}

  function openExternalUrl(url) {
    if (!url) return;
    try {
      if (window.api && window.api.util && typeof window.api.util.openExternal === "function") {
        window.api.util.openExternal(url);
        return;
      }
    } catch {}
    window.open(url, "_blank");
  }

  let state = {
    queue: [],
    index: -1,
    playing: false,
    shuffle: false,
    repeatMode: "off", // off | all | one
    currentView: "library",
    currentPlaylist: null,
    loggedIn: cachedLoggedIn,
    downloadedIds: {},
    activePlaylistDownloadId: null,
    settings: {
      accent: "#ffffff",
      volume: 0.4,
      miku: true,
      fullscreenOnPlay: true,
      seamlessBorders: true,
      showSpeedTips: true,
      discordEnabled: true,
      discordClientId: "463097721130188830", // ID universal oficial de YouTube Music para Discord
      discordActivityType: 2,
      discordLargeImage: "https://i.postimg.cc/BQ0ZNDRc/9c3fd766dcf0bb52a275764edaf9cb85.jpg",
      discordButtons: true,
      discordBtn1Label: "▶ Escuchar canción",
      discordBtn2Label: "⚡ SwiftTube",
      discordDetails: "{title}",
      discordState: "{artist}",
      homeBgMode: "ytmusic",
      homeBgCustomUrl: "",
      homeBgCustomBlur: 5,
      homeBgCustomBrightness: 86,
      homeBgCustomScale: 100,
      nowPlayingView: "musical",
      bgBlurMenu: 14,
      bgBlurViz: 29,
      vizMode: "waves",
      audioSensitivity: 85,
      bgBlur: 14,
      mikuType: "default",
      mikuCustomGif: "",
      lastfmEnabled: false,
      lastfmUser: "",
      vizConfig: {
        waves: {
          sens: 160,
          height: 45,
          size: 160,
        },
      },
    },
  };

  const playHistory = [];
  let npViz = null;

  // -------------------------------------------------------------
  // utilidades
  // -------------------------------------------------------------
  const fmt = (ms) => {
    if (!ms || ms < 0) ms = 0;
    const s = Math.floor(ms / 1000);
    return `${Math.floor(s / 60)}:${(s % 60).toString().padStart(2, "0")}`;
  };

  function esc(s) {
    return String(s ?? "").replace(/[&<>"']/g, (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // Construye una cadena de URLs en alta resolución desde el id del video y miniatura
  // Prioriza la calidad máxima disponible (1200px master o 1080p/720p sin comprimir)
  function hiresChain(thumb, videoId) {
    const out = [];

    // 1. Si es portada oficial de YouTube Music (Google CDN), solicitamos la versión HD sin compresión
    if (thumb && /googleusercontent\.com|ggpht\.com/i.test(thumb)) {
      const base = thumb.split("=")[0]; // URL sin parametros de tamaño
      const withSize = (tok) => {
        // Soporta URLs CON parametros (=w120-h120... o =s226...) y SIN parametros.
        if (/=w\d+-h\d+/i.test(thumb)) return thumb.replace(/=w\d+-h\d+[^"]*/i, "=" + tok);
        if (/=s\d+/i.test(thumb)) return thumb.replace(/=s\d+[^"]*/i, "=" + tok);
        return base + "=" + tok;
      };
      for (const tok of ["w1200-h1200-l90-rj", "w800-h800-l90-rj", "w544-h544-l90-rj"]) {
        const u = withSize(tok);
        if (u && !out.includes(u)) out.push(u);
      }
      if (!out.includes(thumb)) out.push(thumb);
    }

    // 2. Si hay videoId, probamos las mejores fuentes de YouTube en orden descendente
    if (videoId) {
      out.push(`https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`);
      out.push(`https://i.ytimg.com/vi/${videoId}/hq720.jpg`);
      out.push(`https://i.ytimg.com/vi/${videoId}/sddefault.jpg`);
      out.push(`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`);
    }

    // 3. Fallback general a la miniatura recibida
    if (thumb && !out.includes(thumb)) out.push(thumb);
    return out;
  }

  // Aplica la cadena a un <img>. YouTube devuelve una imagen gris de 120x90
  // (NO un 404) cuando el video no tiene maxresdefault, asi que ademas del
  // onerror comprobamos que la imagen cargada sea realmente grande.
  // Usamos un "token" de generacion para que una carga vieja no pise a la
  // nueva cuando se cambia de cancion rapidamente (evita ver la caratula
  // de la cancion siguiente).
  function applyDynamicArtColors(imgEl) {
    if (!imgEl || !imgEl.complete || !imgEl.naturalWidth) return;
    try {
      const c = document.createElement("canvas");
      c.width = 36;
      c.height = 36;
      const ctx = c.getContext("2d", { willReadFrequently: true });
      ctx.drawImage(imgEl, 0, 0, 36, 36);
      const data = ctx.getImageData(0, 0, 36, 36).data;

      const buckets = [];
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
        if (a < 128) continue;
        const max = Math.max(r, g, b);
        const min = Math.min(r, g, b);
        const sat = max === 0 ? 0 : (max - min) / max;
        const lum = (max + min) / 510;
        if (lum < 0.12 || lum > 0.88 || sat < 0.14) continue;
        buckets.push({ r, g, b, sat, lum, score: sat * 1.8 + (1 - Math.abs(lum - 0.48)) });
      }

      buckets.sort((a, b) => b.score - a.score);
      if (!buckets.length) return;

      const p = buckets[0];
      const s = buckets.find((b) => {
        const diff = Math.abs(b.r - p.r) + Math.abs(b.g - p.g) + Math.abs(b.b - p.b);
        return diff > 75;
      }) || { r: Math.round(p.r * 0.65), g: Math.round(p.g * 0.75), b: Math.min(255, p.b + 60) };

      const t = buckets.find((b) => {
        const diff1 = Math.abs(b.r - p.r) + Math.abs(b.g - p.g) + Math.abs(b.b - p.b);
        const diff2 = Math.abs(b.r - s.r) + Math.abs(b.g - s.g) + Math.abs(b.b - s.b);
        return diff1 > 60 && diff2 > 60;
      }) || { r: Math.min(255, s.r + 40), g: Math.round(p.g * 0.85), b: Math.round(s.b * 0.85) };

      const c4 = {
        r: Math.round(p.r * 0.35 + s.r * 0.45),
        g: Math.round(p.g * 0.45 + s.g * 0.35),
        b: Math.round(p.b * 0.5 + t.b * 0.5)
      };

      const primary = [p.r, p.g, p.b];
      const secondary = [s.r, s.g, s.b];
      const tertiary = [t.r, t.g, t.b];
      const fourth = [c4.r, c4.g, c4.b];

      const dynAccent = "rgb(" + primary.join(",") + ")";
      const dynGlow = "rgba(" + primary.join(",") + ", 0.55)";
      document.documentElement.style.setProperty("--accent", dynAccent);
      document.documentElement.style.setProperty("--dyn-glow", dynGlow);
      document.documentElement.style.setProperty("--dyn-c1", "rgb(" + primary.join(",") + ")");
      document.documentElement.style.setProperty("--dyn-c2", "rgb(" + secondary.join(",") + ")");
      document.documentElement.style.setProperty("--dyn-c3", "rgb(" + tertiary.join(",") + ")");
      document.documentElement.style.setProperty("--dyn-c4", "rgb(" + fourth.join(",") + ")");

      const root = document.getElementById("np-root");
      if (root) {
        root.style.setProperty("--accent", dynAccent);
        root.style.setProperty("--dyn-glow", dynGlow);
        root.style.setProperty("--dyn-c1", "rgb(" + primary.join(",") + ")");
        root.style.setProperty("--dyn-c2", "rgb(" + secondary.join(",") + ")");
        root.style.setProperty("--dyn-c3", "rgb(" + tertiary.join(",") + ")");
        root.style.setProperty("--dyn-c4", "rgb(" + fourth.join(",") + ")");
      }

      if (npViz && typeof npViz.setAccent === "function") {
        npViz.setAccent(dynAccent);
      }
      if (npViz && typeof npViz.setColors === "function") {
        npViz.setColors(primary, secondary, [Math.round(p.r * 0.12), Math.round(p.g * 0.12), Math.round(p.b * 0.18)]);
      }
    } catch (e) {
      // Ignora si canvas estuviera restringido por CORS
    }
  }

  function setArt(imgEl, chain) {
    if (!imgEl || !chain.length) return;
    const gen = (+imgEl.dataset.artGen || 0) + 1;
    imgEl.dataset.artGen = String(gen);
    imgEl.dataset.chain = JSON.stringify(chain);
    imgEl.dataset.ci = "0";

    // cancela los handlers previos y limpia la imagen vieja
    imgEl.onload = null;
    imgEl.onerror = null;
    imgEl.crossOrigin = "anonymous";
    imgEl.src = "";

    const tryNext = () => {
      if (+imgEl.dataset.artGen !== gen) return;
      const list = JSON.parse(imgEl.dataset.chain || "[]");
      const n = (+imgEl.dataset.ci || 0) + 1;
      imgEl.dataset.ci = String(n);
      if (n < list.length) imgEl.src = list[n];
    };
    imgEl.onerror = () => { if (+imgEl.dataset.artGen === gen) tryNext(); };
    imgEl.onload = () => {
      if (+imgEl.dataset.artGen !== gen) return;
      const ci = +imgEl.dataset.ci || 0;
      const list = JSON.parse(imgEl.dataset.chain || "[]");
      // Descarta miniaturas pequeñas (120px, 226px) y sigue la cadena hasta HD.
      if (imgEl.naturalWidth < 300 && list.length > ci + 1) {
        tryNext();
        return;
      }
      if (imgEl.id === "np-overlay-art" || imgEl.id === "np-art" || imgEl.id === "musical-art") {
        applyDynamicArtColors(imgEl);
        if (imgEl.src) {
          updateAppBackground(imgEl.src);
          syncNowPlayingBackgrounds(imgEl.src);
        }
      }
    };
    // arranca la cadena en el siguiente frame para que el src="" se aplique
    requestAnimationFrame(() => {
      if (+imgEl.dataset.artGen === gen) imgEl.src = chain[0];
    });
  }

  let currentBgLayer = 1;
  let lastAppliedBgUrl = "";

  function syncNowPlayingBackgrounds(artUrl) {
    const isCustom = state.settings.homeBgMode === "custom" && !!state.settings.homeBgCustomUrl;
    const curTrack = (state.queue && state.queue[state.index]) || null;
    const dynamicThumb = curTrack ? (curTrack.thumb || curTrack.art || "") : "";
    const bgUrl = isCustom ? state.settings.homeBgCustomUrl : (artUrl || dynamicThumb || "");

    const mbg = $("#musical-bg");
    if (mbg) {
      mbg.style.backgroundImage = bgUrl ? `url("${bgUrl}")` : "";
      mbg.style.backgroundSize = "cover";
      mbg.style.backgroundPosition = "center";
      mbg.style.backgroundRepeat = "no-repeat";
    }

    const nb = $(".np-bg-blur");
    if (nb) {
      nb.style.backgroundImage = bgUrl ? `url("${bgUrl}")` : "";
      nb.style.backgroundSize = "cover";
      nb.style.backgroundPosition = "center";
      nb.style.backgroundRepeat = "no-repeat";
    }

    const songArt = artUrl || dynamicThumb || bgUrl;
    const gl1 = $(".np-glow");
    if (gl1) gl1.style.backgroundImage = songArt ? `url("${songArt}")` : "";
    const gl2 = $(".np-overlay-glow");
    if (gl2) gl2.style.backgroundImage = songArt ? `url("${songArt}")` : "";
  }

  function applyHomeBackground(artUrl) {
    const isCustom = state.settings.homeBgMode === "custom" && !!state.settings.homeBgCustomUrl;
    const isDynamic = state.settings.homeBgMode === "dynamic";
    const isYtMusic = !isCustom && !isDynamic;

    document.body.classList.toggle("theme-ytmusic", isYtMusic);
    document.body.classList.toggle("theme-dynamic", isDynamic);
    document.body.classList.toggle("has-custom-bg", isCustom);

    const appBg = $("#app-bg");
    if (appBg) {
      appBg.classList.toggle("theme-ytmusic", isYtMusic);
      appBg.classList.toggle("theme-dynamic", isDynamic);
      appBg.classList.toggle("has-custom-bg", isCustom);
      if (isCustom) {
        document.documentElement.style.setProperty("--bg-custom-blur", `${state.settings.homeBgCustomBlur ?? 0}px`);
        const customBright = Math.max(20, Math.min(150, Number(state.settings.homeBgCustomBrightness ?? 95)));
        document.documentElement.style.setProperty("--bg-custom-brightness", `${customBright / 100}`);
        const customScale = Math.max(80, Math.min(200, Number(state.settings.homeBgCustomScale ?? 100)));
        document.documentElement.style.setProperty("--bg-custom-scale", `${customScale / 100}`);
      }
    }
    const npRoot = $("#np-root");
    if (npRoot) {
      npRoot.classList.toggle("has-custom-bg", isCustom);
      npRoot.classList.toggle("theme-ytmusic", isYtMusic);
      npRoot.classList.toggle("theme-dynamic", isDynamic);
    }
    const vm = $("#view-musical");
    if (vm) {
      vm.classList.toggle("has-custom-bg", isCustom);
      vm.classList.toggle("theme-ytmusic", isYtMusic);
      vm.classList.toggle("theme-dynamic", isDynamic);
    }

    const curTrack = (state.queue && state.queue[state.index]) || null;
    const dynamicThumb = curTrack ? (curTrack.thumb || curTrack.art || "") : "";
    const dynamicUrl = artUrl || dynamicThumb || "";

    syncNowPlayingBackgrounds(dynamicUrl);

    const l1 = $("#app-bg-layer-1");
    const l2 = $("#app-bg-layer-2");
    if (!l1 || !l2) return;

    if (isYtMusic) {
      l1.classList.remove("active");
      l2.classList.remove("active");
      l1.style.backgroundImage = "";
      l2.style.backgroundImage = "";
      lastAppliedBgUrl = "";
      return;
    }

    const targetUrl = isCustom ? state.settings.homeBgCustomUrl : dynamicUrl;

    if (!targetUrl) {
      l1.classList.remove("active");
      l2.classList.remove("active");
      l1.style.backgroundImage = "";
      l2.style.backgroundImage = "";
      lastAppliedBgUrl = "";
      return;
    }

    lastAppliedBgUrl = targetUrl;

    const nextLayer = currentBgLayer === 1 ? l2 : l1;
    const prevLayer = currentBgLayer === 1 ? l1 : l2;

    nextLayer.style.backgroundImage = `url("${targetUrl}")`;
    nextLayer.classList.add("active");
    prevLayer.classList.remove("active");
    currentBgLayer = currentBgLayer === 1 ? 2 : 1;
  }

  function updateAppBackground(artUrl) {
    applyHomeBackground(artUrl);
  }

  // -------------------------------------------------------------
  // ajustes
  // -------------------------------------------------------------
  function applyBgBlurMenu(val) {
    const blurPx = Math.max(0, Math.min(80, Number(val) ?? 30));
    document.documentElement.style.setProperty("--bg-blur-menu", `${blurPx}px`);
    document.documentElement.style.setProperty("--bg-blur", `${blurPx}px`);
    const valEl = $("#set-bg-blur-menu-val") || $("#set-bg-blur-val");
    if (valEl) valEl.textContent = `${blurPx}px`;
    const quickVal = $("#quick-blur-val");
    if (quickVal) quickVal.textContent = `${blurPx}px`;
    const quickInput = $("#quick-bg-blur");
    if (quickInput && Number(quickInput.value) !== blurPx) quickInput.value = blurPx;
    const setInput = $("#set-bg-blur-menu") || $("#set-bg-blur");
    if (setInput && Number(setInput.value) !== blurPx) setInput.value = blurPx;
  }

  function applyBgBlurViz(val) {
    const blurPx = Math.max(0, Math.min(100, Number(val) ?? 55));
    document.documentElement.style.setProperty("--bg-blur-viz", `${blurPx}px`);
    const valEl = $("#set-bg-blur-viz-val");
    if (valEl) valEl.textContent = `${blurPx}px`;
    const setInput = $("#set-bg-blur-viz");
    if (setInput && Number(setInput.value) !== blurPx) setInput.value = blurPx;
  }

  function applyBgBlur(val) {
    applyBgBlurMenu(val);
  }

  async function loadSettings() {
    const cfg = await window.api.cfg.get();
    state.settings = { ...state.settings, ...(cfg.settings || {}) };
    state.settings.bgBlurMenu = state.settings.bgBlurMenu ?? state.settings.bgBlur ?? 30;
    state.settings.bgBlurViz = state.settings.bgBlurViz ?? 55;
    if (!state.settings.themeVersion) {
      // Primera vez iniciando con el nuevo sistema de temas: arrancar por defecto en Modo Neutro YouTube Music
      state.settings.homeBgMode = (state.settings.homeBgMode === "custom") ? "custom" : "ytmusic";
      state.settings.themeVersion = 2;
    } else {
      state.settings.homeBgMode = state.settings.homeBgMode || "ytmusic";
    }
    state.settings.homeBgCustomUrl = state.settings.homeBgCustomUrl || "";
    state.settings.homeBgCustomBlur = state.settings.homeBgCustomBlur ?? 0;
    state.settings.homeBgCustomBrightness = Math.max(75, Number(state.settings.homeBgCustomBrightness ?? 95));
    state.settings.homeBgCustomScale = Math.max(80, Math.min(200, Number(state.settings.homeBgCustomScale ?? 100)));
    state.settings.vizMode = state.settings.vizMode || "bars";
    if (state.settings.audioSensitivity == null || state.settings.audioSensitivity < 15) {
      state.settings.audioSensitivity = 85;
    }
    if (state.settings.nowPlayingView) {
      activeNowPlayingView = state.settings.nowPlayingView;
    }

    // Garantizar que el ID de Discord sea permanente y universal (funciona en cualquier PC sin fallar)
    if (!state.settings.discordClientId || state.settings.discordClientId === "1556009226789331054") {
      state.settings.discordClientId = "463097721130188830";
    }

    if (window.spectrum && window.spectrum.setSensitivity) {
      window.spectrum.setSensitivity(state.settings.audioSensitivity);
    }

    // Config por widget del visualizador musical: cargar y persistir cambios.
    if (window.vizConfig) {
      window.vizConfig.load(state.settings.vizConfig || {});
      let vizSaveT = null;
      window.vizConfig.onChange(() => {
        state.settings.vizConfig = window.vizConfig.all();
        clearTimeout(vizSaveT);
        vizSaveT = setTimeout(() => { saveSettings(); }, 400);
      });
    }

    applySettings();
    applyHomeBackground();
    applyBgBlurMenu(state.settings.bgBlurMenu);
    applyBgBlurViz(state.settings.bgBlurViz);
  }

  async function applySettings() {
    if (!document.documentElement.style.getPropertyValue("--accent")) {
      document.documentElement.style.setProperty("--accent", "#ffffff");
    }
    document.body.classList.toggle("no-miku", !state.settings.miku);
    document.body.classList.toggle("show-dividers", state.settings.seamlessBorders === false);
    document.body.classList.toggle("hide-speed-tips", state.settings.showSpeedTips === false);
    // evita que el volumen quede en un valor inaudible (bug reportado)
    const v = Math.max(0.1, state.settings.volume ?? 0.8);
    state.settings.volume = v;
    audio.volume = v;
    $("#vol-fill").style.width = `${Math.round(audio.volume * 100)}%`;
    const vf = $("#np-ov-volfill");
    if (vf) vf.style.width = `${Math.round(audio.volume * 100)}%`;
    if (npViz) npViz.setAccent(state.settings.accent);
    saveSettings();
    // Discord Rich Presence
    try {
      if (state.settings.discordEnabled && state.settings.discordClientId) {
        const r = await window.api.discord.connect(state.settings.discordClientId);
        if (r && r.ok) updateDiscordPresence();
      } else {
        await window.api.discord.disconnect();
      }
    } catch {}
  }

  async function saveSettings() {
    await window.api.cfg.set("settings", state.settings);
  }

  let _discordPresenceTimer = null;
  let _discordPauseInterval = null;
  function clearDiscordPauseInterval() {
    if (_discordPauseInterval) {
      clearInterval(_discordPauseInterval);
      _discordPauseInterval = null;
    }
  }

  // Debounce de 400ms: respeta el rate-limit de Discord RPC y evita llamadas
  // redundantes simultáneas en play/playing/seeked/cambio de pista.
  function queueDiscordPresence() {
    clearTimeout(_discordPresenceTimer);
    _discordPresenceTimer = setTimeout(() => { updateDiscordPresence(); }, 400);
  }

  function updateDiscordPresence(fromKeepAlive = false) {
    if (!state.settings.discordEnabled || !state.settings.discordClientId) return;
    const t = state.queue[state.index];
    if (!t) {
      clearDiscordPauseInterval();
      window.api.discord.clear().catch(() => {});
      return;
    }

    const tpl = (s) =>
      String(s || "")
        .replace(/\{title\}/g, t.title || "Música")
        .replace(/\{artist\}/g, t.artist || "Desconocido")
        .replace(/\{album\}/g, t.album || "");

    // Duración total en segundos con máxima precisión (audio.duration o t.duration)
    let totalSec = 0;
    if (audio && isFinite(audio.duration) && audio.duration > 1) {
      totalSec = Math.floor(audio.duration);
    } else if (t.duration) {
      totalSec = t.duration > 1000 ? Math.floor(t.duration / 1000) : Math.floor(t.duration);
    }

    const curSec = audio && isFinite(audio.currentTime) ? Math.max(0, Math.floor(audio.currentTime)) : 0;
    const isPlaying = !audio.paused && !audio.ended && (audio.currentTime > 0 || state.playing);

    // Portada en alta calidad: URL directa HTTPS de YouTube o miniatura del track
    let cover = "";
    if (state.settings.discordLargeImage && state.settings.discordLargeImage !== "logo") {
      cover = state.settings.discordLargeImage;
    } else if (t.thumb && /^https?:\/\//i.test(t.thumb) && t.thumb.length <= 256) {
      cover = t.thumb;
    } else if (t.id) {
      cover = `https://i.ytimg.com/vi/${t.id}/hqdefault.jpg`;
    }

    const albumText = t.album ? `${t.album} • ` : "";
    const largeTooltip = (albumText + (t.title || "SwiftTube")).slice(0, 128);

    const activity = {
      type: state.settings.discordActivityType != null ? Number(state.settings.discordActivityType) : 2,
      details: tpl(state.settings.discordDetails || "{title}").slice(0, 128),
      largeImageKey: cover || undefined,
      largeImageText: largeTooltip,
    };

    const artistBase = tpl(state.settings.discordState || "{artist}").slice(0, 100) || "Desconocido";

    if (isPlaying) {
      clearDiscordPauseInterval();
      activity.state = artistBase;
      activity.largeImageText = largeTooltip;

      // Barra de progreso interactiva estilo Spotify activa
      if (totalSec > 0) {
        const nowMs = Date.now();
        activity.startTimestamp = nowMs - (curSec * 1000);
        activity.endTimestamp = activity.startTimestamp + (totalSec * 1000);
      }
    } else {
      // En pausa: Discord cuenta el tiempo solo con startTimestamp/endTimestamp,
      // así que en pausa NO se envían (antes la barra seguía avanzando).
      // La posición exacta se muestra en el texto de estado.
      clearDiscordPauseInterval();
      const fmtT = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
      const pos = totalSec > 0 ? ` (${fmtT(curSec)} / ${fmtT(totalSec)})` : "";
      activity.state = `${artistBase} · Pausada${pos}`.slice(0, 128);
      activity.largeImageText = largeTooltip;
    }

    // Botón interactivo (solo el de ir a la canción en YouTube, eliminando el segundo botón)
    if (state.settings.discordButtons !== false) {
      const ytUrl = t.id ? `https://youtu.be/${t.id}` : "https://music.youtube.com";
      const btn1 = state.settings.discordBtn1Label || "▶ Escuchar canción";
      activity.buttons = [
        { label: btn1.slice(0, 32), url: ytUrl }
      ];
    }

    window.api.discord.setActivity(activity).catch(() => {});
  }
  
  // -------------------------------------------------------------
  // iconos
  // -------------------------------------------------------------
  function paintIcons() {
    $("#btn-settings").innerHTML = I("settings");
    $("#btn-account").innerHTML = I("user");
    const qb = $("#btn-quick-blur");
    if (qb) qb.innerHTML = I("blur");
    $("#search-ico").innerHTML = I("search");
    const btnNewPl = $("#btn-new-playlist");
    if (btnNewPl) btnNewPl.innerHTML = I("plus");
    $("#btn-shuffle").innerHTML = I("shuffle");
    $("#btn-prev").innerHTML = I("prev");
    $("#btn-play").innerHTML = I("play");
    $("#btn-next").innerHTML = I("next");
    $("#btn-repeat").innerHTML = I("repeat");
    $("#btn-viz").innerHTML = I("viz");
    $("#btn-viz").title = "Musical";
    $("#btn-vol").innerHTML = I("volume");
    const npClose = $("#np-close");
    if (npClose) npClose.innerHTML = I("close");
    const gClose = $("#np-global-close");
    if (gClose) gClose.innerHTML = I("close");
    $("#np-ov-shuffle").innerHTML = I("shuffle");
    $("#np-ov-prev").innerHTML = I("prev");
    $("#np-ov-play").innerHTML = I("play");
    $("#np-ov-next").innerHTML = I("next");
    $("#np-ov-repeat").innerHTML = I("repeat");
    $("#np-ov-vol").innerHTML = I("volume");
    const mbShuf = $("#musical-btn-shuffle");
    if (mbShuf) mbShuf.innerHTML = I("shuffle");
    const mbPrev = $("#musical-btn-prev");
    if (mbPrev) mbPrev.innerHTML = I("prev");
    const mbPlay = $("#musical-btn-play");
    if (mbPlay) mbPlay.innerHTML = state.playing ? I("pause") : I("play");
    const mbNext = $("#musical-btn-next");
    if (mbNext) mbNext.innerHTML = I("next");
    const mbRep = $("#musical-btn-repeat");
    if (mbRep) mbRep.innerHTML = I("repeat");
    const mbVol = $("#musical-btn-vol");
    if (mbVol) mbVol.innerHTML = I("volume");
    const lyReload = $("#ly-reload");
    if (lyReload) lyReload.innerHTML = I("reload");
    const ovDl = $("#np-ov-dl");
    if (ovDl) ovDl.innerHTML = I("download");
    const tabLyrics = $("#tab-lyrics");
    if (tabLyrics) tabLyrics.textContent = "Letra";
    const btnKaraokeToggle = $("#btn-karaoke");
    if (btnKaraokeToggle) btnKaraokeToggle.textContent = "Karaoke";
    const tabGotoMus = $("#tab-goto-musical");
    if (tabGotoMus) tabGotoMus.textContent = "Musical";
    $$(".nav-item").forEach((b) => {
      let icon = "music";
      if (b.dataset.view === "home") icon = "sparkle";
      else if (b.dataset.view === "downloads") icon = "download";
      const ico = b.querySelector(".ni-ico");
      if (ico) ico.innerHTML = I(icon);
    });
    const fsbIco = $("#fsb-ico");
    if (fsbIco) fsbIco.innerHTML = I("sparkle");
  }

  // -------------------------------------------------------------
  // cuenta de YouTube Music
  // -------------------------------------------------------------
  async function refreshAccount() {
    try {
      const st = await window.api.acc.status();
      state.loggedIn = !!st.loggedIn;
      state.accountExpired = !!st.expired;
      try { localStorage.setItem("ytm_logged_in", state.loggedIn ? "1" : "0"); } catch {}
      let changed = false;
      if (st.name && state.settings.accountName !== st.name) {
        state.settings.accountName = st.name;
        changed = true;
      }
      if (st.photo && state.settings.accountPhoto !== st.photo) {
        state.settings.accountPhoto = st.photo;
        changed = true;
      }
      if (changed && window.api.cfg && window.api.cfg.set) {
        window.api.cfg.set("settings", state.settings);
      }
    } catch {
      state.loggedIn = false;
      state.accountExpired = false;
      try { localStorage.setItem("ytm_logged_in", "0"); } catch {}
    }
    $("#btn-account").classList.toggle("on", state.loggedIn);
    $("#btn-account").title = state.loggedIn
      ? "Cuenta conectada (" + (state.settings.accountName || "Google") + ")"
      : state.accountExpired ? "Sesión caducada — reconectar" : "Conectar cuenta de YouTube Music";
    $("#btn-account").classList.toggle("warn", !state.loggedIn && state.accountExpired);

    renderAccountPill();

    if (state.currentView === "library" && typeof renderLibrary === "function") {
      renderLibrary(true);
    }
  }

  // Pill "Cuenta conectada" en la barra superior, a la izquierda del botón de cuenta.
  // Solo aparece con sesión iniciada; si no, se mantiene el botón de perfil normal.
  function renderAccountPill() {
    const actions = document.querySelector(".top-actions");
    const btnAcc = $("#btn-account");
    if (!actions || !btnAcc) return;
    let pill = $("#account-pill");
    if (state.loggedIn) {
      const name = state.settings.accountName || "Cuenta conectada";
      if (!pill) {
        pill = document.createElement("button");
        pill.id = "account-pill";
        pill.className = "account-pill";
        pill.title = "Cuenta conectada — ver perfil o gestionar";
        pill.onclick = () => $("#btn-account").click();
        actions.insertBefore(pill, btnAcc);
      }
      pill.innerHTML = `<span class="account-pill-dot"></span><span class="account-pill-name">${esc(name)}</span>`;
      if (state.settings.accountPhoto) {
        btnAcc.innerHTML = `<img src="${esc(state.settings.accountPhoto)}" style="width:26px;height:26px;border-radius:50%;object-fit:cover;display:block" alt="" onerror="this.parentElement.innerHTML = I('user')" />`;
      } else {
        btnAcc.innerHTML = I("user");
      }
    } else {
      btnAcc.innerHTML = I("user");
      if (pill) {
        pill.remove();
      }
    }
  }

  let activeModalType = null;
  let onModalCloseCallback = null;

  let modalCloseTimer = null;
  function openModal(html, modalType = null) {
    if (modalCloseTimer) {
      clearTimeout(modalCloseTimer);
      modalCloseTimer = null;
    }
    activeModalType = modalType;
    $("#acc-body").innerHTML = html;
    const m = $("#acc-modal");
    if (m) {
      m.classList.remove("closing");
      m.classList.add("open");
    }
    const closeX = $("#modal-close-x");
    if (closeX) closeX.onclick = () => closeModal();
  }
  function closeModal() {
    if (onModalCloseCallback) {
      try {
        onModalCloseCallback();
      } catch (err) {
        console.error("Error al ejecutar guardado automatico de modal:", err);
      }
      onModalCloseCallback = null;
    }
    activeModalType = null;
    const m = $("#acc-modal");
    if (!m || (!m.classList.contains("open") && !m.classList.contains("closing"))) return;
    if (modalCloseTimer) {
      clearTimeout(modalCloseTimer);
      modalCloseTimer = null;
    }
    m.classList.add("closing");
    modalCloseTimer = setTimeout(() => {
      m.classList.remove("open");
      m.classList.remove("closing");
      modalCloseTimer = null;
    }, 180);
  }

  // Modal de texto reutilizable (reemplaza prompt(), que Electron bloquea/ignora).
  // Devuelve el texto escrito o null si se cancela.
  function askText({ title = "Nuevo", placeholder = "", value = "", okLabel = "Crear", icon = "plus" } = {}) {
    return new Promise((resolve) => {
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        onModalCloseCallback = null;
        resolve(val);
        closeModal();
      };
      openModal(`
        <h2 class="modal-title" style="margin-top:0">${esc(title)}</h2>
        <input id="ask-text-input" type="text" value="${esc(value)}" placeholder="${esc(placeholder)}"
          style="width:100%;box-sizing:border-box;margin-top:6px;padding:12px 14px;border-radius:12px;
          border:1px solid rgba(255,255,255,.18);background:rgba(255,255,255,.06);color:#fff;font-size:14px;outline:none" />
        <div class="modal-row" style="margin-top:18px;justify-content:flex-end;gap:8px">
          <button class="btn-ghost" id="ask-text-cancel" style="padding:8px 18px">Cancelar</button>
          <button class="btn-primary" id="ask-text-ok" style="padding:8px 18px">${I(icon) || ""} ${esc(okLabel)}</button>
        </div>
      `);
      // Si el usuario cierra el modal por fuera, se resuelve como cancelado.
      onModalCloseCallback = () => { if (!settled) { settled = true; resolve(null); } };
      const input = $("#ask-text-input");
      const submit = () => {
        const v = (input && input.value || "").trim();
        if (!v) { if (input) input.focus(); return; }
        done(v);
      };
      if (input) {
        input.focus();
        input.onkeydown = (e) => {
          if (e.key === "Enter") { e.preventDefault(); submit(); }
          else if (e.key === "Escape") { e.preventDefault(); done(null); }
        };
      }
      $("#ask-text-ok").onclick = submit;
      $("#ask-text-cancel").onclick = () => done(null);
    });
  }

  // Modal informativo simple con estética glass (reemplaza alert()).
  function infoModal(title, message, okLabel = "Entendido") {
    openModal(`
      <h2 class="modal-title" style="margin-top:0">${esc(title)}</h2>
      <p class="muted" style="margin:6px 0 18px;line-height:1.55;white-space:pre-line">${esc(message)}</p>
      <div class="modal-row" style="justify-content:flex-end">
        <button class="btn-primary" id="info-ok" style="padding:8px 20px">${esc(okLabel)}</button>
      </div>
    `);
    const ok = $("#info-ok");
    if (ok) { ok.focus(); ok.onclick = closeModal; }
  }

  // Modal de confirmación de cierre cuando hay música sonando.
  function confirmCloseModal() {
    openModal(`
      <div class="close-confirm">
        <div class="close-confirm-icon">${I("viz") || I("play") || "♪"}</div>
        <h2 class="modal-title" style="margin:14px 0 6px;text-align:center">¿Deseas salir de SwiftTube?</h2>
        <p class="muted" style="margin:0 0 20px;text-align:center;line-height:1.55">Hay una canción reproduciéndose actualmente. Si cierras la aplicación, la música se detendrá.</p>
        <div class="modal-row" style="justify-content:center;gap:10px;flex-wrap:wrap">
          <button class="btn-primary" id="close-keep" style="padding:10px 22px">Seguir escuchando</button>
          <button class="btn-ghost" id="close-exit" style="padding:10px 22px">Cerrar aplicación</button>
        </div>
      </div>
    `, "close-confirm");
    const keep = $("#close-keep");
    const exit = $("#close-exit");
    if (keep) { keep.focus(); keep.onclick = () => closeModal(); }
    if (exit) exit.onclick = () => { try { window.api.app.confirmClose(); } catch (e) {} };
  }

  // Petición de cierre desde el proceso principal (X / Alt+F4).
  if (window.api && window.api.app && window.api.app.onCloseRequest) {
    window.api.app.onCloseRequest(() => {
      const playing = audio && !audio.paused && !audio.ended && audio.currentTime > 0;
      if (!playing) {
        try { window.api.app.confirmClose(); } catch (e) {}
      } else {
        confirmCloseModal();
      }
    });
  }

  // Cerrar modal al hacer clic en el fondo oscuro
  // (Para configuración no se cierra al hacer clic afuera para evitar perder cambios involuntariamente)
  $("#acc-modal").onclick = (e) => {
    if (e.target === $("#acc-modal")) {
      if (activeModalType === "settings") {
        return; // Solo se cierra con Escape o con clic en los botones
      }
      closeModal();
    }
  };

  function attachTopActionsEvents() {
    const btnAcc = $("#btn-account");
    if (btnAcc) {
      btnAcc.onclick = async (e) => {
        if (e) e.stopPropagation();
        if (state.loggedIn) {
          const total = state.settings.accountName ? esc(state.settings.accountName) : "Tu cuenta";
          const avatarHtml = state.settings.accountPhoto
            ? `<img src="${esc(state.settings.accountPhoto)}" style="width:48px;height:48px;border-radius:50%;object-fit:cover;" alt="" onerror="this.parentElement.innerHTML = I('user')" />`
            : I("user");
          openModal(`
            <h2 class="modal-title" style="margin-top:0">Cuenta de YouTube Music</h2>
            <div class="acc-user">
              <div class="acc-avatar">${avatarHtml}</div>
              <div>
                <div class="acc-status">${total}</div>
                <div class="acc-sub acc-ok">Conectada a YouTube Music</div>
              </div>
            </div>
            <p>Ya puedes ver tus playlists reales en la barra lateral y en <b>Mi música</b>.</p>
            <div class="modal-row" style="margin-top:20px;justify-content:space-between">
              <button class="btn-ghost" id="acc-close">Cerrar</button>
              <div style="display:flex;gap:8px">
                <button class="btn-ghost" id="acc-again">${I("refresh")} Cambiar cuenta</button>
                <button class="btn-ghost danger" id="acc-logout" style="color:#ff6b6b;border-color:rgba(255,107,107,.3)">${I("logout")} Desconectar</button>
              </div>
            </div>`);
          $("#acc-close").onclick = closeModal;
          $("#acc-logout").onclick = async () => {
            await window.api.acc.logout();
            await refreshAccount();
            closeModal();
            setView("library");
          };
          $("#acc-again").onclick = () => loginForm();
          return;
        }
        loginForm();
      };
    }

    const btnSet = $("#btn-settings");
    if (btnSet) {
      btnSet.onclick = (e) => {
        if (e) e.stopPropagation();
        openSettings();
      };
    }
  }

  attachTopActionsEvents();

  function loginForm() {
    const alreadyLoggedIn = state.loggedIn;
    const expired = state.accountExpired;
    const currentName = state.settings.accountName || "Usuario";

    openModal(`
      <h2 class="modal-title" style="margin-top:0">Conectar cuenta de YouTube Music</h2>
      <p class="muted" style="margin:-6px 0 16px">Inicio de sesión oficial de Google. Funciona en cualquier PC, sin "navegador no seguro".</p>

      <!-- Opción Principal: OAuth 2.0 Device Flow Oficial -->
      <div style="background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.18);border-radius:14px;padding:18px">
        <div style="font-weight:700;font-size:14px;color:#fff;display:flex;align-items:center;gap:8px;margin-bottom:6px">
          ${I("user")} Iniciar sesión directamente con Google
          <span style="background:rgba(255,255,255,0.16);color:#ffffff;border:1px solid rgba(255,255,255,0.3);font-size:10px;padding:2px 8px;border-radius:10px;font-weight:700">Recomendado</span>
        </div>
        <small style="display:block;color:#a0a6a8;font-size:12px;margin-bottom:14px;line-height:1.5">
          Al pulsar, se abrirá <b>google.com/device</b> en tu navegador y verás un código corto aquí abajo.
          Escribe el código en Google, autoriza a SwiftTube y tu cuenta quedará conectada para siempre.
        </small>
        <button class="btn-primary" id="lg-start" type="button" style="width:100%;justify-content:center;padding:12px 16px;font-size:13.5px">
          ${I("play")} Iniciar sesión con Google
        </button>
      </div>

      <!-- Zona del código OAuth (oculta hasta que Google lo entrega) -->
      <div id="lg-code-box" style="display:none;margin-top:16px;background:rgba(0,0,0,0.32);border:1px solid rgba(255,255,255,0.14);border-radius:14px;padding:18px;text-align:center">
        <div style="font-size:12px;color:#a0a6a8;margin-bottom:8px">Escribe este código en Google:</div>
        <div id="lg-code" style="font-size:30px;font-weight:800;letter-spacing:5px;color:#fff;font-family:monospace;user-select:all">— — — —</div>
        <div style="display:flex;gap:8px;justify-content:center;margin-top:14px;flex-wrap:wrap">
          <button class="btn-ghost" id="lg-copy" type="button" style="font-size:12px;padding:8px 16px">Copiar código</button>
          <button class="btn-primary" id="lg-open" type="button" style="font-size:12px;padding:8px 16px">Abrir google.com/device</button>
        </div>
      </div>

      <div id="lg-note" class="modal-note" style="min-height:16px;margin-top:14px"></div>

      <!-- Métodos alternativos / avanzados -->
      <details style="margin-top:16px">
        <summary style="font-size:12px;color:rgba(255,255,255,0.7);cursor:pointer;user-select:none;padding:4px 0;font-weight:600">
          Opciones secundarias (buscar en navegador o pegar cabeceras)
        </summary>
        <div style="margin-top:10px;padding:14px;background:rgba(0,0,0,0.3);border:1px solid rgba(255,255,255,0.1);border-radius:12px;display:flex;flex-direction:column;gap:12px">
          <div>
            <div style="font-size:12px;font-weight:700;color:#fff;margin-bottom:4px">Buscar cuentas en tus navegadores (Firefox)</div>
            <small style="display:block;color:#a0a6a8;font-size:11px;margin-bottom:8px">
              Lee las cookies de sesión si usas Firefox o navegadores basados en él.
            </small>
            <button class="btn-ghost" id="lg-capture" type="button" style="font-size:11.5px;padding:6px 14px">
              ${I("refresh")} Buscar cuentas en navegadores
            </button>
          </div>
          <div id="lg-accounts-container" style="display:none;margin-top:8px">
            <div style="font-size:12px;font-weight:700;margin-bottom:8px;color:#d6dbdd">Selecciona tu cuenta:</div>
            <div id="lg-accounts-list" style="display:flex;flex-direction:column;gap:8px"></div>
          </div>
          <div>
            <div style="font-size:12px;font-weight:700;color:#fff;margin-bottom:4px">Pegar cabeceras manualmente (cURL / Request Headers)</div>
            <textarea id="lg-headers-input" placeholder="Pega aquí Request Headers o cookies copiadas de Chrome..." style="width:100%;height:65px;background:#14171f;color:#fff;border:1px solid rgba(255,255,255,0.16);border-radius:8px;padding:8px 10px;font-size:11px;font-family:monospace;resize:vertical;outline:none"></textarea>
            <button class="btn-ghost" id="lg-connect-headers" type="button" style="font-size:11.5px;padding:6px 14px;margin-top:6px">
              Conectar con estas cabeceras
            </button>
          </div>
        </div>
      </details>

      ${alreadyLoggedIn ? `
        <div style="margin-top:14px;padding:12px;background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.14);border-radius:10px">
          <div style="font-size:12.5px;color:#ffffff">Conectado actualmente como: <b>${esc(currentName)}</b></div>
        </div>` : ""}

      ${!alreadyLoggedIn && expired ? `
        <div style="margin-top:14px;padding:12px;background:rgba(251,191,36,.12);border:1px solid rgba(251,191,36,.35);border-radius:10px">
          <div style="font-size:12.5px;color:#ffbf24">Sesión caducada. Inicia sesión nuevamente para reconectar.</div>
        </div>` : ""}

      <div class="modal-row" style="margin-top:18px;justify-content:flex-end">
        <button class="btn-ghost" id="lg-cancel" style="padding:8px 20px">Cerrar</button>
      </div>
    `);

    const note = $("#lg-note");
    let unsub = null;
    let verificationUrl = "https://www.google.com/device";

    const cleanup = () => {
      try { window.api.acc.oauthCancel(); } catch {}
      if (unsub) { try { unsub(); } catch {} unsub = null; }
    };
    onModalCloseCallback = cleanup;
    $("#lg-cancel").onclick = closeModal;

    const copyText = (txt) => {
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(txt);
          return true;
        }
      } catch {}
      try {
        const ta = document.createElement("textarea");
        ta.value = txt;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
        return true;
      } catch {
        return false;
      }
    };

    unsub = window.api.acc.onOauthStatus(async (data) => {
      if (!data) return;
      const s = data.state;
      if (s === "authorized") {
        note.textContent = "¡Conectado con éxito! Cargando tu biblioteca...";
        note.className = "modal-note acc-ok";
        await refreshAccount();
        setTimeout(async () => {
          closeModal();
          await syncCloudPlaylistsInBackground();
          renderPlaylists(true);
        }, 800);
      } else if (s === "partial" || s.state === "partial") {
        note.textContent = "Google no te dio permiso para YouTube. Pulsa \\\"Iniciar sesión con Google\\\" de nuevo y marca todas las casillas antes de continuar.";
        note.className = "modal-note acc-err";
        $("#lg-start").disabled = false;
        $("#lg-start").textContent = "Reintentar inicio de sesión";
      } else if (s === "denied") {
        note.textContent = "Acceso denegado en Google. Inténtalo de nuevo.";
        note.className = "modal-note acc-err";
        $("#lg-start").disabled = false;
        $("#lg-start").textContent = "Reintentar inicio de sesión";
      } else if (s === "expired") {
        note.textContent = "El código caducó. Pulsa reintentar para generar uno nuevo.";
        note.className = "modal-note acc-err";
        $("#lg-start").disabled = false;
        $("#lg-start").textContent = "Generar nuevo código";
      } else if (s === "error") {
        note.textContent = "Error: " + (data.error || "desconocido");
        note.className = "modal-note acc-err";
        $("#lg-start").disabled = false;
      }
    });

    $("#lg-start").onclick = async () => {
      const startBtn = $("#lg-start");
      startBtn.disabled = true;
      note.textContent = "Contactando con Google...";
      note.className = "modal-note";
      try {
        const res = await window.api.acc.oauthStart();
        if (!res || !res.ok) {
          note.textContent = (res && res.error) ? res.error : "No se pudo iniciar el inicio de sesión.";
          note.className = "modal-note acc-err";
          startBtn.disabled = false;
          return;
        }
        verificationUrl = res.verification_url || verificationUrl;
        $("#lg-code").textContent = res.user_code || "————";
        $("#lg-code-box").style.display = "block";
        startBtn.textContent = "Esperando autorización en Google...";
        note.textContent = "Se abrió tu navegador. Escribe el código y autoriza a SwiftTube.";
        note.className = "modal-note";

        $("#lg-copy").onclick = () => {
          if (copyText(res.user_code || "")) {
            $("#lg-copy").textContent = "¡Copiado!";
            setTimeout(() => { const b = $("#lg-copy"); if (b) b.textContent = "Copiar código"; }, 1500);
          }
        };
        $("#lg-open").onclick = () => { try { window.open(verificationUrl, "_blank"); } catch {} };
      } catch (e) {
        note.textContent = String(e.message || e);
        note.className = "modal-note acc-err";
        startBtn.disabled = false;
      }
    };

    const headersInput = $("#lg-headers-input");
    const connectHeadersBtn = $("#lg-connect-headers");
    if (connectHeadersBtn && headersInput) {
      connectHeadersBtn.onclick = async () => {
        const val = headersInput.value.trim();
        const note = $("#lg-note");
        if (!val) {
          note.textContent = "Por favor, pega las cabeceras de petición (Request Headers) o cURL copiado de Chrome.";
          note.className = "modal-note acc-err";
          return;
        }
        note.textContent = "Conectando cuenta con cabeceras de Chrome...";
        note.className = "modal-note";
        connectHeadersBtn.disabled = true;
        try {
          const res = await window.api.acc.login(val);
          if (res && res.ok) {
            await refreshAccount();
            note.textContent = `¡Conectado exitosamente${res.name ? ' como ' + res.name : ''}!`;
            note.className = "modal-note acc-ok";
            setTimeout(() => { closeModal(); setView("library"); renderPlaylists(); }, 800);
            return;
          }
          note.textContent = (res && res.error) ? res.error : "Error al conectar con las cabeceras.";
          note.className = "modal-note acc-err";
        } catch (err) {
          note.textContent = String(err.message || err);
          note.className = "modal-note acc-err";
        } finally {
          connectHeadersBtn.disabled = false;
        }
      };
    }

    // Conecta una cuenta ya localizada por acc:listAllAccounts, yendo
    // SIEMPRE a su navegador+perfil+authuser exactos (nunca "el primero
    // que haya"), para no terminar conectando una cuenta que no querías.
    const doConnectExact = async (acc) => {
      const note = $("#lg-note");
      note.textContent = `Conectando con ${acc.name || 'cuenta'} (${acc.jarLabel || acc.browser || ''})...`;
      note.className = "modal-note";
      try {
        const res = await window.api.acc.connectAccount({ authuser: acc.authuser, browser: acc.browser, profile: acc.profile });
        await refreshAccount();
        if (state.loggedIn) {
          note.textContent = `¡Conectado exitosamente como ${state.settings.accountName || acc.name || ''}!`;
          note.className = "modal-note acc-ok";
          setTimeout(() => { closeModal(); setView("library"); renderPlaylists(); }, 800);
          return true;
        }
        note.textContent = (res && res.error) ? res.error : "Error al conectar la cuenta.";
        note.className = "modal-note acc-err";
      } catch (e) {
        note.textContent = String(e.message || e);
        note.className = "modal-note acc-err";
      }
      return false;
    };

    function renderAccountRow(acc, onClick) {
      const row = document.createElement("button");
      row.className = "btn-ghost";
      row.style.cssText = "display:flex;align-items:center;justify-content:space-between;padding:12px 14px;border:1px solid rgba(255,255,255,.18);border-radius:10px;background:rgba(255,255,255,.05);text-align:left;cursor:pointer;transition:all .15s ease;width:100%";
      const sub = acc.email || acc.handle || `${acc.jarLabel || acc.browser} · authuser ${acc.authuser}`;
      row.innerHTML = `
        <div style="display:flex;align-items:center;gap:12px">
          <div style="width:34px;height:34px;border-radius:50%;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.24);display:grid;place-items:center;color:#ffffff">${I("user")}</div>
          <div>
            <div style="font-weight:700;font-size:13.5px;color:#fff">${esc(acc.name || 'Sin nombre')}</div>
            <div style="font-size:11.5px;color:#8e9297">${esc(sub)}</div>
          </div>
        </div>
        <span class="btn-primary" style="font-size:11.5px;padding:6px 14px;pointer-events:none">Conectar</span>
      `;
      row.onmouseenter = () => { row.style.background = "rgba(255,255,255,.12)"; row.style.borderColor = "var(--accent)"; };
      row.onmouseleave = () => { row.style.background = "rgba(255,255,255,.05)"; row.style.borderColor = "rgba(255,255,255,.18)"; };
      row.onclick = onClick;
      return row;
    }

    // Escanea TODOS los navegadores soportados (Firefox siempre; Chrome/Edge
    // viejos también; Chrome/Edge 127+ con App-Bound Encryption se reportan
    // aparte, nunca se intenta saltar esa protección) y muestra TODAS las
    // cuentas encontradas para elegir cuál usar.
    $("#lg-capture").onclick = async () => {
      const note = $("#lg-note");
      const btn = $("#lg-capture");
      const accContainer = $("#lg-accounts-container");
      const accList = $("#lg-accounts-list");
      btn.disabled = true;
      accContainer.style.display = "none";
      accList.innerHTML = "";
      note.textContent = "Buscando cuentas activas en tus navegadores...";
      note.className = "modal-note";

      try {
        const res = await window.api.acc.listAllAccounts();
        if (res && res.ok && Array.isArray(res.accounts) && res.accounts.length > 0) {
          if (res.accounts.length === 1) {
            await doConnectExact(res.accounts[0]);
            btn.disabled = false;
            return;
          }
          const browserCount = new Set(res.accounts.map((a) => a.browser)).size;
          note.textContent = `Se encontraron ${res.accounts.length} cuenta${res.accounts.length === 1 ? '' : 's'} en ${browserCount} navegador(es). Selecciona la que deseas usar:`;
          accContainer.style.display = "block";
          res.accounts.forEach((acc) => {
            accList.appendChild(renderAccountRow(acc, async () => {
              btn.disabled = true;
              await doConnectExact(acc);
              btn.disabled = false;
            }));
          });
          btn.disabled = false;
          return;
        }

        let errMsg = (res && res.error)
          ? res.error
          : "No se encontraron cuentas activas. Inicia sesión en music.youtube.com en tu navegador y vuelve a presionar 'Buscar cuentas'.";
        if (res && res.blockedV20 && res.blockedV20.length) {
          note.className = "modal-note acc-err";
        }
        note.textContent = errMsg;
        note.className = note.className || "modal-note acc-err";
      } catch (e) {
        note.textContent = String(e.message || e);
        note.className = "modal-note acc-err";
      }
      btn.disabled = false;
    };
  }
  // -------------------------------------------------------------
  // playlists y caché ultra-rápida
  // -------------------------------------------------------------
  let cachedCloudPls = null;

  async function getCloudPlaylistsFast() {
    if (cachedCloudPls && cachedCloudPls.length) return cachedCloudPls;
    try {
      const stored = await window.api.cfg.get("cachedCloudPlaylists");
      if (Array.isArray(stored) && stored.length) {
        cachedCloudPls = stored;
        return stored;
      }
    } catch {}
    return [];
  }

  let syncingCloud = false;
  async function syncCloudPlaylistsInBackground() {
    if (syncingCloud || !state.loggedIn) return;
    syncingCloud = true;
    try {
      const acc = await window.api.acc.playlists();
      if (acc && Array.isArray(acc.playlists)) {
        cachedCloudPls = acc.playlists;
        await window.api.cfg.set("cachedCloudPlaylists", acc.playlists);
        // actualiza sin parpadeo si el usuario está en biblioteca o barra lateral
        renderPlaylists(true);
        if (state.currentView === "library") renderLibrary(true);
      }
    } catch (e) {
      if (/caducado|caduc|expired/i.test(String(e.message || e))) {
        state.loggedIn = false;
        $("#btn-account").classList.remove("on");
      }
    } finally {
      syncingCloud = false;
    }
  }

  let renderPlToken = 0;
  async function renderPlaylists(fromSync = false) {
    const myToken = ++renderPlToken;
    const pls = (await window.api.lib.list()) || [];
    const cloudPls = await getCloudPlaylistsFast();

    if (myToken !== renderPlToken) return;

    const box = $("#playlists");
    if (!box) return;
    box.innerHTML = "";

    const seenIds = new Set();
    const seenNames = new Set();

    cloudPls.forEach((p) => {
      if (!p) return;
      const idKey = (p.id || "").trim().toLowerCase();
      const nameKey = (p.name || "").trim().toLowerCase();
      if ((idKey && seenIds.has(idKey)) || (nameKey && seenNames.has(nameKey))) return;
      if (idKey) seenIds.add(idKey);
      if (nameKey) seenNames.add(nameKey);

      const el = document.createElement("div");
      el.className = "pl-item cloud";
      el.innerHTML = `
        <img src="${p.thumb ? esc(p.thumb) : ALBUM_PLACEHOLDER}" onerror="if(!this.dataset.retry&&'${p.thumb ? esc(p.thumb) : ''}'){this.dataset.retry='1';setTimeout(()=>{this.src='${esc(p.thumb)}'},600)}else{this.src='${ALBUM_PLACEHOLDER}'}" alt="">
        <span class="pl-name">${esc(p.name)}</span>`;
      el.onclick = () => openCloudPlaylist(p);
      box.appendChild(el);
    });

    pls.forEach((p) => {
      if (!p) return;
      const idKey = (p.id || "").trim().toLowerCase();
      const nameKey = (p.name || "").trim().toLowerCase();
      if ((idKey && seenIds.has(idKey)) || (nameKey && seenNames.has(nameKey))) return;
      if (idKey) seenIds.add(idKey);
      if (nameKey) seenNames.add(nameKey);

      const el = document.createElement("div");
      el.className = "pl-item" + (state.currentPlaylist === p.id ? " active" : "");
      el.innerHTML = `
        <img src="${p.thumb ? esc(p.thumb) : ALBUM_PLACEHOLDER}" onerror="if(!this.dataset.retry&&'${p.thumb ? esc(p.thumb) : ''}'){this.dataset.retry='1';setTimeout(()=>{this.src='${esc(p.thumb)}'},600)}else{this.src='${ALBUM_PLACEHOLDER}'}" alt="">
        <span class="pl-name">${esc(p.name)}</span>`;
      el.onclick = () => openPlaylist(p.id);
      box.appendChild(el);
    });

    const btnOpenYtmHome = $("#btn-open-ytm-home");
    if (btnOpenYtmHome) {
      btnOpenYtmHome.onclick = () => openExternalUrl("https://music.youtube.com");
    }

    if (!fromSync && state.loggedIn) {
      syncCloudPlaylistsInBackground();
    }
  }

  // --- registro de estadísticas de reproducciones locales ---
  async function recordPlay(track) {
    if (!track || !track.id) return;
    try {
      const stats = (await window.api.cfg.get("trackStats")) || {};
      const existing = stats[track.id] || {
        id: track.id,
        title: track.title,
        artist: track.artist,
        thumb: track.thumb,
        duration: track.duration,
        plays: 0,
      };
      existing.plays = (existing.plays || 0) + 1;
      existing.lastPlayed = Date.now();
      if (track.title) existing.title = track.title;
      if (track.artist) existing.artist = track.artist;
      if (track.thumb) existing.thumb = track.thumb;
      if (track.duration) existing.duration = track.duration;
      stats[track.id] = existing;
      await window.api.cfg.set("trackStats", stats);
    } catch (e) {
      console.warn("recordPlay error", e);
    }
  }

  // --- vista "Top música": Top canciones más escuchadas (en columna) ---
  async function renderHome() {
    const body = $("#home-body") || $("#view-home");
    if (!body) return;
    body.innerHTML = `<h1 class="view-title">Top música</h1><p class="muted">Cargando canciones…</p>`;

    let topTracks = [];
    let isFallback = false;

    try {
      const statsObj = (await window.api.cfg.get("trackStats")) || {};
      topTracks = Object.values(statsObj)
        .filter((t) => t && t.id && t.title)
        .sort((a, b) => ((b.plays || 0) - (a.plays || 0)) || ((b.lastPlayed || 0) - (a.lastPlayed || 0)));
    } catch (e) {}

    // Si aún no hay reproducciones registradas, muestra las canciones de la última sesión / playlist
    if (!topTracks.length) {
      try {
        const last = await window.api.cfg.get("lastPlayback");
        if (last && Array.isArray(last.queue) && last.queue.length) {
          topTracks = last.queue.slice();
          isFallback = true;
        } else if (Array.isArray(state.queue) && state.queue.length) {
          topTracks = state.queue.slice();
          isFallback = true;
        }
      } catch (e) {}
    }

    if (!topTracks.length) {
      body.innerHTML = `
        <h1 class="view-title">Top música</h1>
        <div style="margin-top:40px;text-align:center;color:var(--muted);max-width:440px;margin-left:auto;margin-right:auto">
          <div style="font-size:36px;margin-bottom:12px;opacity:.7">${I("sparkle")}</div>
          <div style="font-size:16px;font-weight:700;color:#fff;margin-bottom:6px">Tus canciones más escuchadas</div>
          <p style="font-size:13px;line-height:1.6">Aquí aparecerán automáticamente los temas que más reproduzcas en la aplicación. Comienza reproduciendo música desde el buscador o tus playlists.</p>
        </div>`;
      return;
    }

    const title = isFallback ? "Últimas canciones reproducidas" : "Top canciones más escuchadas";
    const subtitle = isFallback
      ? `${topTracks.length} canción${topTracks.length === 1 ? "" : "es"} de tu última sesión`
      : `${topTracks.length} tema${topTracks.length === 1 ? "" : "s"} más reproducido${topTracks.length === 1 ? "" : "s"} en la aplicación`;
    const heroSlides = topTracks.slice(0, 6);

    body.innerHTML = `
      <h1 class="view-title">${esc(title)}</h1>
      <p class="muted" style="margin-top:-10px;margin-bottom:14px">${esc(subtitle)}</p>
      <section class="home-hero glass-card" id="home-hero" aria-label="Destacados">
        <div class="home-hero-art">
          <div class="home-hero-glow"></div>
          <img id="home-hero-img" src="${ALBUM_PLACEHOLDER}" alt="" />
        </div>
        <div class="home-hero-copy">
          <span class="home-hero-eyebrow">${isFallback ? "Recién escuchado" : "Tu favorito del momento"}</span>
          <h2 class="home-hero-title" id="home-hero-title"></h2>
          <p class="home-hero-artist" id="home-hero-artist"></p>
          <button class="home-hero-play" id="home-hero-play">${I("play")} <span>Reproducir</span></button>
        </div>
        <div class="home-hero-dots" id="home-hero-dots" aria-label="Elegir destacado">
          ${heroSlides.map((_, i) => `<button class="hero-dot${i === 0 ? " active" : ""}" data-i="${i}" aria-label="Destacado ${i + 1}"></button>`).join("")}
        </div>
      </section>
      <div class="pl-toolbar">
        <button class="icon-btn" id="home-play" title="Reproducir todo">${I("play")}</button>
        <button class="icon-btn" id="home-shuffle" title="Aleatorio">${I("shuffle")}</button>
      </div>
      <div class="tracks" id="home-tracks"></div>`;

    let heroIndex = 0;
    const heroImg = $("#home-hero-img");
    const heroGlow = $(".home-hero-glow");
    const heroTitle = $("#home-hero-title");
    const heroArtist = $("#home-hero-artist");
    const showHero = (i) => {
      if (!heroSlides.length) return;
      heroIndex = (i + heroSlides.length) % heroSlides.length;
      const t = heroSlides[heroIndex];
      const art = hiresChain(t.thumb, t.id)[0] || ALBUM_PLACEHOLDER;
      heroImg.onerror = () => { heroImg.onerror = null; heroImg.src = ALBUM_PLACEHOLDER; };
      heroImg.src = art;
      heroImg.alt = t.title || "";
      if (heroGlow) heroGlow.style.backgroundImage = `url("${art}")`;
      heroTitle.textContent = t.title || "Sin título";
      heroArtist.textContent = t.artist || "";
      $$(".hero-dot").forEach((dot, j) => {
        dot.classList.toggle("active", j === heroIndex);
        dot.setAttribute("aria-current", j === heroIndex ? "true" : "false");
      });
    };
    showHero(0);
    $$(".hero-dot").forEach((dot) => {
      dot.onclick = () => showHero(parseInt(dot.dataset.i, 10) || 0);
    });
    const heroPlay = $("#home-hero-play");
    if (heroPlay) {
      heroPlay.onclick = () => {
        state.queue = topTracks.slice();
        state.shuffle = false;
        syncToggleIcons();
        state.index = heroIndex;
        playCurrent();
      };
    }

    const box = $("#home-tracks");
    topTracks.forEach((t, i) => {
      box.appendChild(trackRow(t, i, false, topTracks, {
        rank: i + 1,
        plays: isFallback ? null : (t.plays || 1),
      }));
    });

    const playBtn = $("#home-play");
    if (playBtn) {
      playBtn.onclick = () => {
        state.queue = topTracks.slice();
        state.shuffle = false;
        syncToggleIcons();
        state.index = 0;
        playCurrent();
      };
    }

    const shBtn = $("#home-shuffle");
    if (shBtn) {
      shBtn.onclick = () => {
        state.queue = topTracks.slice();
        shufflePlay();
      };
    }
  }

  // --- vista "Mi música": Tus Playlists (locales y de YouTube Music) ---
  async function renderLibrary(fromSync = false) {
    const grid = $("#library-grid");
    const msg = $("#library-msg");
    if (!grid) return;

    const cloudPls = await getCloudPlaylistsFast();
    const localPls = (await window.api.lib.list()) || [];

    const seenIds = new Set();
    const seenNames = new Set();
    const all = [];

    cloudPls.forEach((p) => {
      if (!p) return;
      const idKey = (p.id || "").trim().toLowerCase();
      const nameKey = (p.name || "").trim().toLowerCase();
      if ((idKey && seenIds.has(idKey)) || (nameKey && seenNames.has(nameKey))) return;
      if (idKey) seenIds.add(idKey);
      if (nameKey) seenNames.add(nameKey);
      all.push({ ...p, isCloud: true });
    });

    localPls.forEach((p) => {
      if (!p) return;
      const idKey = (p.id || "").trim().toLowerCase();
      const nameKey = (p.name || "").trim().toLowerCase();
      if ((idKey && seenIds.has(idKey)) || (nameKey && seenNames.has(nameKey))) return;
      if (idKey) seenIds.add(idKey);
      if (nameKey) seenNames.add(nameKey);
      all.push({ ...p, isCloud: false });
    });

    grid.innerHTML = "";

    if (!all.length) {
      if (msg) msg.textContent = "";
      const emptyCard = document.createElement("div");
      emptyCard.className = "library-empty-state";
      emptyCard.innerHTML = `
        <div class="empty-state-art">
          <div class="empty-disk-glow"></div>
          <div class="empty-disk-icon">
            <img src="assets/icon.png" width="52" height="52" style="border-radius:12px;display:block;box-shadow:0 0 16px rgba(255,255,255,0.2)" alt="SwiftTube" />
          </div>
        </div>
        <h3 class="empty-state-title">Bienvenido a tu Colección Musical</h3>
        <p class="empty-state-desc">
          ${state.loggedIn
            ? "No tienes playlists en tu cuenta. Crea tus playlists en la app o web de YouTube y aparecerán aquí automáticamente para reproducir y añadir canciones."
            : "Inicia sesión con tu cuenta de YouTube Music para sincronizar todas tus playlists y canciones favoritas."}
        </p>
        <div class="empty-state-actions">
          ${!state.loggedIn ? `<button class="btn-primary" id="btn-empty-connect">${I("user")} Iniciar sesión / Conectar cuenta</button>` : ""}
          <button class="btn-ghost" id="btn-empty-search">${I("search")} Buscar Canciones</button>
        </div>
      `;
      grid.appendChild(emptyCard);

      const btnConn = emptyCard.querySelector("#btn-empty-connect");
      if (btnConn) btnConn.onclick = () => $("#btn-account").click();
      const btnSrch = emptyCard.querySelector("#btn-empty-search");
      if (btnSrch) {
        btnSrch.onclick = () => {
          const inp = $("#search");
          if (inp) { inp.focus(); inp.select(); }
        };
      }
    } else {
      if (msg) {
        const count = `${all.length} playlist${all.length === 1 ? "" : "s"}`;
        if (state.loggedIn) {
          // La etiqueta "Cuenta conectada" ahora vive en la barra superior (pill).
          msg.textContent = count;
        } else if (state.accountExpired) {
          msg.innerHTML = `${all.length} playlist${all.length === 1 ? "" : "s"} <a href="#" id="link-library-connect" class="library-connect-link warn" title="La sesión de Google/YouTube Music ha expirado">· Sesión caducada (reconectar)</a>`;
          const connLink = msg.querySelector("#link-library-connect");
          if (connLink) {
            connLink.onclick = (e) => {
              e.preventDefault();
              $("#btn-account").click();
            };
          }
        } else {
          msg.innerHTML = `${all.length} playlist${all.length === 1 ? "" : "s"} <a href="#" id="link-library-connect" class="library-connect-link">· Iniciar sesión / Conectar cuenta</a>`;
          const connLink = msg.querySelector("#link-library-connect");
          if (connLink) {
            connLink.onclick = (e) => {
              e.preventDefault();
              $("#btn-account").click();
            };
          }
        }
      }

      all.forEach((p) => {
        const c = document.createElement("div");
        c.className = "card";
        c.innerHTML = `
          <img class="card-art" src="${p.thumb ? esc(p.thumb) : ALBUM_PLACEHOLDER}" onerror="if(!this.dataset.retry&&'${p.thumb ? esc(p.thumb) : ''}'){this.dataset.retry='1';setTimeout(()=>{this.src='${esc(p.thumb)}'},600)}else{this.src='${ALBUM_PLACEHOLDER}'}" alt="">
          <div class="card-title">${esc(p.name)}</div>
          <div class="card-sub">${p.count ? p.count + " canciones" : (p.isCloud ? "YouTube Music" : "Playlist local")}</div>`;
        c.onclick = () => (p.isCloud ? openCloudPlaylist(p) : openPlaylist(p.id));
        grid.appendChild(c);
      });
    }

    const btnOpenYtmHome = $("#btn-open-ytm-home");
    if (btnOpenYtmHome) {
      btnOpenYtmHome.onclick = () => openExternalUrl("https://music.youtube.com");
    }

    if (!fromSync && state.loggedIn) {
      syncCloudPlaylistsInBackground();
    }
  }

  // --- vista "Descargas": Canciones guardadas para 0ms y offline ---
  async function renderDownloadsView() {
    const body = $("#downloads-body");
    if (!body) return;
    body.innerHTML = `
      <h1 class="view-title">Descargas</h1>
      <p class="muted">Cargando canciones descargadas…</p>`;

    try {
      const list = (await window.api.dl.list()) || [];
      const totalBytes = list.reduce((acc, x) => acc + (x.size || 0), 0);
      const totalMB = (totalBytes / (1024 * 1024)).toFixed(1);

      if (!list.length) {
        body.innerHTML = `
          <h1 class="view-title">Canciones descargadas</h1>
          <div class="fast-speed-banner">
            <span class="fsb-icon">${I("sparkle")}</span>
            <div class="fsb-content">
              <div class="fsb-title">⚡ Modo rápido: Reproducción instantánea (0ms)</div>
              <div class="fsb-desc">Para evitar pausas de carga, cortes o esperas de conexión, <strong>descarga tus playlists o canciones primero</strong>. Se guardan en máxima calidad (Opus/AAC) y suenan al instante.</div>
            </div>
          </div>
          <div style="margin-top:40px;text-align:center;color:var(--muted);max-width:440px;margin-left:auto;margin-right:auto">
            <div style="font-size:36px;margin-bottom:12px;opacity:.7">${I("download")}</div>
            <div style="font-size:16px;font-weight:700;color:#fff;margin-bottom:6px">No tienes canciones descargadas todavía</div>
            <p style="font-size:13px;line-height:1.6">
              Descarga canciones individuales o playlists completas con el icono de descarga. Se guardarán en tu equipo en calidad nativa Opus/AAC para reproducirse en 0ms sin esperas ni pausas de buffer.
            </p>
          </div>`;
        return;
      }

      body.innerHTML = `
        <div class="pl-header">
          <h1 class="view-title" style="margin-bottom:4px">Canciones descargadas</h1>
          <div class="pl-stats-sub">
            <span>${list.length} canción${list.length === 1 ? "" : "es"}</span>
            <span>·</span>
            <span style="color:#ffffff;font-weight:600">${totalMB} MB en tu equipo</span>
            <span>·</span>
            <span style="color:rgba(255,255,255,0.75)">✓ Reproducción a 0ms activa</span>
          </div>
        </div>
        <div class="fast-speed-banner">
          <span class="fsb-icon">${I("sparkle")}</span>
          <div class="fsb-content">
            <div class="fsb-title">⚡ Máxima calidad acústica (Opus / AAC) a 0ms</div>
            <div class="fsb-desc">Estas canciones están guardadas en tu equipo. Se reproducen instantáneamente sin pausas de carga, sin cortes de conexión y sin consumir datos de red.</div>
          </div>
        </div>
        <div class="pl-toolbar">
          <button class="icon-btn" id="dl-play" title="Reproducir todo">${I("play")}</button>
          <button class="icon-btn" id="dl-shuffle" title="Aleatorio">${I("shuffle")}</button>
          <button class="icon-btn" id="dl-clear-all" title="Eliminar todas las descargas" style="margin-left:auto;color:#ff6b6b">${I("trash")}</button>
        </div>
        <div class="tracks" id="dl-tracks"></div>`;

      const box = $("#dl-tracks");
      list.forEach((t, i) => {
        box.appendChild(trackRow(t, i, false, list));
      });

      const playBtn = $("#dl-play");
      if (playBtn) {
        playBtn.onclick = () => {
          state.queue = list.slice();
          state.shuffle = false;
          syncToggleIcons();
          state.index = 0;
          playCurrent();
        };
      }

      const shBtn = $("#dl-shuffle");
      if (shBtn) {
        shBtn.onclick = () => {
          state.queue = list.slice();
          shufflePlay();
        };
      }

      const clearBtn = $("#dl-clear-all");
      if (clearBtn) {
        clearBtn.onclick = async () => {
          if (confirm("¿Estás seguro de que deseas eliminar todas las descargas locales para liberar espacio en disco?")) {
            await window.api.dl.clearAll();
            state.downloadedIds = {};
            updateNavDlCount();
            renderDownloadsView();
          }
        };
      }
    } catch (err) {
      body.innerHTML = `<h1 class="view-title">Descargas</h1><p class="muted">Error al cargar descargas: ${esc(err.message || err)}</p>`;
    }
  }

  async function openCloudPlaylist(p) {
    state.currentPlaylist = p.id;
    setView("playlist");
    const host = $("#view-dyn");

    let cached = null;
    try {
      cached = await window.api.cfg.get("pl_cache_" + p.id);
    } catch {}

    // Si no está en caché explícito pero coincide con la playlist descargada o mix
    if ((!cached || !cached.tracks || !cached.tracks.length) && (p.name === "mix" || p.id === "PLfDgVS6xvI4o5jEeL8AW0x6c8oY5CFRKB")) {
      try {
        const dlList = (await window.api.dl.list()) || [];
        if (dlList.length > 0) {
          cached = {
            id: p.id,
            name: p.name,
            tracks: dlList.map((d) => ({
              id: d.id,
              title: d.title || d.id,
              artist: d.artist || "",
              album: d.album || "",
              duration: d.duration || 0,
              thumb: d.thumb || "",
            })),
          };
          window.api.cfg.set("pl_cache_" + p.id, cached);
        }
      } catch {}
    }

    if (cached && cached.tracks && cached.tracks.length > 0) {
      renderTracksView(cached.name || p.name, cached.tracks, { cloud: true, localId: p.id });
    } else {
      host.innerHTML = `<h1 class="view-title">${esc(p.name)}</h1><p class="muted">Cargando canciones…</p>`;
    }

    // En segundo plano (Stale-While-Revalidate): sincroniza sin bloquear la interfaz
    (async () => {
      try {
        const fresh = await window.api.acc.playlist(p.id, { forceRefresh: true });
        if (fresh && fresh.tracks && fresh.tracks.length > 0) {
          await window.api.cfg.set("pl_cache_" + p.id, fresh);
          // Si el usuario sigue en la pantalla de esta playlist, refresca suavemente
          if (state.currentView === "playlist" && state.currentPlaylist === p.id) {
            renderTracksView(fresh.name || p.name, fresh.tracks, { cloud: true, localId: p.id });
          }
        }
      } catch (e) {
        console.warn("[app] SWR background update for playlist failed:", e);
        if (!cached || !cached.tracks || !cached.tracks.length) {
          host.innerHTML = `<h1 class="view-title">${esc(p.name)}</h1><p class="muted">Error al conectar con YouTube Music: ${esc(String(e.message || e))}</p>`;
        }
      }
    })();
  }

  function renderTracksView(title, tracks, { cloud = false, localId = null } = {}) {
    state.currentPlaylist = localId || title;
    const content = $("#view-dyn") || $(".content");
    content.innerHTML = `
      <div class="pl-header">
        <h1 class="view-title" style="margin-bottom:4px">${esc(title)}</h1>
        <div class="pl-stats-sub">
          <span>${tracks.length} canciones</span>
          <span>·</span>
          <span id="pl-dl-counter" class="pl-dl-counter">Cargando descargas…</span>
        </div>
      </div>
      ${cloud ? `
        <div class="playlist-tip-banner" style="margin-top:10px;margin-bottom:14px">
          <span class="ptb-icon">💡</span>
          <div class="ptb-content">
            <div class="ptb-title">Playlist sincronizada con YouTube Music</div>
            <div class="ptb-desc">Esta playlist proviene de tu cuenta en la nube. Para agregar, quitar canciones o reordenarlas con mayor comodidad, te recomendamos editarla directamente en <strong>YouTube Music</strong>.</div>
            <div class="ptb-actions">
              <button class="btn-ghost-sm" id="btn-edit-ytm-pl" type="button" title="Abrir y editar en YouTube Music">
                Editar en YouTube Music ↗
              </button>
            </div>
          </div>
        </div>` : ''}
      <div class="pl-fast-tip">
        <span class="pft-tag">0ms Instantáneo</span>
        <span>💡 <strong>Para funcionamiento rápido:</strong> Descarga la playlist completa para que todas las canciones se reproduzcan al instante (0ms) en máxima calidad (Opus/AAC) sin cortes ni esperas de buffer.</span>
      </div>
      <div class="pl-toolbar">
        <button class="icon-btn" id="pl-play" title="Reproducir">${I("play")}</button>
        <button class="icon-btn" id="pl-shuffle" title="Aleatorio">${I("shuffle")}</button>
        <button class="icon-btn" id="pl-download" title="Descargar todas las canciones de la playlist para 0ms de espera">${I("download")}</button>
        ${cloud ? '' : `<button class="icon-btn" id="pl-del" title="Eliminar playlist">${I("trash")}</button>`}
        <span id="pl-dl-status" class="pl-dl-status" style="display:none"></span>
      </div>
      <div class="tracks" id="tracks"></div>`;
    const box = $("#tracks");
    if (!tracks.length) {
      box.innerHTML = `<p class="muted">Esta playlist está vacía.</p>`;
    } else {
      tracks.forEach((t, i) => box.appendChild(trackRow(t, i, true, tracks, { isCloud: cloud, plId: localId })));
    }

    const btnEditYtm = $("#btn-edit-ytm-pl");
    if (btnEditYtm) {
      const ytmUrl = localId && !/^(ll|lm|liked-songs)$/i.test(localId)
        ? `https://music.youtube.com/playlist?list=${encodeURIComponent(localId)}`
        : "https://music.youtube.com/library/playlists";
      btnEditYtm.onclick = () => openExternalUrl(ytmUrl);
    }
    $("#pl-play").onclick = () => {
      state.queue = tracks.slice();
      state.shuffle = false;
      syncToggleIcons();
      state.index = 0;
      playCurrent();
    };
    const sh = $("#pl-shuffle");
    if (sh) sh.onclick = () => {
      state.queue = tracks.slice();
      shufflePlay();
    };
    const del = $("#pl-del");
    if (del) del.onclick = async () => {
      if (confirm(`¿Eliminar "${title}"?`)) {
        await window.api.lib.remove(localId ?? state.currentPlaylist);
        state.currentPlaylist = null;
        setView("library");
      }
    };

    const dlBtn = $("#pl-download");
    const statusEl = $("#pl-dl-status");

    function updatePlaylistDlBtn() {
      if (!dlBtn) return;
      const total = tracks.length;
      if (!total) {
        dlBtn.style.display = "none";
        return;
      }
      dlBtn.style.display = "inline-flex";
      const downloadedCount = tracks.filter((t) => state.downloadedIds && state.downloadedIds[t.id]).length;
      const counterEl = $("#pl-dl-counter");
      if (counterEl) {
        if (downloadedCount === total && total > 0) {
          counterEl.innerHTML = `${I("check")} Todas descargadas (${total}/${total})`;
          counterEl.style.color = "#ffffff";
        } else {
          counterEl.innerHTML = `${downloadedCount} de ${total} descargadas`;
          counterEl.style.color = downloadedCount > 0 ? "rgba(255, 255, 255, 0.85)" : "var(--muted)";
        }
      }

      if (downloadedCount === total) {
        dlBtn.classList.add("downloaded");
        dlBtn.innerHTML = I("check");
        dlBtn.title = `Playlist completa descargada (${total}/${total}). Clic para opciones`;
        if (statusEl) {
          statusEl.textContent = `Descargada (${total}/${total})`;
          statusEl.style.display = "inline-flex";
        }
      } else if (downloadedCount > 0) {
        dlBtn.classList.remove("downloaded");
        dlBtn.innerHTML = I("download");
        dlBtn.title = `Continuar descarga (${downloadedCount}/${total} canciones ya descargadas)`;
        if (statusEl) {
          statusEl.textContent = `${downloadedCount}/${total} descargadas. Clic para continuar`;
          statusEl.style.display = "inline-flex";
        }
      } else {
        dlBtn.classList.remove("downloaded");
        dlBtn.innerHTML = I("download");
        dlBtn.title = `Descargar playlist completa (${total} canciones) para reproducción instantánea`;
        if (statusEl) statusEl.style.display = "none";
      }
    }

    updatePlaylistDlBtn();

    if (dlBtn) {
      dlBtn.onclick = async () => {
        const total = tracks.length;
        if (!total) return;

        const currentPlId = localId || title;
        // Si ya se está descargando esta playlist, el clic actúa como PAUSA
        if (state.activePlaylistDownloadId === currentPlId) {
          await window.api.dl.cancel();
          state.activePlaylistDownloadId = null;
          dlBtn.classList.remove("loading");
          dlBtn.innerHTML = I("download");
          dlBtn.title = "Continuar descarga de playlist";
          if (statusEl) {
            statusEl.textContent = `Descarga pausada. Clic para continuar`;
          }
          return;
        }

        const downloadedCount = tracks.filter((t) => state.downloadedIds && state.downloadedIds[t.id]).length;
        if (downloadedCount === total) {
          if (confirm(`La playlist "${title}" ya está completamente descargada (${total}/${total} canciones).\n\n¿Deseas eliminar las descargas de esta playlist de tu equipo para liberar espacio?`)) {
            for (const t of tracks) {
              await window.api.dl.deleteTrack(t.id);
              if (state.downloadedIds) delete state.downloadedIds[t.id];
              updateTrackDownloadState(t.id, false);
            }
            updatePlaylistDlBtn();
            updateNavDlCount();
          }
          return;
        }

        state.activePlaylistDownloadId = currentPlId;
        dlBtn.innerHTML = I("downloading");
        dlBtn.classList.add("loading");
        dlBtn.title = "Descargando... Clic para pausar";
        if (statusEl) {
          statusEl.style.display = "inline-flex";
          statusEl.textContent = downloadedCount > 0
            ? `Reanudando (${downloadedCount}/${total} ya guardadas). Clic para pausar…`
            : `Iniciando descarga (0/${total})…`;
        }

        try {
          const res = await window.api.dl.downloadPlaylist(currentPlId, tracks);
          const ids = await window.api.dl.listIds();
          state.downloadedIds = ids || {};
          tracks.forEach((t) => {
            if (state.downloadedIds[t.id]) updateTrackDownloadState(t.id, true);
          });
          state.activePlaylistDownloadId = null;
          dlBtn.classList.remove("loading");
          updatePlaylistDlBtn();
          updateNavDlCount();
          if (res && res.paused) {
            if (statusEl) statusEl.textContent = `Descarga pausada (${res.succeeded}/${total}). Clic para continuar`;
          } else if (statusEl) {
            statusEl.textContent = `Descarga completa (${res.succeeded}/${total})`;
          }
        } catch (err) {
          state.activePlaylistDownloadId = null;
          console.error("Error al descargar playlist:", err);
          dlBtn.classList.remove("loading");
          updatePlaylistDlBtn();
        }
      };
    }
  }

  async function openPlaylist(id) {
    const pl = await window.api.lib.get(id);
    if (!pl) return;
    state.currentPlaylist = id;
    setView("playlist");
    renderTracksView(pl.name, pl.tracks, { cloud: false, localId: id });
  }

  function trackRow(t, i, withRemove, list, options = {}) {
    const row = document.createElement("div");
    row.className = "track";
    row.dataset.index = i;
    if (t.id) row.dataset.id = t.id;
    const cur = state.queue[state.index];
    if ((cur && cur.id && cur.id === t.id) || (list === state.queue && state.index === i)) {
      row.classList.add("playing");
    }
    const rankHtml = options.rank ? `<span class="track-rank">${options.rank}</span>` : "";
    const playsHtml = options.plays != null ? `<span class="track-plays">${options.plays} reprod.</span>` : "";

    const isDl = !!(state.downloadedIds && state.downloadedIds[t.id]);
    if (isDl) row.classList.add("is-downloaded");
    const dlBadge = isDl ? `<span class="track-dl-badge" title="Canción descargada (reproducción instantánea 0ms)">${I("check")}</span>` : "";
    const dlTitle = isDl ? "Descargada en la app (0ms). Clic para borrar" : "Descargar canción (reproducir al instante sin espera)";
    const dlClass = isDl ? "tr-btn tr-dl-btn downloaded" : "tr-btn tr-dl-btn";
    const dlIcon = isDl ? I("check") : I("download");

    row.innerHTML = `
      ${rankHtml}
      <img src="${t.thumb ? esc(t.thumb) : (t.id ? `https://i.ytimg.com/vi/${t.id}/hqdefault.jpg` : ALBUM_PLACEHOLDER)}" onerror="this.src=ALBUM_PLACEHOLDER" alt="">
      <div class="track-meta">
        <div class="track-title">${esc(t.title)}${dlBadge}</div>
        <div class="track-sub">${esc(t.artist)}</div>
      </div>
      ${playsHtml}
      <div class="track-dur">${fmt(t.duration)}</div>
      <div class="tr-actions">
        <button class="${dlClass}" data-dl="1" title="${dlTitle}">${dlIcon}</button>
        ${withRemove
          ? `<button class="tr-btn tr-del-track" data-remove="1" title="Quitar de esta playlist">${I("trash")}</button>`
          : `<button class="tr-btn" data-add="1" title="Añadir a playlist">${I("plus")}</button>`}
      </div>`;
    row.onclick = (e) => {
      const dlBtn = e.target.closest("[data-dl]");
      if (dlBtn) {
        handleTrackDownloadClick(t, dlBtn);
        return;
      }
      if (e.target.closest("[data-remove]")) {
        if (options.isCloud) {
          const ytmUrl = options.plId && !/^(ll|lm|liked-songs)$/i.test(options.plId)
            ? `https://music.youtube.com/playlist?list=${encodeURIComponent(options.plId)}`
            : "https://music.youtube.com/library/playlists";
          if (confirm(`Esta playlist está sincronizada con tu cuenta de YouTube Music.\n\nPara quitar "${t.title}" de tu cuenta, debes hacerlo desde YouTube Music. ¿Deseas abrir la playlist en el navegador?`)) {
            openExternalUrl(ytmUrl);
          }
          return;
        }
        if (confirm(`¿Quitar "${t.title}" de esta playlist?`)) {
          window.api.lib.removeTrack(state.currentPlaylist, i)
            .then(() => openPlaylist(state.currentPlaylist));
        }
        return;
      }
      if (e.target.closest("[data-add]")) {
        addToPlaylistModal(t);
        return;
      }
      if (state.index >= 0 && state.index < state.queue.length && (state.queue[state.index]?.id !== t.id || state.index !== i)) {
        playHistory.push(state.index);
        if (playHistory.length > 80) playHistory.shift();
      }
      state.queue = list ? list.slice() : [t];
      state.index = i;
      playCurrent();
    };
    return row;
  }

  async function handleTrackDownloadClick(t, btn) {
    if (!t || !t.id) return;
    const isDl = !!(state.downloadedIds && state.downloadedIds[t.id]);
    if (isDl) {
      if (confirm(`¿Eliminar la descarga de "${t.title}"?\nSe borrará el archivo de tu equipo pero la canción seguirá en tu playlist.`)) {
        await window.api.dl.deleteTrack(t.id);
        delete state.downloadedIds[t.id];
        updateTrackDownloadState(t.id, false);
        updateNavDlCount();
        updateNpDownloadBtn();
        const counterEl = $("#pl-dl-counter");
        const allTracksInView = document.querySelectorAll(".track[data-id]");
        let cnt = 0;
        allTracksInView.forEach((row) => {
          if (state.downloadedIds && state.downloadedIds[row.dataset.id]) cnt++;
        });
        if (counterEl && allTracksInView.length > 0) {
          counterEl.innerHTML = `${cnt} de ${allTracksInView.length} descargadas`;
          counterEl.style.color = cnt > 0 ? "rgba(255, 255, 255, 0.85)" : "var(--muted)";
        }
      }
      return;
    }

    if (btn) {
      btn.innerHTML = I("downloading");
      btn.classList.add("loading");
      btn.title = "Descargando audio a tu equipo...";
    }

    try {
      await window.api.dl.downloadTrack(t);
      state.downloadedIds[t.id] = true;
      updateTrackDownloadState(t.id, true);
      updateNavDlCount();
      updateNpDownloadBtn();
      const counterEl = $("#pl-dl-counter");
      const allTracksInView = document.querySelectorAll(".track[data-id]");
      let cnt = 0;
      allTracksInView.forEach((row) => {
        if (state.downloadedIds && state.downloadedIds[row.dataset.id]) cnt++;
      });
      if (counterEl && allTracksInView.length > 0) {
        counterEl.innerHTML = cnt === allTracksInView.length
          ? `${I("check")} Todas descargadas (${cnt}/${allTracksInView.length})`
          : `${cnt} de ${allTracksInView.length} descargadas`;
        counterEl.style.color = cnt === allTracksInView.length ? "#ffffff" : "rgba(255, 255, 255, 0.85)";
      }
    } catch (err) {
      console.error("Error al descargar pista:", err);
      if (btn) {
        btn.innerHTML = I("download");
        btn.classList.remove("loading");
        btn.title = "Error al descargar: " + (err.message || err);
      }
      let rawMsg = (err.message || err || "").toString();
      if (rawMsg.includes("Video unavailable") || rawMsg.includes("not available")) {
        rawMsg = "La versión original de esta canción ya no está disponible en YouTube (video eliminado o con restricción de derechos en tu región).";
      } else if (rawMsg.startsWith("yt-dlp error: ERROR:")) {
        rawMsg = rawMsg.replace(/^yt-dlp error: ERROR:\s*/i, "");
      }
      infoModal("No se pudo descargar", `No se pudo descargar "${t.title}".\n\n${rawMsg}`);
    }
  }

  function updateNavDlCount() {
    const count = Object.keys(state.downloadedIds || {}).length;
    const badge = $("#nav-dl-badge");
    if (badge) {
      badge.textContent = count;
      badge.style.display = count > 0 ? "inline-flex" : "none";
    }
  }

  function updateTrackDownloadState(id, isDownloaded) {
    document.querySelectorAll(`.track[data-id="${id}"]`).forEach((row) => {
      row.classList.toggle("is-downloaded", isDownloaded);
      const btn = row.querySelector(".tr-dl-btn");
      if (btn) {
        btn.classList.remove("loading");
        if (isDownloaded) {
          btn.classList.add("downloaded");
          btn.innerHTML = I("check");
          btn.title = "Descargada en la app (0ms). Clic para borrar";
        } else {
          btn.classList.remove("downloaded");
          btn.innerHTML = I("download");
          btn.title = "Descargar canción (reproducir al instante sin espera)";
        }
      }
      const titleEl = row.querySelector(".track-title");
      if (titleEl) {
        let badge = titleEl.querySelector(".track-dl-badge");
        if (isDownloaded && !badge) {
          badge = document.createElement("span");
          badge.className = "track-dl-badge";
          badge.title = "Canción descargada (reproducción instantánea 0ms)";
          badge.innerHTML = I("check");
          titleEl.appendChild(badge);
        } else if (!isDownloaded && badge) {
          badge.remove();
        }
      }
    });

    document.querySelectorAll(`#results .result-item[data-id="${id}"]`).forEach((resEl) => {
      const btn = resEl.querySelector(".tr-dl-btn");
      if (btn) {
        btn.classList.remove("loading");
        if (isDownloaded) {
          btn.classList.add("downloaded");
          btn.innerHTML = I("check");
          btn.title = "Descargada (0ms). Clic para borrar";
        } else {
          btn.classList.remove("downloaded");
          btn.innerHTML = I("download");
          btn.title = "Descargar canción";
        }
      }
      const titleEl = resEl.querySelector(".result-title");
      if (titleEl) {
        let badge = titleEl.querySelector(".track-dl-badge");
        if (isDownloaded && !badge) {
          badge = document.createElement("span");
          badge.className = "track-dl-badge";
          badge.title = "Canción descargada (reproducción instantánea 0ms)";
          badge.innerHTML = I("check");
          titleEl.appendChild(badge);
        } else if (!isDownloaded && badge) {
          badge.remove();
        }
      }
    });

    if (state.queue[state.index]?.id === id) {
      updateNpDownloadBtn();
    }

    updateNavDlCount();

    // Actualiza el contador dinámico de descargas en la playlist abierta
    const counterEl = $("#pl-dl-counter");
    const tracksBox = $("#tracks");
    if (counterEl && tracksBox) {
      const rows = tracksBox.querySelectorAll(".track");
      if (rows.length) {
        const dled = tracksBox.querySelectorAll(".track-dl-badge").length;
        if (dled === rows.length) {
          counterEl.innerHTML = `${I("check")} Todas descargadas (${rows.length}/${rows.length})`;
          counterEl.style.color = "#ffffff";
        } else {
          counterEl.innerHTML = `${dled} de ${rows.length} descargadas`;
          counterEl.style.color = dled > 0 ? "rgba(255, 255, 255, 0.85)" : "var(--muted)";
        }
      }
    }
  }

  function updateNpDownloadBtn() {
    const t = state.queue[state.index];
    const btn = $("#btn-np-dl");
    const ovBtn = $("#np-ov-dl");
    if (!t || !t.id) {
      if (btn) btn.style.display = "none";
      if (ovBtn) ovBtn.style.display = "none";
      return;
    }
    const isDl = !!(state.downloadedIds && state.downloadedIds[t.id]);
    [btn, ovBtn].forEach((b) => {
      if (!b) return;
      b.style.display = "inline-flex";
      b.classList.remove("loading");
      if (isDl) {
        b.classList.add("downloaded");
        b.innerHTML = I("check");
        b.title = "Canción descargada (reproducción instantánea 0ms). Clic para borrar";
      } else {
        b.classList.remove("downloaded");
        b.innerHTML = I("download");
        b.title = "Descargar canción en tu equipo para reproducir al instante sin espera";
      }
      b.onclick = (e) => {
        e.stopPropagation();
        handleTrackDownloadClick(t, b);
      };
    });
  }

  // Modal moderno para añadir canciones a playlists (locales y de YouTube Music)
  async function addToPlaylistModal(track) {
    const localPls = (await window.api.lib.list()) || [];
    const cloudPls = (await getCloudPlaylistsFast()) || [];

    const all = [];
    const seenIds = new Set();
    const seenNames = new Set();

    cloudPls.forEach((p) => {
      if (!p) return;
      const idKey = (p.id || "").trim().toLowerCase();
      const nameKey = (p.name || "").trim().toLowerCase();
      if ((idKey && seenIds.has(idKey)) || (nameKey && seenNames.has(nameKey))) return;
      if (idKey) seenIds.add(idKey);
      if (nameKey) seenNames.add(nameKey);
      all.push({ ...p, isCloud: true });
    });

    localPls.forEach((p) => {
      if (!p) return;
      const idKey = (p.id || "").trim().toLowerCase();
      const nameKey = (p.name || "").trim().toLowerCase();
      if ((idKey && seenIds.has(idKey)) || (nameKey && seenNames.has(nameKey))) return;
      if (idKey) seenIds.add(idKey);
      if (nameKey) seenNames.add(nameKey);
      all.push({ ...p, isCloud: false });
    });

    openModal(`
      <h2 class="modal-title" style="margin-top:0">Añadir a playlist</h2>
      <div style="display:flex;align-items:center;gap:12px;padding:12px;background:rgba(255,255,255,.05);border-radius:12px;margin-bottom:16px">
        ${track.thumb ? `<img src="${esc(track.thumb)}" style="width:46px;height:46px;border-radius:8px;object-fit:cover;flex:0 0 46px" alt="">` : ''}
        <div style="min-width:0;flex:1">
          <div style="font-weight:700;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#fff">${esc(track.title)}</div>
          <div style="font-size:12px;color:rgba(255,255,255,.6);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px">${esc(track.artist)}</div>
        </div>
      </div>
      <div style="font-size:12.5px;font-weight:600;color:rgba(255,255,255,.8);margin-bottom:10px">Elige la playlist donde guardarla:</div>
      <div id="add-pl-list" style="display:flex;flex-direction:column;gap:8px;max-height:280px;overflow-y:auto;padding-right:4px">
        ${all.length ? all.map(p => `
          <button class="btn-ghost add-pl-btn" data-pid="${esc(p.id)}" data-cloud="${p.isCloud ? 'true' : 'false'}" data-name="${esc(p.name)}" style="display:flex;align-items:center;gap:12px;text-align:left;padding:10px 14px;border-radius:12px;font-size:13px;font-weight:600;width:100%;cursor:pointer">
            ${p.thumb ? `<img src="${esc(p.thumb)}" style="width:36px;height:36px;border-radius:8px;object-fit:cover" alt="">` : `<span style="font-size:18px">🎵</span>`}
            <div style="flex:1;min-width:0">
              <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#fff">${esc(p.name)}</div>
              <div style="font-size:11px;color:rgba(255,255,255,.5);margin-top:2px">${p.count ? p.count + ' canciones' : (p.isCloud ? 'YouTube Music' : 'Playlist')}</div>
            </div>
            ${p.isCloud ? `<span class="badge-yt">YT Music</span>` : `<span class="badge-local">Local</span>`}
          </button>
        `).join('') : '<div class="muted" style="padding:18px 0;text-align:center;font-size:13px">No tienes playlists sincronizadas aún. Crea tus playlists en YouTube y aparecerán aquí automáticamente.</div>'}
      </div>
      <div class="modal-row" style="margin-top:16px;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:10px">
        <div style="font-size:11.5px;color:rgba(255,255,255,0.5)">
          💡 Crea tus playlists en YouTube y podrás añadir canciones desde aquí.
        </div>
        <button class="btn-ghost" id="btn-close-add-modal" style="font-size:12px;padding:8px 18px">Cerrar</button>
      </div>
    `);

    $("#btn-close-add-modal").onclick = closeModal;

    $$("#add-pl-list .add-pl-btn").forEach(btn => {
      btn.onclick = async () => {
        const pid = btn.dataset.pid;
        const isCloud = btn.dataset.cloud === "true";
        const plName = btn.dataset.name;
        btn.disabled = true;
        btn.style.opacity = "0.5";
        try {
          if (isCloud) {
            await window.api.acc.addToPlaylist(pid, track.id);
            syncCloudPlaylistsInBackground();
          } else {
            await window.api.lib.addTrack(pid, track);
            renderPlaylists();
          }
          closeModal();
        } catch (err) {
          infoModal("No se pudo añadir", `Error al añadir a "${plName}": ${err.message || err}`);
          btn.disabled = false;
          btn.style.opacity = "1";
        }
      };
    });
  }

  const addToPlaylistDialog = addToPlaylistModal;

  // -------------------------------------------------------------
  // busqueda
  // -------------------------------------------------------------
  let searchTimer = null;
  const searchInput = $("#search");
  if (searchInput) {
    searchInput.addEventListener("input", (e) => {
      const q = e.target.value.trim();
      clearTimeout(searchTimer);
      if (q.length < 2) { $("#results").classList.add("hidden"); return; }
      searchTimer = setTimeout(() => doSearch(q), 300);
    });
    searchInput.addEventListener("focus", () => {
      const q = searchInput.value.trim();
      if (q.length >= 2 && $("#results").children.length > 0) {
        $("#results").classList.remove("hidden");
      }
    });
    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const q = searchInput.value.trim();
        if (q.length >= 2) {
          clearTimeout(searchTimer);
          doSearch(q);
        }
      }
    });
  }

  async function doSearch(q) {
    const box = $("#results");
    box.classList.remove("hidden");
    box.innerHTML = `<div class="result-item" style="justify-content:center;padding:12px;cursor:default"><span class="result-sub" style="font-size:12.5px;color:rgba(255,255,255,0.85);display:flex;align-items:center;gap:8px">${I("search") || ""} Buscando canciones...</span></div>`;
    try {
      const res = await window.api.yt.search(q, 20);
      box.innerHTML = "";
      if (!res.length) {
        box.innerHTML = `<div class="result-item" style="justify-content:center;padding:12px;cursor:default"><span class="result-sub" style="font-size:12.5px;color:rgba(255,255,255,0.7)">Sin resultados para "${esc(q)}"</span></div>`;
        return;
      }
      res.forEach((t) => {
        const el = document.createElement("div");
        el.className = "result-item";
        if (t.id) el.dataset.id = t.id;
        const isDl = !!(state.downloadedIds && state.downloadedIds[t.id]);
        el.innerHTML = `
          ${t.thumb ? `<img src="${esc(t.thumb)}" alt="">` : `<img alt="">`}
          <div class="result-meta">
            <div class="result-title">${esc(t.title)}${isDl ? `<span class="track-dl-badge" title="Canción descargada (0ms)">${I("check")}</span>` : ''}</div>
            <div class="result-sub">${esc(t.artist)} · ${fmt(t.duration)}</div>
          </div>
          <div class="result-actions" style="margin-left:auto;display:flex;align-items:center;gap:6px;flex-shrink:0">
            <button class="result-play" data-play="1" title="Reproducir" type="button">${I("play")}</button>
            <button class="result-add" data-add="1" title="Añadir a playlist" type="button">${I("plus")}</button>
          </div>`;
        el.onclick = (e) => {
          if (e.target.closest("[data-add]")) {
            box.classList.add("hidden");
            addToPlaylistModal(t);
            return;
          }
          box.classList.add("hidden");
          if (state.index >= 0 && state.index < state.queue.length) {
            playHistory.push(state.index);
            if (playHistory.length > 80) playHistory.shift();
          }
          state.queue = res.slice();
          state.index = res.findIndex((x) => x.id === t.id);
          playCurrent(true);
        };
        box.appendChild(el);
      });
    } catch (err) {
      box.innerHTML = `<div class="result-item"><span class="result-sub">Error: ${esc(String(err.message || err))}</span></div>`;
    }
  }

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".search-wrap")) $("#results").classList.add("hidden");
  });

  // -------------------------------------------------------------
  // reproduccion
  // -------------------------------------------------------------
  async function playCurrent(autoPlay = true) {
    const t = state.queue[state.index];
    if (!t) return;
    const myToken = ++playbackToken;
    streamRetryCount = 0;
    // detiene el audio anterior al instante para que el contador y la barra
    // no sigan con la cancion vieja al saltar rapido
    try {
      audio.pause();
      audio.removeAttribute("src");
      audio.load();
    } catch {}
    // actualizacion optimista: la UI reacciona al instante aunque el stream
    // tarde un poco en resolverse
    state.playing = autoPlay ? true : state.playing;
    setNpMeta(t);
    updateDiscordPresence();
    if (autoPlay) {
      document.body.classList.remove("paused");
      $("#np-root").classList.remove("paused");
      setPlayIcon();
      markPlaying();
      if (state.settings.fullscreenOnPlay) openNowPlaying(activeNowPlayingView);
      recordPlay(t);
    }
    const rootEl = $("#np-root");
    if (rootEl && rootEl.classList.contains("open")) {
      switchNowPlayingView(activeNowPlayingView);
    }
    if (activeNowPlayingView === "musical") {
      syncMusicalView();
      if (window.musicalEngine && !window.musicalEngine.isRunning) {
        window.musicalEngine.start();
      }
    }
    try {
      window.spectrum.ensure(audio);
      window.spectrum.resume();
      if (npViz) npViz.start();
      const url = await window.api.yt.streamUrl(t.id, { title: t.title, artist: t.artist });
      if (myToken !== playbackToken) return; // saltaron de nuevo: ignora
      audio.src = url;
      const savedTarget = restoreTime;
      restoreTime = 0;
      if (autoPlay) {
        await audio.play();
        if (myToken !== playbackToken) { try { audio.pause(); } catch {} return; }
      } else {
        const seek = () => {
          try {
            if (savedTarget > 0 && isFinite(savedTarget)) {
              audio.currentTime = Math.min(savedTarget, isFinite(audio.duration) ? audio.duration : savedTarget);
            }
          } catch {}
          audio.removeEventListener("loadedmetadata", seek);
        };
        if (audio.readyState >= 1) seek();
        else audio.addEventListener("loadedmetadata", seek);
      }
    } catch (err) {
      if (myToken !== playbackToken) return;
      console.error("stream error", err);
      try {
        if (window.api.yt.clearCache) await window.api.yt.clearCache(t.id);
      } catch {}
      // Intento de recuperacion inmediata con enlace fresco antes de saltar
      if (autoPlay && !t._retried) {
        t._retried = true;
        try {
          const wasLocal = audio.src && (audio.src.startsWith("local-audio://") || audio.src.includes("/audio/local/"));
          const freshUrl = await window.api.yt.streamUrl(t.id, { title: t.title, artist: t.artist, forceOnline: wasLocal });
          if (myToken !== playbackToken) return;
          if (freshUrl) {
            audio.src = freshUrl;
            await audio.play();
            return;
          }
        } catch (e2) {
          console.error("secondary stream retry failed", e2);
        }
      }
      if (autoPlay && state.queue.length > 1) {
        setTimeout(() => next(true), 900);
        return;
      }
      if (autoPlay) {
        state.playing = false;
        document.body.classList.add("paused");
        $("#np-root").classList.add("paused");
        setPlayIcon();
      }
    }
  }

  let activeNowPlayingView = "karaoke";

  let viewSlideTimer = null;
  function switchNowPlayingView(viewName, animated = true) {
    const target = viewName === "musical" ? "musical" : "karaoke";
    const prevView = activeNowPlayingView;
    activeNowPlayingView = target;
    if (state.settings) {
      state.settings.nowPlayingView = activeNowPlayingView;
      window.api.cfg.set("settings", state.settings).catch(() => {});
    }
    const vk = $("#view-karaoke");
    const vm = $("#view-musical");
    const btnK = $("#btn-karaoke");
    const btnM = $("#btn-musical");
    const vmModes = $("#visualizer-modes");

    if (viewSlideTimer) {
      clearTimeout(viewSlideTimer);
      viewSlideTimer = null;
    }

    const cleanSlideClasses = (el) => {
      if (!el) return;
      el.classList.remove(
        "view-slide-in-right",
        "view-slide-out-left",
        "view-slide-in-left",
        "view-slide-out-right"
      );
    };

    const shouldAnimate = animated && prevView && prevView !== target;

    if (target === "musical") {
      if (btnK) btnK.classList.remove("active");
      if (btnM) btnM.classList.add("active");
      if (vmModes) vmModes.classList.remove("hidden");

      // Detener visualizador de karaoke para dedicar el 100% de GPU/CPU al modo Musical
      if (npViz && typeof npViz.stop === "function") npViz.stop();

      if (window.spectrum) {
        window.spectrum.ensure(audio);
        window.spectrum.resume();
      }
      if (window.musicalEngine) {
        window.musicalEngine.start();
        const isRing = window.musicalEngine.currentMode === "anillo";
        document.body.classList.toggle("miku-centro", isRing);
      }
      syncMusicalView();
      syncMiku();

      if (shouldAnimate && vk && vm) {
        vk.classList.remove("hidden");
        vm.classList.remove("hidden");
        cleanSlideClasses(vk);
        cleanSlideClasses(vm);
        requestAnimationFrame(() => {
          vk.classList.add("view-slide-out-left");
          vm.classList.add("view-slide-in-right");
        });

        viewSlideTimer = setTimeout(() => {
          vk.classList.add("hidden");
          cleanSlideClasses(vk);
          cleanSlideClasses(vm);
          viewSlideTimer = null;
        }, 360);
      } else {
        if (vk) vk.classList.add("hidden");
        if (vm) vm.classList.remove("hidden");
        cleanSlideClasses(vk);
        cleanSlideClasses(vm);
      }
    } else {
      document.body.classList.remove("miku-centro");
      if (btnK) btnK.classList.add("active");
      if (btnM) btnM.classList.remove("active");
      if (vmModes) vmModes.classList.add("hidden");

      if (window.musicalEngine) window.musicalEngine.stop();
      if (npViz && typeof npViz.start === "function") npViz.start();
      if (state.lyricTrack) updateLyricHighlight(true);
      syncMiku();

      if (shouldAnimate && vk && vm) {
        vk.classList.remove("hidden");
        vm.classList.remove("hidden");
        cleanSlideClasses(vk);
        cleanSlideClasses(vm);
        requestAnimationFrame(() => {
          vm.classList.add("view-slide-out-right");
          vk.classList.add("view-slide-in-left");
        });

        viewSlideTimer = setTimeout(() => {
          vm.classList.add("hidden");
          cleanSlideClasses(vk);
          cleanSlideClasses(vm);
          viewSlideTimer = null;
        }, 360);
      } else {
        if (vm) vm.classList.add("hidden");
        if (vk) vk.classList.remove("hidden");
        cleanSlideClasses(vk);
        cleanSlideClasses(vm);
      }
    }
  }

  function syncMusicalView() {
    const cur = state.queue[state.index];
    if (cur) {
      const mt = $("#musical-title");
      const ma = $("#musical-artist");
      const mtot = $("#musical-total");
      const mart = $("#musical-art");
      if (mt) mt.textContent = cur.title || "—";
      if (ma) ma.textContent = cur.artist || "—";
      if (mtot) mtot.textContent = fmt(cur.duration);
      if (mart && mart.dataset.trackId !== cur.id) {
        mart.dataset.trackId = cur.id;
        const chain = hiresChain(cur.thumb, cur.id);
        if (chain.length) {
          setArt(mart, chain);
          const bestArt = chain[0] || cur.thumb;
          const vm = $("#view-musical");
          if (vm) vm.style.backgroundImage = "";
          syncNowPlayingBackgrounds(bestArt);
        }
      }
    }
    const d = audio.duration || 0;
    const pct = d > 0 ? (audio.currentTime / d) * 100 : 0;
    const mf = $("#musical-progress-fill");
    const mt = $("#musical-progress-thumb");
    const me = $("#musical-elapsed");
    if (mf) mf.style.width = `${pct}%`;
    if (mt) mt.style.left = `${pct}%`;
    if (me) me.textContent = fmt(audio.currentTime * 1000);

    const mbPlay = $("#musical-btn-play");
    if (mbPlay) mbPlay.innerHTML = state.playing ? I("pause") : I("play");

    const mbShuf = $("#musical-btn-shuffle");
    if (mbShuf) {
      mbShuf.classList.toggle("active", state.shuffle);
      mbShuf.style.color = state.shuffle ? "#ffffff" : "rgba(255, 255, 255, 0.6)";
    }
    const on = state.repeatMode !== "off";
    const mbRep = $("#musical-btn-repeat");
    if (mbRep) {
      mbRep.classList.toggle("active", on);
      mbRep.style.color = on ? "#ffffff" : "rgba(255, 255, 255, 0.6)";
    }
    const mvFill = $("#musical-vol-fill");
    if (mvFill) mvFill.style.width = `${Math.round((audio.muted ? 0 : audio.volume) * 100)}%`;
  }

  let npCloseTimer = null;
  function openNowPlaying(targetView = null) {
    if (npCloseTimer) {
      clearTimeout(npCloseTimer);
      npCloseTimer = null;
    }
    const np = $("#np-root");
    if (np) {
      np.classList.remove("closing");
      np.classList.add("open");
    }
    const viewToOpen = targetView || activeNowPlayingView || "karaoke";
    switchNowPlayingView(viewToOpen, false);
    if (viewToOpen === "karaoke" && npViz) {
      npViz.setMode(state.settings.vizMode || "bars");
      if (state.settings.accent) npViz.setAccent(state.settings.accent);
      npViz.start();
      npViz.setOpen(1);
    }
    const modeBtns = $$(".np-vm-btn");
    const curMode = state.settings.vizMode || "bars";
    modeBtns.forEach((b) => b.classList.toggle("active", b.dataset.vmode === curMode));
    applyMikuSettings();
    syncMiku();
  }
  function closeNowPlaying() {
    const np = $("#np-root");
    if (!np || (!np.classList.contains("open") && !np.classList.contains("closing"))) return;
    if (npCloseTimer) {
      clearTimeout(npCloseTimer);
      npCloseTimer = null;
    }
    np.classList.add("closing");
    npCloseTimer = setTimeout(() => {
      np.classList.remove("open");
      np.classList.remove("closing");
      npCloseTimer = null;
      document.body.classList.remove("miku-centro");
      if (window.musicalEngine) window.musicalEngine.stop();
      if (npViz) {
        npViz.setOpen(0);
        if (typeof npViz.stop === "function") npViz.stop();
      }
      syncMiku();
    }, 280);
  }

  function shufflePlay() {
    if (!state.queue.length) return;
    if (state.index >= 0 && state.index < state.queue.length) {
      playHistory.push(state.index);
      if (playHistory.length > 80) playHistory.shift();
    }
    state.shuffle = true;
    syncToggleIcons();
    state.index = Math.floor(Math.random() * state.queue.length);
    playCurrent();
  }

  // La metadata de descargas/locales puede llegar con duration=0. Cuando el
  // elemento <audio> ya conoce la duración real, la reflejamos en la UI.
  function syncDurationUI() {
    const d = Number(audio && audio.duration);
    if (!isFinite(d) || d <= 0) return;
    const ms = Math.round(d * 1000);
    ["#np-total", "#np-ov-total", "#musical-total"].forEach((sel) => {
      const el = $(sel);
      if (el) el.textContent = fmt(ms);
    });
    const t = state.queue && state.queue[state.index];
    if (t && (!t.duration || t.duration < 1000)) t.duration = ms;
  }

  function setNpMeta(t) {
    $("#np-title").textContent = t.title;
    $("#np-artist").textContent = t.artist;
    const chain = hiresChain(t.thumb, t.id);
    if (chain.length) {
      // caratulas en la mejor calidad disponible (con reserva si una falla)
      setArt($("#np-art"), chain);
      setArt($("#np-overlay-art"), chain);
      setArt($("#musical-art"), chain);
      // Usar la mejor resolución disponible de la cadena (1280x720 o 1200px master)
      const bestArt = chain[0] || t.thumb;
      const gl1 = $(".np-glow");
      if (gl1) gl1.style.backgroundImage = `url("${bestArt}")`;
      const gl2 = $(".np-overlay-glow");
      if (gl2) gl2.style.backgroundImage = `url("${bestArt}")`;
      syncNowPlayingBackgrounds(bestArt);
      updateAppBackground(bestArt);
    }
    $("#np-overlay-title").textContent = t.title;
    $("#np-overlay-artist").textContent = t.artist;
    $("#np-overlay-album").textContent = t.album || "";
    $("#np-total").textContent = fmt(t.duration);
    $("#np-ov-total").textContent = fmt(t.duration);

    const mt = $("#musical-title");
    const ma = $("#musical-artist");
    const mtot = $("#musical-total");
    if (mt) mt.textContent = t.title;
    if (ma) ma.textContent = t.artist;
    if (mtot) mtot.textContent = fmt(t.duration);
    syncDurationUI(); // si t.duration era 0, la metadata del audio ya puede corregirlo

    // reinicia el contador y la barra al cambiar de cancion
    $("#np-elapsed").textContent = "0:00";
    $("#np-ov-elapsed").textContent = "0:00";
    $("#np-fill").style.width = "0%";
    $("#np-ov-fill").style.width = "0%";

    const me = $("#musical-elapsed");
    const mf = $("#musical-progress-fill");
    const mtb = $("#musical-progress-thumb");
    if (me) me.textContent = "0:00";
    if (mf) mf.style.width = "0%";
    if (mtb) mtb.style.left = "0%";

    $("#queue-count").textContent = state.queue.length;
    if ($("#tab-queue") && $("#tab-queue").classList.contains("active")) renderQueue();
    loadLyrics(t);
    updateNpDownloadBtn();
  }

  function setPlayIcon() {
    const icon = state.playing ? I("pause") : I("play");
    const bp = $("#btn-play");
    const np = $("#np-ov-play");
    const mbPlay = $("#musical-btn-play");
    if (bp) {
      bp.innerHTML = icon;
      bp.classList.toggle("is-playing", !!state.playing);
    }
    if (np) {
      np.innerHTML = icon;
      np.classList.toggle("is-playing", !!state.playing);
    }
    if (mbPlay) {
      mbPlay.innerHTML = icon;
      mbPlay.classList.toggle("is-playing", !!state.playing);
    }
    document.body.classList.toggle("is-playing", !!state.playing);
  }

  function syncToggleIcons() {
    $("#btn-shuffle").classList.toggle("on", state.shuffle);
    $("#np-ov-shuffle").classList.toggle("on", state.shuffle);
    const mbShuf = $("#musical-btn-shuffle");
    if (mbShuf) {
      mbShuf.classList.toggle("active", state.shuffle);
      mbShuf.style.color = state.shuffle ? "#ffffff" : "rgba(255, 255, 255, 0.6)";
    }
    const on = state.repeatMode !== "off";
    $("#btn-repeat").classList.toggle("on", on);
    $("#np-ov-repeat").classList.toggle("on", on);
    const mbRep = $("#musical-btn-repeat");
    if (mbRep) {
      mbRep.classList.toggle("active", on);
      mbRep.style.color = on ? "#ffffff" : "rgba(255, 255, 255, 0.6)";
    }
    const title = state.repeatMode === "one" ? "Repetir una"
      : state.repeatMode === "all" ? "Repetir todo" : "Repetir";
    $("#btn-repeat").title = title;
    $("#np-ov-repeat").title = title;
    // marca visual para "repetir una"
    $("#btn-repeat").classList.toggle("one", state.repeatMode === "one");
    $("#np-ov-repeat").classList.toggle("one", state.repeatMode === "one");
  }

  function toggleShuffle() {
    state.shuffle = !state.shuffle;
    syncToggleIcons();
  }

  function cycleRepeat() {
    state.repeatMode = state.repeatMode === "off" ? "all"
      : state.repeatMode === "all" ? "one" : "off";
    // ojo: nada de audio.loop, aqui controlamos el avance nosotros
    audio.loop = false;
    syncToggleIcons();
  }

  function markPlaying() {
    const cur = state.queue[state.index];
    $$(".track").forEach((row) => {
      const matchIndex = Number(row.dataset.index) === state.index;
      const matchId = cur && row.dataset.id && row.dataset.id === cur.id;
      row.classList.toggle("playing", Boolean(matchId || matchIndex));
    });
  }

  audio.addEventListener("timeupdate", () => {
    const d = audio.duration || 0;
    if (!d) return;
    const pct = (audio.currentTime / d) * 100;
    $("#np-fill").style.width = `${pct}%`;
    $("#np-ov-fill").style.width = `${pct}%`;
    $("#np-elapsed").textContent = fmt(audio.currentTime * 1000);
    $("#np-ov-elapsed").textContent = fmt(audio.currentTime * 1000);

    const mf = $("#musical-progress-fill");
    const mt = $("#musical-progress-thumb");
    const me = $("#musical-elapsed");
    if (mf) mf.style.width = `${pct}%`;
    if (mt) mt.style.left = `${pct}%`;
    if (me) me.textContent = fmt(audio.currentTime * 1000);
  });
  audio.addEventListener("ended", () => {
    // Proteccion total contra eventos ended prematuros / falsos (stalls, errores o buffering incompleto)
    const cur = audio.currentTime || 0;
    const dur = audio.duration || 0;
    if (!isFinite(dur) || dur < 3 || (dur > 6 && cur < dur * 0.85 && cur < 5)) {
      console.warn("[audio] Falso evento ended ignorado (tiempo:", cur, "s de", dur, "s).");
      return;
    }
    next(true);
    savePlayback();
  });
  audio.addEventListener("loadedmetadata", () => {
    syncDurationUI();
    // si el usuario esta viendo la cola, mantenla sincronizada
    if ($("#tab-queue") && $("#tab-queue").classList.contains("active")) renderQueue();
    queueDiscordPresence();
  });
  audio.addEventListener("durationchange", syncDurationUI);
  audio.addEventListener("seeked", () => {
    queueDiscordPresence();
  });
  audio.addEventListener("play", () => {
    state.playing = true;
    document.body.classList.remove("paused");
    $("#np-root").classList.remove("paused");
    if (window.spectrum) {
      window.spectrum.ensure(audio);
      window.spectrum.resume();
    }
    setPlayIcon();
    markPlaying();
    syncMiku();
    syncMusicalView();
    queueDiscordPresence();
  });
  // "playing" se dispara cuando el audio REALMENTE empieza a sonar en el
  // dispositivo: aquí los timestamps ya corresponden al tiempo real de salida.
  audio.addEventListener("playing", () => {
    queueDiscordPresence();
  });
  audio.addEventListener("pause", () => {
    state.playing = false;
    document.body.classList.add("paused");
    $("#np-root").classList.add("paused");
    setPlayIcon();
    syncMiku();
    syncMusicalView();
    savePlayback();
    updateDiscordPresence();
  });
  let streamRetryCount = 0;
  audio.addEventListener("error", async () => {
    // Ignorar si el audio no tiene src o el error ocurrió mientras se limpiaba la pista
    if (!audio.getAttribute("src") || !audio.currentSrc) return;
    const t = state.queue[state.index];
    if (!t) return;
    console.warn("Audio playback error on track:", t.title, audio.error);
    const wasLocal = audio.src && (audio.src.startsWith("local-audio://") || audio.src.includes("/audio/local/"));
    if (streamRetryCount < 2) {
      streamRetryCount++;
      try {
        if (window.api.yt.clearCache) await window.api.yt.clearCache(t.id);
        const freshUrl = await window.api.yt.streamUrl(t.id, {
          title: t.title,
          artist: t.artist,
          forceOnline: wasLocal || streamRetryCount > 1,
        });
        if (freshUrl && audio.getAttribute("src")) {
          audio.src = freshUrl;
          if (state.playing) await audio.play();
          return;
        }
      } catch (err) {
        console.error("Retry streamUrl failed:", err);
      }
    }
    streamRetryCount = 0;
    if (state.playing && state.queue.length > 1) {
      setTimeout(() => next(true), 800);
    }
  });

  function savePlayback() {
    if (!state.queue.length || state.index < 0) return;
    try {
      window.api.cfg.set("lastPlayback", {
        queue: state.queue,
        index: state.index,
        time: audio.currentTime || 0,
        playing: state.playing,
      });
    } catch {}
  }
  function togglePlay() {
    if (!audio.src) {
      if (state.queue.length) { state.index = state.index < 0 ? 0 : state.index; playCurrent(); }
      return;
    }
    audio.paused ? audio.play() : audio.pause();
  }

  function next(auto = false) {
    if (!state.queue.length) return;

    // repetir: al terminar sola, vuelve a empezar la misma
    if (auto && state.repeatMode === "one") {
      audio.currentTime = 0;
      audio.play();
      return;
    }

    // Guarda el indice de la cancion previa en el historial
    if (state.index >= 0 && state.index < state.queue.length) {
      playHistory.push(state.index);
      if (playHistory.length > 80) playHistory.shift();
    }

    if (state.shuffle && state.queue.length > 1) {
      // evita repetir la misma cancion seguida
      let n = state.index;
      while (n === state.index) n = Math.floor(Math.random() * state.queue.length);
      state.index = n;
    } else if (state.index + 1 >= state.queue.length) {
      // fin de la lista
      if (state.repeatMode === "all") state.index = 0;
      else { audio.pause(); return; }
    } else {
      state.index++;
    }
    playCurrent();
  }
  function prev() {
    if (!state.queue.length) return;
    if (audio.currentTime > 3) { audio.currentTime = 0; return; }

    // Si hay historial de canciones reproducidas previamente (especialmente en shuffle):
    if (playHistory.length > 0) {
      const prevIdx = playHistory.pop();
      if (prevIdx >= 0 && prevIdx < state.queue.length && prevIdx !== state.index) {
        state.index = prevIdx;
        playCurrent();
        return;
      }
    }

    state.index = (state.index - 1 + state.queue.length) % state.queue.length;
    playCurrent();
  }

  $("#btn-play").onclick = togglePlay;
  $("#btn-next").onclick = () => next(false);
  $("#btn-prev").onclick = prev;
  $("#btn-shuffle").onclick = toggleShuffle;
  $("#btn-repeat").onclick = cycleRepeat;
  $("#btn-vol").onclick = () => {
    audio.muted = !audio.muted;
    $("#btn-vol").classList.toggle("on", audio.muted);
  };

  // --- controles del overlay ---
  $("#np-ov-play").onclick = togglePlay;
  $("#np-ov-next").onclick = () => next(false);
  $("#np-ov-prev").onclick = prev;
  $("#np-ov-shuffle").onclick = toggleShuffle;
  $("#np-ov-repeat").onclick = cycleRepeat;
  $("#np-ov-vol").onclick = () => {
    audio.muted = !audio.muted;
    $("#np-ov-vol").classList.toggle("on", audio.muted);
  };
  $("#np-ov-volbar").addEventListener("click", (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const pct = Math.max(0.1, Math.min(1, (e.clientX - r.left) / r.width));
    audio.volume = pct;
    audio.muted = false;
    $("#np-ov-vol").classList.remove("on");
    state.settings.volume = pct;
    $("#vol-fill").style.width = `${Math.round(pct * 100)}%`;
    $("#np-ov-volfill").style.width = `${Math.round(pct * 100)}%`;
    saveSettings();
  });
  function seekToPct(pct) {
    const curTrack = (state.queue && state.queue[state.index]) || null;
    const trackDur = curTrack ? (curTrack.duration > 1000 ? curTrack.duration / 1000 : curTrack.duration) : 0;
    const totalDur = (audio.duration && isFinite(audio.duration) && audio.duration > 0) ? audio.duration : trackDur;
    if (totalDur > 0) {
      const targetTime = Math.max(0, Math.min(totalDur, pct * totalDur));
      if (audio.readyState >= 1 && isFinite(audio.duration) && audio.duration > 0) {
        try { audio.currentTime = targetTime; } catch {}
      } else {
        const applySeekOnLoad = () => {
          try {
            if (isFinite(audio.duration) && audio.duration > 0) {
              audio.currentTime = Math.min(targetTime, audio.duration);
            }
          } catch {}
          audio.removeEventListener("loadedmetadata", applySeekOnLoad);
        };
        audio.addEventListener("loadedmetadata", applySeekOnLoad);
      }
      updateLyricHighlight(true);
      const fill = $("#np-fill");
      if (fill) fill.style.width = `${pct * 100}%`;
      const fillOv = $("#np-ov-fill");
      if (fillOv) fillOv.style.width = `${pct * 100}%`;
      const fillMus = $("#musical-progress-fill");
      if (fillMus) fillMus.style.width = `${pct * 100}%`;
      const thumbMus = $("#musical-progress-thumb");
      if (thumbMus) thumbMus.style.left = `${pct * 100}%`;
    }
  }

  $("#np-ov-bar").addEventListener("click", (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    seekToPct(pct);
  });

  $("#np-bar").addEventListener("click", (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const pct = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
    seekToPct(pct);
  });

  $("#vol-bar").addEventListener("click", (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const pct = Math.max(0.1, Math.min(1, (e.clientX - r.left) / r.width));
    audio.volume = pct;
    audio.muted = false;
    $("#btn-vol").classList.remove("on");
    state.settings.volume = pct;
    $("#vol-fill").style.width = `${Math.round(pct * 100)}%`;
    saveSettings();
  });

  document.addEventListener("keydown", (e) => {
    if (e.code === "Escape") {
      const modalRoot = $("#acc-modal");
      if (modalRoot && modalRoot.classList.contains("open")) {
        closeModal();
        return;
      }
      const npRoot = $("#np-root");
      if (npRoot && npRoot.classList.contains("open")) {
        closeNowPlaying();
        return;
      }
    }
    if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
    if (e.code === "Space") { e.preventDefault(); togglePlay(); }
    if (e.code === "ArrowRight" && e.ctrlKey) next();
    if (e.code === "ArrowLeft" && e.ctrlKey) prev();
  });

  // -------------------------------------------------------------
  // overlay now playing
  // -------------------------------------------------------------
  const npArt = $(".np-art-wrap");
  if (npArt) npArt.onclick = () => openNowPlaying(activeNowPlayingView || "karaoke");
  const npClose = $("#np-close");
  if (npClose) npClose.onclick = () => closeNowPlaying();
  const npGlobalClose = $("#np-global-close");
  if (npGlobalClose) npGlobalClose.onclick = () => closeNowPlaying();

  // -------------------------------------------------------------
  // pestanas del overlay: Karaoke / cola / Musical
  // -------------------------------------------------------------
  
  function noLyricsHtml(mode = "missing") {
    const isUnsynced = mode === "unsynced";
    const title = isUnsynced ? "Letra no sincronizada" : "Sin letra disponible";
    const sub = isUnsynced
      ? "Esta canción no cuenta con letra sincronizada segundo a segundo.<br>Te recomendamos la vista Musical con efectos dinámicos."
      : "No se encontró letra para esta canción.<br>Te recomendamos la vista Musical con efectos dinámicos.";
    return `
      <div class="no-lyrics-container">
        <div class="no-lyrics-card">
          <div class="no-lyrics-icon-wrap">
            <svg viewBox="0 0 24 24" width="30" height="30" fill="currentColor">
              <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>
            </svg>
          </div>
          <div class="no-lyrics-title">${title}</div>
          <div class="no-lyrics-sub">${sub}</div>
          <button class="no-lyrics-btn" id="no-lyrics-switch-btn" type="button" onclick="window.activarVistaMusical && window.activarVistaMusical()">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M8 5.14v13.72c0 .8.87 1.28 1.54.86l10.5-6.86a1 1 0 0 0 0-1.72L9.54 4.28A1 1 0 0 0 8 5.14Z"/></svg>
            <span>Ver en modo Musical</span>
          </button>
          ${isUnsynced ? `
            <button class="no-lyrics-plain-btn" id="no-lyrics-plain-btn" type="button" style="margin-top:10px;background:transparent;border:1px solid rgba(255,255,255,0.15);color:rgba(255,255,255,0.7);padding:6px 16px;border-radius:100px;font-size:12px;cursor:pointer;transition:all 0.2s ease;">
              Ver letra en texto plano
            </button>
          ` : ""}
        </div>
      </div>
    `;
  }

  function setNoLyricsVisualizer(active, mode = "missing") {
    const box = $("#np-lyrics");
    if (!box) return;
    if (active) {
      box.innerHTML = noLyricsHtml(mode);
      const btn = $("#no-lyrics-switch-btn");
      if (btn) btn.onclick = () => switchNowPlayingView("musical");
      const btnPlain = $("#no-lyrics-plain-btn");
      if (btnPlain) {
        btnPlain.onclick = () => {
          renderLyrics(false);
          setNoLyricsVisualizer(false);
        };
      }
      if (npViz && typeof npViz.start === "function") npViz.start();
    }
  }

  window.switchViewMusical = () => switchNowPlayingView("musical");
  window.switchViewKaraoke = () => switchNowPlayingView("karaoke");
  window.activarVistaMusical = () => switchNowPlayingView("musical");

  function showTab(which) {
    if (which === "musical") {
      switchNowPlayingView("musical");
      return;
    }
    const isQueue = which === "queue";
    $("#tab-lyrics").classList.toggle("active", !isQueue);
    $("#tab-queue").classList.toggle("active", isQueue);
    const lyrView = $(".np-lyrics-viewport");
    if (lyrView) lyrView.classList.toggle("hidden", isQueue);
    const lyrTools = $("#np-lyric-tools");
    if (lyrTools) lyrTools.classList.toggle("hidden", isQueue);
    $("#np-queue").classList.toggle("hidden", !isQueue);
    if (isQueue) renderQueue();
    else updateLyricHighlight(true); // recoloca la estrofa al volver a letras
  }
  $("#tab-lyrics").onclick = () => showTab("lyrics");
  $("#tab-queue").onclick = () => showTab("queue");

  // Botones del Header Global
  const gClose = $("#np-global-close");
  if (gClose) gClose.onclick = () => closeNowPlaying();
  const btnKaraoke = $("#btn-karaoke");
  if (btnKaraoke) btnKaraoke.onclick = () => switchNowPlayingView("karaoke");
  const btnMusical = $("#btn-musical");
  if (btnMusical) btnMusical.onclick = () => switchNowPlayingView("musical");

  const vModes = $$("#visualizer-modes .mode-btn");
  vModes.forEach((btn) => {
    btn.onclick = () => {
      vModes.forEach((b) => b.classList.remove("btn-active"));
      btn.classList.add("btn-active");
      const vmode = btn.dataset.vmode || btn.innerText.toLowerCase();
      if (window.musicalEngine) window.musicalEngine.setMode(vmode);
      const isRing = vmode.includes("anillo") || vmode.includes("ring");
      document.body.classList.toggle("miku-centro", isRing);
    };
  });

  // Controles y botones de la vista Musical
  const mbPlay = $("#musical-btn-play");
  if (mbPlay) mbPlay.onclick = () => togglePlay();
  const mbPrev = $("#musical-btn-prev");
  if (mbPrev) mbPrev.onclick = () => prev();
  const mbNext = $("#musical-btn-next");
  if (mbNext) mbNext.onclick = () => next(false);
  const mbShuf = $("#musical-btn-shuffle");
  if (mbShuf) mbShuf.onclick = () => toggleShuffle();
  const mbRep = $("#musical-btn-repeat");
  if (mbRep) mbRep.onclick = () => cycleRepeat();
  const mbVol = $("#musical-btn-vol");
  if (mbVol) {
    mbVol.onclick = () => {
      audio.muted = !audio.muted;
      const on = audio.muted;
      $("#btn-vol").classList.toggle("on", on);
      const ovv = $("#np-ov-vol");
      if (ovv) ovv.classList.toggle("on", on);
      mbVol.classList.toggle("on", on);
      const vf = $("#vol-fill");
      if (vf) vf.style.width = on ? "0%" : `${Math.round(audio.volume * 100)}%`;
      const ovvf = $("#np-ov-volfill");
      if (ovvf) ovvf.style.width = on ? "0%" : `${Math.round(audio.volume * 100)}%`;
      const mvf = $("#musical-vol-fill");
      if (mvf) mvf.style.width = on ? "0%" : `${Math.round(audio.volume * 100)}%`;
    };
  }

  const mProgBar = $("#musical-progress-bar");
  if (mProgBar) {
    mProgBar.addEventListener("click", (e) => {
      const r = mProgBar.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width));
      seekToPct(pct);
    });
  }

  const mVolBar = $("#musical-vol-bar");
  if (mVolBar) {
    mVolBar.addEventListener("click", (e) => {
      const r = mVolBar.getBoundingClientRect();
      const pct = Math.max(0.05, Math.min(1, (e.clientX - r.left) / r.width));
      audio.volume = pct;
      audio.muted = false;
      state.settings.volume = pct;
      $("#btn-vol").classList.remove("on");
      const ovv = $("#np-ov-vol");
      if (ovv) ovv.classList.remove("on");
      if (mbVol) mbVol.classList.remove("on");
      $("#vol-fill").style.width = `${Math.round(pct * 100)}%`;
      const vf = $("#np-ov-volfill");
      if (vf) vf.style.width = `${Math.round(pct * 100)}%`;
      const mvf = $("#musical-vol-fill");
      if (mvf) mvf.style.width = `${Math.round(pct * 100)}%`;
      saveSettings();
    });
  }
  // herramientas de letras: desfase +/- y recargar (ignora la caché)
  $("#ly-minus").onclick = () => nudgeLyricOffset(-500);
  $("#ly-plus").onclick = () => nudgeLyricOffset(500);
  $("#ly-offset").onclick = () => {
    if (!state.lyricsSynced || !state.lyricTrack) return;
    state.lyricOffset = 0;
    saveLyricOffset(state.lyricTrack, 0);
    updateLyricTools();
    updateLyricHighlight(true);
  };
  $("#ly-reload").onclick = () => { if (state.lyricTrack) loadLyrics(state.lyricTrack, true); };
  $("#tab-queue").onclick = () => showTab("queue");

  function renderQueue() {
    const box = $("#np-queue");
    $("#queue-count").textContent = state.queue.length;
    if (!state.queue.length) {
      box.innerHTML = `<div class="np-none" style="text-align:center;padding:20px">La cola está vacía</div>`;
      return;
    }
    box.innerHTML = state.queue
      .map((t, i) => `
        <div class="np-q-item${i === state.index ? " playing" : ""}" data-i="${i}">
          <span class="np-q-num">${i === state.index ? "▶" : i + 1}</span>
          ${t.thumb ? `<img src="${esc(t.thumb)}" alt="">` : `<img alt="">`}
          <div class="np-q-meta">
            <div class="np-q-title">${esc(t.title)}</div>
            <div class="np-q-sub">${esc(t.artist)}</div>
          </div>
          <span class="np-q-dur">${fmt(t.duration)}</span>
        </div>`)
      .join("");
    box.querySelectorAll(".np-q-item").forEach((el) => {
      el.onclick = () => {
        const targetIdx = Number(el.dataset.i);
        if (state.index >= 0 && state.index < state.queue.length && state.index !== targetIdx) {
          playHistory.push(state.index);
          if (playHistory.length > 80) playHistory.shift();
        }
        state.index = targetIdx;
        playCurrent();
        renderQueue();
      };
    });
    // centra la cancion actual
    const cur = box.querySelector(".np-q-item.playing");
    if (cur) setTimeout(() => cur.scrollIntoView({ block: "center", behavior: "smooth" }), 60);
  }

  // -------------------------------------------------------------
  // letras (LRCLIB / Netease / QQ / YouTube Music / Genius)
  // -------------------------------------------------------------
  let lyricsToken = 0;
  function noLyricsPlaceholder(msg) {
    return `
      <div class="np-no-lyrics">
        <div class="np-inst-hero">
          <div class="np-inst-icon-ring">
            <svg viewBox="0 0 24 24" width="44" height="44" fill="currentColor">
              <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/>
            </svg>
          </div>
          <div class="np-inst-pill hero-pill">
            <span class="w inst-note sung" id="nl-note-0">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>
            </span>
            <span class="w inst-note" id="nl-note-1">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M9 18a3 3 0 1 1-2-2.8V6.2l10-2.2v9.8a3 3 0 1 1-2-2.8V7.3L9 8.7V18Z"/></svg>
            </span>
            <span class="w inst-note" id="nl-note-2">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>
            </span>
          </div>
        </div>
        <span class="np-no-lyrics-msg">${esc(msg)}</span>
        <span class="np-no-lyrics-sub">Disfrutando de la música</span>
      </div>`;
  }
  // Auto-sincronización inteligente (Smart-Sync):
  // Si la letra no trae marcas de tiempo nativas (ej. viene de YouTube Music Direct o Genius),
  // se sincroniza distribuyendo las líneas de forma fluida y proporcional a la duración y palabras.
  const FAKE_SYNC_PLAIN_LYRICS = false;

  // --- desfase manual de letras (por canción, se recuerda) ---
  const LYRIC_OFFSET_STORE = "swifttube.lyricOffsets";
  const lyricOffsetKey = (t) => (t && (t.id || `${t.title}|${t.artist}`)) || "";
  function readLyricOffsets() {
    try { return JSON.parse(localStorage.getItem(LYRIC_OFFSET_STORE) || "{}") || {}; } catch { return {}; }
  }
  function loadLyricOffset(t) {
    const v = readLyricOffsets()[lyricOffsetKey(t)];
    return Number.isFinite(v) ? v : 0;
  }
  function saveLyricOffset(t, ms) {
    try {
      const all = readLyricOffsets();
      const k = lyricOffsetKey(t);
      if (!k) return;
      if (ms) all[k] = ms; else delete all[k];
      const keys = Object.keys(all);
      if (keys.length > 500) keys.slice(0, keys.length - 500).forEach((x) => delete all[x]);
      localStorage.setItem(LYRIC_OFFSET_STORE, JSON.stringify(all));
    } catch {}
  }
  const fmtOffset = (ms) => `${ms > 0 ? "+" : ""}${(ms / 1000).toFixed(1)}s`;

  // fila inferior: fuente de la letra + desfase + recargar
  function updateLyricTools(info) {
    const off = $("#ly-offset");
    if (off) off.textContent = fmtOffset(state.lyricOffset || 0);
    const tools = $("#np-lyric-tools");
    if (tools) tools.classList.toggle("no-sync", !state.lyricsSynced);
    const src = $("#ly-source");
    if (src && info !== undefined) {
      if (info) {
        // En letra no sincronizada, el acceso a Musical es un enlace pequeño
        // dentro de la propia píldora, no una tarjeta central.
        const musicalLink = !state.lyricsSynced
          ? `<button type="button" class="ly-tool-btn ly-musical-link" title="Ver en modo Musical">Ver en Musical ↗</button>`
          : "";
        src.innerHTML = `<span class="ly-status-dot"></span><span class="ly-status-text">${esc(info)}</span>${musicalLink}`;
        src.style.display = "inline-flex";
        src.onclick = (e) => {
          if (e.target.closest(".ly-musical-link")) switchNowPlayingView("musical");
        };
      } else {
        src.innerHTML = "";
        src.style.display = "none";
        src.onclick = null;
      }
    }
  }
  function describeLyricSource(hit) {
    if (!hit) return "";
    const isSynced = !!(hit.synced && hit.synced.trim());
    const kind = isSynced ? "letra sincronizada" : "letra no sincronizada";
    let rawSource = (hit.source || "LRCLIB").toString();
    rawSource = rawSource.split(/[•·▪]/)[0].trim() || "LRCLIB";
    return `${rawSource} · ${kind}`;
  }
  function nudgeLyricOffset(deltaMs) {
    if (!state.lyricsSynced || !state.lyricTrack) return;
    state.lyricOffset = Math.max(-15000, Math.min(15000, (state.lyricOffset || 0) + deltaMs));
    saveLyricOffset(state.lyricTrack, state.lyricOffset);
    updateLyricTools();
    updateLyricHighlight(true);
  }

  // Convierte líneas LRC en las "estrofas" que pinta la interfaz (con solos/intro/outro musicales)
  function buildSyncedLines(lrcLines, totalMs) {
    const out = [];
    if (lrcLines[0].time >= 1500) {
      out.push({ time: 0, duration: lrcLines[0].time, text: "♪ ♫ ♪", isInstrumental: true });
    }
    for (let i = 0; i < lrcLines.length; i++) {
      const cur = lrcLines[i];
      const next = lrcLines[i + 1];
      const nextTime = next ? next.time : (totalMs > cur.time ? totalMs : cur.time + 6000);
      const gap = Math.max(0, nextTime - cur.time);
      const words = cur.text.split(/\s+/).filter(Boolean).length;
      const hinted = cur.end != null; // el LRC marcó dónde termina la frase (línea vacía)
      const estimate = Math.min(6500, Math.max(2200, words * 420));
      const vocal = hinted ? Math.max(500, Math.min(gap, cur.end - cur.time)) : Math.min(gap, estimate);
      out.push({ time: cur.time, text: cur.text, duration: vocal });

      // Solo musical: con marca de fin exacta se usa tal cual; si no, se es conservador para no
      // mostrar "♪" mientras el cantante aún sostiene la última nota de la frase.
      const instStart = hinted ? cur.time + vocal : cur.time + Math.max(vocal, 3500);
      const instDur = nextTime - instStart;
      const minInst = next ? (hinted ? 3500 : 4500) : 5000;
      if (instDur >= minInst) {
        out.push({ time: instStart, duration: instDur, text: "♪ ♫ ♪", isInstrumental: true });
      }
    }
    return out;
  }

  async function loadLyrics(t, force) {
    const box = $("#np-lyrics");
    const token = ++lyricsToken; // evita que una respuesta vieja pise a la nueva
    box.classList.remove("unsynced");
    box.style.transform = "translateY(0px)";
    box.innerHTML = `<div class="np-none">${force ? "Buscando letras de nuevo…" : "Cargando letras…"}</div>`;
    state.lyrics = [];
    state.lyricsSynced = false;
    state.lyricTrack = t;
    state.lyricOffset = loadLyricOffset(t);
    updateLyricTools("");
    try {
      const hit = await window.api.lyrics.get(t.title, t.artist, t.duration, t.id, !!force);
      if (token !== lyricsToken) return; // ya se cambio de cancion
      if (!hit || (!hit.synced && !hit.plain)) {
        updateLyricTools("");
        setNoLyricsVisualizer(true, "missing");
        return;
      }

      // Caso 1: letra sincronizada (LRC)
      if (hit.synced && hit.synced.trim()) {
        const { lines } = LRC.parse(hit.synced);
        if (lines.length >= 2) {
          state.lyrics = buildSyncedLines(lines, t.duration || 0);
          state.lyricsSynced = true;
          renderLyrics(true);
          updateLyricTools(describeLyricSource(hit));
          setNoLyricsVisualizer(false);
          return;
        }
      }

      // Caso 2: letra no sincronizada (solo texto plano o LRC con < 2 líneas)
      const rawText = hit.plain || (hit.synced ? LRC.toPlain(hit.synced) : "");
      const textLines = rawText
        .split("\n")
        .map((l) => l.trim())
        .filter((l) => l.length > 0 && !/^\[.*\]$/.test(l));

      if (!textLines.length) {
        updateLyricTools("");
        setNoLyricsVisualizer(true, "missing");
        return;
      }

      state.lyrics = textLines.map((text) => ({ time: null, text }));
      state.lyricsSynced = false;
      // Hay letra (aunque no tenga marcas de tiempo): se muestra directamente,
      // sin tarjeta que la tape. La etiqueta va en #ly-source.
      renderLyrics(false);
      updateLyricTools(describeLyricSource(hit));
      setNoLyricsVisualizer(false);
    } catch (e) {
      if (token !== lyricsToken) return;
      console.warn("[lyrics] error al cargar:", e);
      updateLyricTools("");
      setNoLyricsVisualizer(true, "missing");
    }
  }

  function renderLyrics(synced) {
    const box = $("#np-lyrics");
    const viewport = $(".np-lyrics-viewport");
    if (viewport) {
      viewport.classList.toggle("unsynced", !synced);
      if (!synced) viewport.scrollTop = 0;
    }
    // al cambiar de cancion volvemos arriba sin animar el salto
    box.style.transition = "none";
    box.style.transform = "translateY(0px)";
    box.classList.toggle("unsynced", !synced);
    box.innerHTML = state.lyrics
      .map((l, i) => {
        if (l.isInstrumental) {
          return `
            <div class="np-line np-line-inst anim" data-i="${i}" style="animation-delay:${Math.min(i, 12) * 22}ms" title="Solo musical">
              <div class="np-inst-pill">
                <span class="w inst-note" data-n="0">
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>
                </span>
                <span class="w inst-note" data-n="1">
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M9 18a3 3 0 1 1-2-2.8V6.2l10-2.2v9.8a3 3 0 1 1-2-2.8V7.3L9 8.7V18Z"/></svg>
                </span>
                <span class="w inst-note" data-n="2">
                  <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z"/></svg>
                </span>
              </div>
            </div>`;
        }
        const words = l.text.split(/(\s+)/).map((w) => {
          if (!w.trim()) return esc(w);
          return `<span class="w">${esc(w)}</span>`;
        }).join("");
        return `<div class="np-line anim" data-i="${i}" style="animation-delay:${Math.min(i, 12) * 22}ms">${words}</div>`;
      })
      .join("");
    void box.offsetHeight; // fuerza reflow para que el reset se aplique ya
    box.style.transition = "";
    lastActive = -2; // fuerza un repintado al cambiar de cancion
    if (!synced) {
      // letras sin sincronizar: todas legibles
      state.lyrics.forEach((_, i) => {
        const el = box.querySelector(`[data-i="${i}"]`);
        if (el) el.classList.add("active");
      });
    }
    box.onclick = (e) => {
      const lineEl = e.target.closest(".np-line");
      if (lineEl && lineEl.dataset.i !== undefined) {
        const idx = parseInt(lineEl.dataset.i, 10);
        if (state.lyrics && state.lyrics[idx] && state.lyrics[idx].time != null) {
          audio.currentTime = Math.max(0, (state.lyrics[idx].time - (state.lyricOffset || 0)) / 1000);
          updateLyricHighlight(true);
        }
      }
    };
    updateLyricHighlight();
  }

  let restoreTime = 0;
  let playbackToken = 0;
  let lastBeat = 0;
  let lastActive = -2;

  // marca la estrofa sonando (centro), las que ya sonaron (arriba, se van)
  // y las que faltan (abajo). Se llama en cada latido y al abrir el overlay.
  function updateLyricHighlight(force) {
    if (!state.lyrics || !state.lyricsSynced) return;
    const t = audio.currentTime * 1000 + (state.lyricOffset || 0);
    let active = -1;
    for (let i = 0; i < state.lyrics.length; i++) {
      if (state.lyrics[i].time !== null && state.lyrics[i].time <= t) active = i;
    }

    const box = $("#np-lyrics");
    const lines = $$(".np-line");
    const view = $(".np-lyrics-viewport");

    // 1. Cambio de estrofa o forzado: actualiza estados y centrado suave
    if (force || active !== lastActive) {
      lastActive = active;

      box.classList.toggle("waiting", active < 0);
      if (active < 0) box.style.transform = "translateY(0px)";

      lines.forEach((el, i) => {
        el.classList.toggle("active", i === active);
        el.classList.toggle("past", i < active);
        el.classList.toggle("future", i > active);
        if (i !== active) {
          el.querySelectorAll(".w").forEach((w) => w.classList.remove("sung"));
          const pill = el.querySelector(".np-inst-pill");
          if (pill) pill.style.setProperty("--lp", "0%");
        }
      });

      // centra la estrofa activa en el viewport
      const cur = lines[active];
      if (cur && box && view && view.clientHeight > 0 && active >= 0) {
        const vr = view.getBoundingClientRect();
        const cr = cur.getBoundingClientRect();
        const cs = getComputedStyle(box).transform;
        let ty = 0;
        if (cs && cs !== "none") {
          try { ty = new DOMMatrixReadOnly(cs).m42 || 0; } catch { ty = 0; }
        }
        const shift = (vr.top + vr.height / 2) - (cr.top + cr.height / 2);
        box.style.transform = `translateY(${(ty + shift).toFixed(2)}px)`;
      }
    }

    // 2. Karaoke interactivo continuo dentro de la estrofa activa (relleno de notas del solo ♪ ♫ ♪ y palabras)
    if (active >= 0 && lines[active]) {
      const cur = lines[active];
      const words = Array.from(cur.querySelectorAll(".w"));
      if (words.length) {
        const lineStart = state.lyrics[active].time || 0;
        const dur = Math.max(800, state.lyrics[active].duration || 3500);
        const progress = Math.min(1, Math.max(0, (t - lineStart) / dur));
        const cut = Math.ceil(progress * words.length);
        words.forEach((w, i) => w.classList.toggle("sung", i < cut));
        const lp = (progress * 100).toFixed(1) + "%";
        cur.style.setProperty("--lp", lp);
        const pill = cur.querySelector(".np-inst-pill");
        if (pill) pill.style.setProperty("--lp", lp);
      }
    }
  }

  // Intervalo fluido de letras y karaoke interactivo (~16fps)
  setInterval(() => {
    if (!$("#np-root").classList.contains("open")) return;
    if (state.lyrics && state.lyricsSynced) {
      // (antes exigía lastActive >= 0: si la 1ª línea llegaba antes del primer ciclo, la letra
      //  se quedaba invisible y congelada para siempre)
      updateLyricHighlight();
    } else {
      // Pantalla de respaldo sin letras: anima el pill con el compás de la música
      const heroPill = document.querySelector(".np-no-lyrics .hero-pill");
      if (heroPill && state.playing) {
        const curTime = audio.currentTime || 0;
        const cycle = (curTime % 3.0) / 3.0;
        const cut = Math.ceil(cycle * 3);
        heroPill.querySelectorAll(".inst-note").forEach((w, i) => w.classList.toggle("sung", i < cut));
        heroPill.style.setProperty("--lp", (cycle * 100).toFixed(1) + "%");
      }
    }
  }, 60);

  // guarda la reproduccion al cerrar
  window.addEventListener("beforeunload", savePlayback);

  // -------------------------------------------------------------
  // Panel de selección de modo de visualizador (con diseño grisáceo integrado y autocalibración)
  // -------------------------------------------------------------
  function buildMusicVizConfigUI() {
    const host = $("#set-music-viz-config");
    if (!host) return;

    const modes = ["bars", "waves", "ring", "particles", "pulse", "off"];
    const labels = {
      bars: "Barras",
      waves: "Olas",
      ring: "Anillo",
      particles: "Partículas",
      pulse: "Pulso",
      off: "Apagado"
    };

    let sel = state.settings.vizMode || "bars";
    if (sel === "barras") sel = "bars";
    else if (sel === "olas") sel = "waves";
    else if (sel === "anillo") sel = "ring";
    else if (sel === "particulas") sel = "particles";
    else if (sel === "pulso") sel = "pulse";
    else if (sel === "apagado") sel = "off";

    const descMap = {
      bars: "Barras simétricas con resplandor neón, picos y desvanecimiento suave.",
      waves: "Cintas de seda luminosa en pantalla con oleaje fluido reactivo a los graves.",
      ring: "Anillo estelar radial 360° con expansión circular armónica alrededor de Miku.",
      particles: "Partículas cuánticas flotantes reactivas a las frecuencias de audio.",
      pulse: "Haz de 7 hebras de fibra óptica entrelazadas con pulso acústico.",
      off: "Visualizador desactivado para un fondo oscuro limpio y estático."
    };

    const render = () => {
      const tabs = modes.map((m) => {
        const isSel = m === sel;
        // Botón activo: tono grisáceo elegante a tono con el fondo, letra blanca nítida, sin dorado
        const bg = isSel ? "rgba(255, 255, 255, 0.22)" : "rgba(255, 255, 255, 0.05)";
        const border = isSel ? "1px solid rgba(255, 255, 255, 0.35)" : "1px solid rgba(255, 255, 255, 0.12)";
        const color = isSel ? "#ffffff" : "#9aa0a6";
        const fw = isSel ? "600" : "500";
        const shadow = isSel ? "box-shadow: 0 2px 10px rgba(0,0,0,0.35);" : "";
        return `<button type="button" data-m="${m}" class="mvz-tab" style="flex:1;padding:8px 4px;font-size:12px;font-weight:${fw};border-radius:9px;border:${border};background:${bg};color:${color};cursor:pointer;transition:all .2s ease;${shadow}">${labels[m] || m}</button>`;
      }).join("");

      // Obtener configuración activa y esquema para el modo seleccionado
      const cfg = window.vizConfig ? window.vizConfig.get(sel) : {};
      const schema = (window.vizConfig && window.vizConfig.schema) || {};
      const keys = (window.vizConfig && window.vizConfig.keys && window.vizConfig.keys[sel]) || [];

      let slidersHtml = "";
      if (sel !== "off" && keys.length) {
        slidersHtml = `
          <div class="mvz-sliders" style="margin-top:10px;display:flex;flex-direction:column;gap:11px;background:rgba(255,255,255,0.035);border:1px solid rgba(255,255,255,0.08);border-radius:10px;padding:12px 14px">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:2px">
              <span style="font-size:11px;font-weight:600;text-transform:uppercase;letter-spacing:0.5px;color:rgba(255,255,255,0.65)">Personalizar ${labels[sel]}</span>
              <button type="button" id="mvz-reset-btn" style="background:none;border:none;color:#93c5fd;font-size:11px;cursor:pointer;padding:2px 6px;text-decoration:underline">Restablecer valores</button>
            </div>
            ${keys.map((k) => {
              const s = schema[k] || { label: k, min: 0, max: 100, step: 1, unit: "" };
              const val = cfg[k] !== undefined ? cfg[k] : (s.min + (s.max - s.min) / 2);
              return `
                <div class="mvz-row" style="display:flex;flex-direction:column;gap:4px">
                  <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px">
                    <span style="color:#ffffff;font-weight:500">${s.label}</span>
                    <span class="mvz-val" id="mvz-val-${k}" style="font-size:11.5px;font-weight:600;color:#ffffff;background:rgba(255,255,255,0.14);padding:1px 7px;border-radius:6px;min-width:38px;text-align:center">${val}${s.unit}</span>
                  </div>
                  <input type="range" class="mvz-slider" data-key="${k}" min="${s.min}" max="${s.max}" step="${s.step}" value="${val}" style="width:100%;height:5px;accent-color:#ffffff;cursor:pointer">
                </div>
              `;
            }).join("")}
          </div>
        `;
      }

      host.innerHTML = `
        <div style="display:flex;gap:6px;margin-bottom:10px">${tabs}</div>
        <div style="padding:9px 14px;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.09);border-radius:10px;display:flex;align-items:center;gap:10px">
          <span style="font-size:14px">⚡</span>
          <div style="font-size:11.5px;color:#cbd5e1;line-height:1.4">
            <strong style="color:#fff">${labels[sel] || sel}:</strong> ${descMap[sel] || "Sincronizado automáticamente."}
          </div>
        </div>
        ${slidersHtml}
      `;

      host.querySelectorAll(".mvz-tab").forEach((b) => {
        b.onclick = () => {
          sel = b.dataset.m;
          state.settings.vizMode = sel;
          if (window.musicalEngine) {
            window.musicalEngine.setMode(sel);
          }
          if (npViz) {
            npViz.setMode(sel);
          }
          const isRing = sel === "ring" || sel === "anillo";
          document.body.classList.toggle("miku-centro", isRing);

          // Sincronizar botones en la vista Musical si está abierta
          const modeMapRev = { bars: "barras", waves: "olas", ring: "anillo", particles: "particulas", pulse: "pulso" };
          const spanish = modeMapRev[sel] || sel;
          $$("#visualizer-modes .mode-btn").forEach((btn) => {
            btn.classList.toggle("btn-active", (btn.dataset.vmode === spanish || btn.dataset.vmode === sel));
          });

          saveSettings();
          render();
        };
      });

      // Eventos para sliders de configuración en tiempo real
      host.querySelectorAll(".mvz-slider").forEach((inp) => {
        inp.oninput = (e) => {
          const k = inp.dataset.key;
          const v = Number(e.target.value);
          const s = schema[k] || { unit: "" };
          const valEl = $(`#mvz-val-${k}`, host);
          if (valEl) valEl.textContent = `${v}${s.unit}`;
          if (window.vizConfig) {
            window.vizConfig.set(sel, k, v);
            state.settings.vizConfig = window.vizConfig.all();
            saveSettings();
          }
        };
      });

      // Botón restablecer valores por defecto del visualizador
      const rstBtn = $("#mvz-reset-btn", host);
      if (rstBtn) {
        rstBtn.onclick = () => {
          if (window.vizConfig) {
            window.vizConfig.reset(sel);
            state.settings.vizConfig = window.vizConfig.all();
            saveSettings();
            render();
          }
        };
      }
    };
    render();
  }

  // -------------------------------------------------------------
  // espectro -> visualizadores
  // -------------------------------------------------------------
  function pump() {
    const root = $("#np-root");
    const isNpOpen = root && root.classList.contains("open");

    // Optimización ultra ligera de CPU: si Now Playing está cerrado, evitar recálculos constantes de DOM y CSS
    if (isNpOpen) {
      const b = window.spectrum.bands();
      if (state.playing) {
        const beat = Math.min(1, b.bass * 1.15);
        lastBeat = beat;
        root.style.setProperty("--beat", beat.toFixed(3));
      }

      // Autocompletado del cosito de musica cuando no hay letras sincronizadas
      const nl0 = $("#nl-note-0");
      if (nl0) {
        const nl1 = $("#nl-note-1");
        const nl2 = $("#nl-note-2");
        const phase = (Date.now() % 2400) / 2400;
        nl0.classList.toggle("sung", phase >= 0.12);
        if (nl1) nl1.classList.toggle("sung", phase >= 0.45);
        if (nl2) nl2.classList.toggle("sung", phase >= 0.78);
        const heroPill = $(".np-inst-pill.hero-pill");
        if (heroPill) heroPill.style.setProperty("--lp", `${(phase * 100).toFixed(0)}%`);
      }
      if (npViz) {
        npViz.setEnergy([b.bass * b.bass, b.bass, b.treble, b.mid]);
        npViz.setBars(window.spectrum.bars(64));
        npViz.setPlaying(state.playing);
      }
    }
    requestAnimationFrame(pump);
  }

  // -------------------------------------------------------------
  // vistas / navegacion
  // -------------------------------------------------------------
  function setView(v) {
    state.currentView = v;
    $$(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === v));

    // limpia la vista generica (playlist / nube) si existia
    const dyn = $("#view-dyn");
    if (dyn) dyn.remove();

    $$(".view").forEach((s) => s.classList.add("hidden"));

    let targetBox = null;
    if (v === "home") {
      targetBox = $("#view-home");
      renderHome();
    } else if (v === "library") {
      targetBox = $("#view-library");
      renderLibrary();
    } else if (v === "downloads") {
      targetBox = $("#view-downloads");
      renderDownloadsView();
    } else {
      // vista dinamica: se construye aparte
      const section = document.createElement("section");
      section.id = "view-dyn";
      section.className = "view";
      $(".content").appendChild(section);
      targetBox = section;
    }

    if (targetBox) {
      targetBox.classList.remove("hidden");
      // Reflujo para reiniciar y reproducir la animación suave cada vez que se cambia de pestaña
      targetBox.style.animation = "none";
      void targetBox.offsetHeight;
      targetBox.style.animation = "";
    }
  }

  $$(".nav-item").forEach((b) => (b.onclick = () => setView(b.dataset.view)));

  // Botón flotante rápido para controlar el blur de la portada
  const quickBlurBtn = $("#btn-quick-blur");
  const quickBlurPopover = $("#blur-popover");
  const quickBlurInput = $("#quick-bg-blur");

  if (quickBlurBtn && quickBlurPopover) {
    quickBlurBtn.onclick = (e) => {
      e.stopPropagation();
      quickBlurPopover.classList.toggle("hidden");
    };
  }

  if (quickBlurInput) {
    quickBlurInput.oninput = (e) => {
      const v = Number(e.target.value);
      state.settings.bgBlurMenu = v;
      state.settings.bgBlur = v;
      applyBgBlurMenu(v);
      if ($("#np-root") && $("#np-root").classList.contains("open")) {
        state.settings.bgBlurViz = v;
        applyBgBlurViz(v);
      }
      if (window.api.cfg && window.api.cfg.set) {
        window.api.cfg.set("settings", state.settings);
      }
    };
  }

  document.addEventListener("click", (e) => {
    if (!e.target.closest(".blur-popover-wrap")) {
      if (quickBlurPopover) quickBlurPopover.classList.add("hidden");
    }
  });

  $("#btn-settings").onclick = () => openSettings();

  function openSettings() {
    const curMenuBlur = state.settings.bgBlurMenu ?? state.settings.bgBlur ?? 30;
    const curVizBlur = state.settings.bgBlurViz ?? 55;

    openModal(`
      <h2 class="modal-title" style="margin-top:0">Configuración</h2>

      <div class="set-tabs">
        <button class="set-tab-btn active" id="tab-btn-menu" type="button">
          ${I("settings")} <span>Menú y General</span>
        </button>
        <button class="set-tab-btn" id="tab-btn-viz" type="button">
          ${I("sparkle")} <span>Visualizador</span>
        </button>
        <button class="set-tab-btn" id="tab-btn-dl" type="button">
          ${I("download")} <span>Descargas y Offline</span>
        </button>
      </div>

      <!-- PANEL 1: MENU Y GENERAL -->
      <div id="panel-set-menu" class="set-panel">
        <h3 style="font-size:13.5px;font-weight:700;margin:0 0 10px;color:#fff">Estilo Visual y Fondo de la App</h3>
        <div class="set-row">
          <label for="set-home-bg-mode">Tema de la interfaz / Fondo</label>
          <select id="set-home-bg-mode" style="background:#16191b;color:#fff;border:1px solid rgba(255,255,255,.18);border-radius:8px;padding:6px 10px;outline:none;cursor:pointer">
            <option value="ytmusic" ${state.settings.homeBgMode === "ytmusic" ? "selected" : ""}>Modo YouTube Music (Por defecto / Neutro sólido)</option>
            <option value="dynamic" ${state.settings.homeBgMode === "dynamic" ? "selected" : ""}>Modo Dinámico (Colores de la carátula y blur)</option>
            <option value="custom" ${state.settings.homeBgMode === "custom" ? "selected" : ""}>Foto o GIF personalizado</option>
          </select>
        </div>

        <!-- Información Modo YouTube Music -->
        <div id="home-bg-ytmusic-wrap" style="margin-top:10px;padding:12px 14px;background:rgba(255,255,255,.02);border:1px solid rgba(255,255,255,.08);border-radius:10px">
          <div style="font-size:12px;font-weight:600;color:#dfe4e5;margin-bottom:4px">Modo YouTube Music oficial:</div>
          <div style="font-size:11.5px;color:var(--muted);line-height:1.5">
            Fondo negro mate profundo (#030303), búsqueda y resultados sólidos en carbón (#212121), y acento carmesí en pestañas activas. Máximo rendimiento y cero distracciones visuales.
          </div>
        </div>

        <!-- Opciones para Carátula Dinámica -->
        <div id="home-bg-dynamic-wrap" style="margin-top:10px;padding:12px 14px;background:rgba(255,255,255,.02);border:1px solid rgba(255,255,255,.08);border-radius:10px">
          <div style="font-size:12px;font-weight:600;color:#dfe4e5;margin-bottom:8px">Ajuste de Carátula Dinámica:</div>
          <div class="set-row" style="flex-direction:column;align-items:flex-start;gap:6px">
            <div style="display:flex;justify-content:space-between;width:100%;align-items:center">
              <label for="set-bg-blur-menu" style="font-size:12px;font-weight:500">Desenfoque de la carátula (Blur)</label>
              <span id="set-bg-blur-menu-val" class="set-badge">${curMenuBlur}px</span>
            </div>
            <input type="range" id="set-bg-blur-menu" min="0" max="70" step="1" value="${curMenuBlur}" style="width:100%;cursor:pointer;accent-color:#fff" />
            <div style="display:flex;justify-content:space-between;width:100%;font-size:11px;color:var(--muted)">
              <span>0px (Nítida / Sin blur)</span>
              <span>30px (Recomendado)</span>
              <span>70px (Muy difuminada)</span>
            </div>
          </div>
        </div>

        <!-- Opciones para Foto o GIF Personalizado (SIEMPRE VISIBLE) -->
        <div id="home-bg-custom-wrap" style="margin-top:10px;padding:14px;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.1);border-radius:12px">
          <label style="font-size:12px;font-weight:600;color:#dfe4e5;display:block;margin-bottom:6px">Foto o GIF Personalizado:</label>
          <div style="font-size:11.5px;color:#cbd5d8;background:rgba(255,255,255,.04);border:1px solid rgba(255,255,255,.1);border-radius:8px;padding:8px 10px;margin-bottom:10px;line-height:1.5">
            💡 <b>Recomendado:</b> Para imágenes o GIFs de internet, usa enlaces directos que terminen en <b>.png</b>, <b>.jpg</b> o <b>.gif</b> (servicios recomendados: <b>Postimages</b> / i.postimg.cc o Imgur). Las imágenes de tu PC se guardan dentro de la app y funcionan sin conexión y en cualquier computadora.
          </div>
          <div style="display:flex;gap:8px;margin-bottom:10px">
            <input type="text" id="set-home-bg-url" value="${esc(state.settings.homeBgCustomUrl || '')}" placeholder="https://i.postimg.cc/.../fondo.jpg o elige una imagen/GIF de tu PC" style="flex:1;background:rgba(0,0,0,.45);color:#fff;border:1px solid rgba(255,255,255,.14);border-radius:8px;padding:8px 12px;font-size:12px" />
            <button class="btn-ghost" id="btn-browse-home-bg" type="button" style="white-space:nowrap;padding:7px 14px;font-size:12px;cursor:pointer">Examinar...</button>
            <button class="btn-ghost" id="btn-clear-home-bg" type="button" title="Quitar imagen personalizada" style="white-space:nowrap;padding:7px 12px;font-size:12px;cursor:pointer;color:#ff6b6b;border-color:rgba(255,107,107,0.3)">Quitar</button>
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px">
            <label for="set-home-bg-blur" style="font-size:12px;font-weight:600;color:#dfe4e5">Desenfoque del fondo (Blur)</label>
            <span id="set-home-bg-blur-val" class="set-badge">${state.settings.homeBgCustomBlur ?? 0}px</span>
          </div>
          <input type="range" id="set-home-bg-blur" min="0" max="50" step="1" value="${state.settings.homeBgCustomBlur ?? 0}" style="width:100%;cursor:pointer;accent-color:#fff;margin:6px 0 10px" />

          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px">
            <label for="set-home-bg-brightness" style="font-size:12px;font-weight:600;color:#dfe4e5">Brillo de la imagen</label>
            <span id="set-home-bg-brightness-val" class="set-badge">${state.settings.homeBgCustomBrightness ?? 95}%</span>
          </div>
          <input type="range" id="set-home-bg-brightness" min="30" max="140" step="1" value="${state.settings.homeBgCustomBrightness ?? 95}" style="width:100%;cursor:pointer;accent-color:#fff;margin:6px 0 10px" />

          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:4px">
            <label for="set-home-bg-scale" style="font-size:12px;font-weight:600;color:#dfe4e5">Escala / Zoom del fondo (Predeterminado: Sin acercar)</label>
            <span id="set-home-bg-scale-val" class="set-badge">${state.settings.homeBgCustomScale ?? 100}%</span>
          </div>
          <input type="range" id="set-home-bg-scale" min="100" max="160" step="1" value="${state.settings.homeBgCustomScale ?? 100}" style="width:100%;cursor:pointer;accent-color:#fff;margin:6px 0 10px" />
          <div style="display:flex;justify-content:space-between;width:100%;font-size:11px;color:var(--muted);margin-top:-6px;margin-bottom:10px">
            <span>100% (Completo / Sin acercar)</span>
            <span>130%</span>
            <span>160% (Acercado)</span>
          </div>

          <div id="home-bg-preview-box" class="custom-bg-preview-wrap">
            ${state.settings.homeBgCustomUrl ? `<img id="home-bg-preview-img" src="${esc(state.settings.homeBgCustomUrl)}" class="custom-bg-preview-img" style="filter:blur(${state.settings.homeBgCustomBlur ?? 0}px) brightness(${(state.settings.homeBgCustomBrightness ?? 65)/100})" alt="Vista previa del fondo">` : '<span class="muted" style="font-size:11.5px">Sin imagen seleccionada (se usará el fondo oscuro por defecto)</span>'}
          </div>

          <!-- Caja de Requisitos de la imagen -->
          <div class="spec-box">
            <div class="spec-box-title">
              <span>🖼️</span> Requisitos recomendados para que tu fondo se vea espectacular:
            </div>
            <div class="spec-list">
              <div class="spec-item">
                <span class="spec-icon">📐</span>
                <div class="spec-text"><strong>Resolución ideal:</strong> 1920×1080 (Full HD), 2560×1440 (2K) o 4K (relación de aspecto 16:9 panorámica para cubrir toda la pantalla sin bandas negras).</div>
              </div>
              <div class="spec-item">
                <span class="spec-icon">📁</span>
                <div class="spec-text"><strong>Formatos soportados:</strong> JPG, JPEG, PNG, WebP y GIF animado.</div>
              </div>
              <div class="spec-item">
                <span class="spec-icon">⚖️</span>
                <div class="spec-text"><strong>Tamaño de archivo:</strong> Entre 500 KB y 6 MB (permite carga instantánea al abrir la app sin consumir memoria extra).</div>
              </div>
              <div class="spec-item">
                <span class="spec-icon">🎨</span>
                <div class="spec-text"><strong>Estilo y contraste:</strong> Recomendadas imágenes oscuras o con degradados suaves (wallpapers anime, paisajes nocturnos, cyberpunk o minimalistas) para que las tarjetas de canciones y textos blancos destaquen con total claridad.</div>
              </div>
            </div>
            <div class="spec-tip">
              <strong>💡 Consejo pro:</strong> Si tu imagen es muy clara o tiene mucho detalle, ajusta el <em>Desenfoque</em> a 10-15px o el <em>Brillo</em> a 50-60% para que la interfaz se lea perfectamente.
            </div>
          </div>
        </div>

        <h3 style="font-size:13.5px;font-weight:700;margin:18px 0 10px;color:#fff;border-top:1px solid rgba(255,255,255,.08);padding-top:14px">Diseño de Interfaz</h3>
        <div class="set-row">
          <div>
            <div style="font-weight:600">Diseño sin divisiones (minimalista)</div>
            <div style="font-size:11.5px;color:var(--muted)">Elimina las líneas y barras oscuras que separan el buscador, el menú lateral y el reproductor</div>
          </div>
          <input type="checkbox" id="set-seamless" ${state.settings.seamlessBorders !== false ? "checked" : ""} />
        </div>
        <div class="set-row">
          <div>
            <div style="font-weight:600">Carteles y consejos de velocidad (0ms)</div>
            <div style="font-size:11.5px;color:var(--muted)">Muestra avisos informativos sobre la reproducción instantánea en el menú y playlists</div>
          </div>
          <input type="checkbox" id="set-speed-tips" ${state.settings.showSpeedTips !== false ? "checked" : ""} />
        </div>

        <h3 style="font-size:13.5px;font-weight:700;margin:18px 0 10px;color:#fff;border-top:1px solid rgba(255,255,255,.08);padding-top:14px">Comportamiento</h3>
        <div class="set-row">
          <label>Abrir visualizador (pantalla completa) al dar play</label>
          <input type="checkbox" id="set-fs" ${state.settings.fullscreenOnPlay ? "checked" : ""} />
        </div>

        <h3 style="font-size:13.5px;font-weight:700;margin:18px 0 10px;color:#fff;border-top:1px solid rgba(255,255,255,.08);padding-top:14px">Vincular Estado con Discord</h3>

        <!-- Tarjeta de Cuenta Vinculada -->
        <div id="discord-account-card" style="padding:12px 14px;background:rgba(88,101,242,.08);border:1px solid rgba(88,101,242,.25);border-radius:12px;margin-bottom:12px">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px">
            <div style="display:flex;align-items:center;gap:12px">
              <div id="discord-user-avatar-wrap" style="width:42px;height:42px;border-radius:50%;background:#202225;display:flex;align-items:center;justify-content:center;overflow:hidden;border:2px solid rgba(255,255,255,.1)">
                <span id="discord-user-avatar-placeholder" style="font-size:18px">🎧</span>
                <img id="discord-user-avatar-img" src="" style="width:100%;height:100%;object-fit:cover;display:none" alt="Discord Avatar" />
              </div>
              <div>
                <div id="discord-user-name" style="font-weight:700;font-size:13px;color:#fff">Comprobando cuenta...</div>
                <div id="discord-user-sub" style="font-size:11px;color:#a5b4fc">Conexión directa local (Sin Developer Portal)</div>
              </div>
            </div>
            <button type="button" id="btn-reconnect-discord" class="btn-ghost" style="padding:6px 12px;font-size:11.5px;cursor:pointer;white-space:nowrap">🔄 Reconectar</button>
          </div>
        </div>

        <div class="set-row">
          <label>Mostrar música en estado de Discord</label>
          <input type="checkbox" id="set-discord" ${state.settings.discordEnabled !== false ? "checked" : ""} />
        </div>

        <div class="set-row">
          <label>Tipo de presencia en Discord</label>
          <select id="set-discord-type" style="background:#16191b;color:#fff;border:1px solid rgba(255,255,255,.18);border-radius:8px;padding:6px 10px;font-size:12px;cursor:pointer">
            <option value="2" ${state.settings.discordActivityType !== 0 ? "selected" : ""}>🎵 Escuchando música (Estilo Spotify - Tipo 2, compatible con juegos)</option>
            <option value="0" ${state.settings.discordActivityType === 0 ? "selected" : ""}>🎮 Jugando (Estilo Clásico - Tipo 0)</option>
          </select>
        </div>

        <div class="set-row" style="flex-direction:column;align-items:flex-start;gap:8px">
          <label style="font-weight:600">Personalizar Carátula / Logo en Discord:</label>
          <div style="font-size:11.5px;color:var(--muted);line-height:1.4">
            Por defecto muestra la portada de la canción actual. Si quieres mostrar tu propio logo o imagen fija personalizada, pega aquí el enlace directo:
          </div>
          <div style="display:flex;gap:10px;width:100%">
            <input type="text" id="set-discord-large" value="${esc(state.settings.discordLargeImage || "")}" placeholder="En blanco = Portada automática, o pega https://i.postimg.cc/.../foto.jpg" style="flex:1" />
          </div>
          <div id="discord-img-preview-wrap" style="display:flex;align-items:center;gap:10px;margin-top:2px">
            <span style="font-size:11.5px;color:var(--muted)">Vista previa:</span>
            <img id="discord-img-preview" src="" style="width:40px;height:40px;border-radius:8px;object-fit:cover;background:#14171f;border:1px solid rgba(255,255,255,.16);display:none" alt="Preview" />
            <span id="discord-img-preview-hint" style="font-size:11.5px;color:#ffffff">Automática de la canción</span>
          </div>

          <!-- Guía para subir imagen a Postimages y usar enlace terminado en .jpg -->
          <div style="width:100%;margin-top:4px;padding:12px 14px;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.18);border-radius:10px;font-size:11.5px;color:#ffffff;line-height:1.5">
            <div style="font-weight:700;color:#ffffff;margin-bottom:4px;display:flex;align-items:center;gap:6px">
              <span>💡</span> ¿Cómo subir tu propio logo o imagen a Discord?
            </div>
            <span>
              Para que Discord muestre tu imagen sin necesidad de Developer Portal:
            </span>
            <ol style="margin:6px 0 4px 18px;padding:0">
              <li>Entra a un host gratuito de imágenes como <b style="color:#fff">Postimages</b> (<code>postimages.org</code>) o Imgur y sube tu foto o logo.</li>
              <li>Copia el enlace que dice <b style="color:#fff">«Enlace directo»</b> (el que termina con extensión <b style="color:#ffffff;text-decoration:underline">.jpg</b> o <b style="color:#ffffff;text-decoration:underline">.png</b>).</li>
              <li>Pégalo en la casilla de arriba y tu estado en Discord se actualizará al instante.</li>
            </ol>
          </div>
        </div>

        <div class="set-row">
          <label>Texto principal (details)</label>
          <input type="text" id="set-discord-details" value="${esc(state.settings.discordDetails || "{title}")}" placeholder="{title}" style="background:#16191b;color:#fff;border:1px solid rgba(255,255,255,.14);border-radius:8px;padding:6px 10px;font-size:12px;width:180px" />
        </div>
        <div class="set-row">
          <label>Texto secundario (state)</label>
          <input type="text" id="set-discord-state" value="${esc(state.settings.discordState || "{artist}")}" placeholder="{artist}" style="background:#16191b;color:#fff;border:1px solid rgba(255,255,255,.14);border-radius:8px;padding:6px 10px;font-size:12px;width:180px" />
        </div>

        <div class="set-row">
          <label>Mostrar botón para abrir la canción en Discord</label>
          <input type="checkbox" id="set-discord-btns" ${state.settings.discordButtons !== false ? "checked" : ""} />
        </div>
        <div class="set-row">
          <label>Texto del botón (reproducir)</label>
          <input type="text" id="set-discord-btn1" value="${esc(state.settings.discordBtn1Label || "▶ Escuchar canción")}" style="background:#16191b;color:#fff;border:1px solid rgba(255,255,255,.14);border-radius:8px;padding:6px 10px;font-size:12px;width:180px" />
        </div>

        <div style="display:flex;align-items:center;gap:10px;margin-top:10px">
          <button type="button" id="btn-test-discord" class="btn-ghost" style="padding:6px 14px;font-size:12px;cursor:pointer">⚡ Probar estado en Discord ahora</button>
          <span id="discord-test-result" style="font-size:11.5px"></span>
        </div>

        <!-- Conexión Universal y Permanente (Protegida) -->
        <div style="margin-top:12px;padding:10px 14px;background:rgba(255,255,255,.03);border-radius:10px;border:1px solid rgba(255,255,255,.08);display:flex;align-items:center;justify-content:space-between;gap:10px">
          <div>
            <div style="font-size:12px;font-weight:600;color:#fff;display:flex;align-items:center;gap:6px">
              <span>🔒</span> Conexión de Discord
              <span style="font-size:10px;padding:2px 7px;border-radius:4px;background:rgba(74,222,128,.15);color:#4ade80;font-weight:700">UNIVERSAL Y PERMANENTE</span>
            </div>
            <div style="font-size:11px;color:#94a3b8;margin-top:3px">Protegido contra modificaciones. Funciona directamente en cualquier PC sin necesidad de configurar Developer Portal ni crear bots.</div>
          </div>
          <input type="hidden" id="set-discord-id" value="463097721130188830" />
        </div>

        <!-- Sección Last.fm opcional -->
        <h3 style="font-size:13.5px;font-weight:700;margin:18px 0 10px;color:#fff;border-top:1px solid rgba(255,255,255,.08);padding-top:14px">Vinculación con Last.fm (Opcional)</h3>
        <div style="padding:12px 14px;background:rgba(186,0,0,.08);border:1px solid rgba(186,0,0,.25);border-radius:12px;margin-bottom:12px">
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:10px">
            <span style="font-size:20px;color:#d51007">🔴</span>
            <div>
              <div style="font-weight:700;font-size:13px;color:#fff">Scrobbler de Last.fm</div>
              <div style="font-size:11px;color:#fca5a5">Registra tu música para bots de Discord (.fm) y tu perfil de Last.fm</div>
            </div>
          </div>
          <div class="set-row">
            <label>Activar integración Last.fm</label>
            <input type="checkbox" id="set-lastfm-enabled" ${state.settings.lastfmEnabled ? "checked" : ""} />
          </div>
          <div class="set-row" style="margin-bottom:0">
            <label>Usuario de Last.fm</label>
            <input type="text" id="set-lastfm-user" value="${esc(state.settings.lastfmUser || "")}" placeholder="TuUsuarioLastFM" style="background:#16191b;color:#fff;border:1px solid rgba(255,255,255,.14);border-radius:8px;padding:6px 10px;font-size:12px;width:180px" />
          </div>
        </div>
      </div>

      <!-- PANEL 2: VISUALIZADOR -->
      <div id="panel-set-viz" class="set-panel hidden">
        <h3 style="font-size:13.5px;font-weight:700;margin:0 0 10px;color:#fff">Fondo del Visualizador (Pantalla completa)</h3>
        <div class="set-row" style="flex-direction:column;align-items:flex-start;gap:8px">
          <div style="display:flex;justify-content:space-between;width:100%;align-items:center">
            <label for="set-bg-blur-viz" style="font-weight:600">Desenfoque de fondo en el visualizador (Blur)</label>
            <span id="set-bg-blur-viz-val" class="set-badge">${curVizBlur}px</span>
          </div>
          <input type="range" id="set-bg-blur-viz" min="0" max="100" step="1" value="${curVizBlur}" style="width:100%;cursor:pointer;accent-color:#fff" />
          <div style="display:flex;justify-content:space-between;width:100%;font-size:11px;color:var(--muted)">
            <span>0px (Nítida / Sin blur)</span>
            <span>55px (Recomendado)</span>
            <span>100px (Extra difuminado)</span>
          </div>
        </div>

        <h3 style="font-size:13.5px;font-weight:700;margin:18px 0 10px;color:#fff;border-top:1px solid rgba(255,255,255,.08);padding-top:14px">Modo del Visualizador Musical</h3>
        <div style="font-size:11.5px;color:var(--muted);margin:-4px 0 10px">Elige el estilo visual para tus canciones. Calibrado y sincronizado automáticamente a cualquier ritmo:</div>
        <div id="set-music-viz-config"></div>

        <h3 style="font-size:13.5px;font-weight:700;margin:18px 0 10px;color:#fff;border-top:1px solid rgba(255,255,255,.08);padding-top:14px">Personaje animado (Miku / Klee / GIF)</h3>
        <div class="set-row">
          <label>Mostrar personaje bailando en el visualizador</label>
          <input type="checkbox" id="set-miku" ${state.settings.miku !== false ? "checked" : ""} />
        </div>
        <div class="set-row">
          <label>Tipo de animación</label>
          <select id="set-miku-type" style="background:#16191b;color:#fff;border:1px solid rgba(255,255,255,.18);border-radius:8px;padding:6px 10px;outline:none;cursor:pointer">
            <option value="default" ${state.settings.mikuType !== "custom" ? "selected" : ""}>Sprite clásico (Miku / Klee al ritmo de la música)</option>
            <option value="custom" ${state.settings.mikuType === "custom" ? "selected" : ""}>GIF personalizado</option>
          </select>
        </div>
        <div id="miku-custom-wrap" style="${state.settings.mikuType === 'custom' ? '' : 'display:none;'}margin-top:10px;padding:12px;background:rgba(255,255,255,.03);border:1px solid rgba(255,255,255,.1);border-radius:12px">
          <label style="font-size:12px;font-weight:600;color:#dfe4e5;display:block;margin-bottom:4px">Selecciona tu GIF o WebP animado:</label>
          <small style="display:block;color:#8b9496;margin-bottom:8px;font-size:11px">Cumple las mismas condiciones que Miku: baila al ritmo de la música y se congela en su pose actual al pausar.</small>
          <div style="display:flex;gap:8px;margin-bottom:8px">
            <input type="text" id="set-miku-url" value="${esc(state.settings.mikuCustomGif || '')}" placeholder="https://... o elige un archivo de tu PC" style="flex:1;background:rgba(0,0,0,.45);color:#fff;border:1px solid rgba(255,255,255,.14);border-radius:8px;padding:8px 12px;font-size:12px" />
            <button class="btn-ghost" id="btn-browse-gif" type="button" style="white-space:nowrap;padding:7px 14px;font-size:12px;cursor:pointer">Examinar...</button>
          </div>
          <div id="miku-preview" style="text-align:center;margin-top:10px;min-height:60px;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.25);border-radius:8px;padding:8px">
            ${state.settings.mikuCustomGif ? `<img src="${esc(state.settings.mikuCustomGif)}" style="max-height:85px;max-width:140px;border-radius:8px;object-fit:contain" alt="Vista previa">` : '<span class="muted" style="font-size:11.5px">Sin GIF seleccionado</span>'}
          </div>

          <!-- Caja de Requisitos del GIF -->
          <div class="spec-box">
            <div class="spec-box-title">
              <span>✨</span> Requisitos recomendados para tu personaje animado:
            </div>
            <div class="spec-list">
              <div class="spec-item">
                <span class="spec-icon">🎭</span>
                <div class="spec-text"><strong>Fondo transparente (Alpha):</strong> Esencial que el archivo (.gif o .webp) tenga transparencia real para que el personaje se recorte limpio sobre la barra de espectro y no aparezca un recuadro blanco o negro.</div>
              </div>
              <div class="spec-item">
                <span class="spec-icon">📐</span>
                <div class="spec-text"><strong>Dimensiones sugeridas:</strong> Entre 120×120 px y 300×300 px (cuadrado 1:1 o vertical 3:4). SwiftTube lo escala dinámicamente según el ritmo sin deformar la silueta.</div>
              </div>
              <div class="spec-item">
                <span class="spec-icon">⚡</span>
                <div class="spec-text"><strong>Peso ligero:</strong> Menor a 3 MB (ideal &lt; 1.5 MB) para garantizar baile fluido a 60 FPS sin retrasos ni consumo excesivo de memoria.</div>
              </div>
              <div class="spec-item">
                <span class="spec-icon">🔄</span>
                <div class="spec-text"><strong>Bucle infinito (Loop):</strong> El archivo debe estar exportado con animación continua y ritmo constante (~110-130 BPM) para sincronizar naturalmente con el compás de las canciones.</div>
              </div>
              <div class="spec-item">
                <span class="spec-icon">⏸️</span>
                <div class="spec-text"><strong>Comportamiento interactivo:</strong> Salta con los graves de la música y, al pausar la canción, se congela de inmediato en su fotograma actual.</div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- PANEL 3: DESCARGAS Y OFFLINE -->
      <div id="panel-set-dl" class="set-panel hidden">
        <h3 style="font-size:13.5px;font-weight:700;margin:0 0 10px;color:#fff">Almacenamiento y Modo Offline (0ms)</h3>
        <p style="font-size:12px;color:var(--muted);line-height:1.5;margin-bottom:14px">
          Las canciones y playlists descargadas se reproducen al instante (0ms de latencia) directamente desde tu equipo, sin buffer, sin caídas de conexión y sin esperas.
        </p>

        <div style="background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.1);border-radius:12px;padding:14px;margin-bottom:16px">
          <div style="display:flex;justify-content:space-between;margin-bottom:8px">
            <span style="font-size:12.5px;color:var(--muted)">Canciones descargadas:</span>
            <span id="dl-stat-count" style="font-weight:700;color:#fff;font-size:13px">Cargando...</span>
          </div>
          <div style="display:flex;justify-content:space-between;margin-bottom:8px">
            <span style="font-size:12.5px;color:var(--muted)">Espacio en disco ocupado:</span>
            <span id="dl-stat-size" style="font-weight:700;color:#fff;font-size:13px">...</span>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:12px;padding-top:10px;border-top:1px solid rgba(255,255,255,0.06)">
            <span style="font-size:11px;color:var(--muted);word-break:break-all" id="dl-stat-dir">Carpeta: %APPDATA%/SwiftTube/downloads</span>
            <button class="btn-ghost" id="btn-open-dl-folder" type="button" style="padding:5px 10px;font-size:11.5px;white-space:nowrap;margin-left:8px">Abrir carpeta</button>
          </div>
        </div>

        <h3 style="font-size:13.5px;font-weight:700;margin:18px 0 10px;color:#fff;border-top:1px solid rgba(255,255,255,.08);padding-top:14px">Gestión de espacio</h3>
        <div class="set-row" style="align-items:center;justify-content:space-between">
          <div>
            <div style="font-weight:600">Borrar todas las descargas</div>
            <div style="font-size:11.5px;color:var(--muted)">Libera todo el espacio en disco. Tus playlists y canciones seguirán intactas para escuchar online.</div>
          </div>
          <button class="btn-ghost" id="btn-clear-all-dl" type="button" style="color:#ff6b6b;border-color:rgba(255,107,107,0.3);padding:7px 14px;font-size:12px">Borrar todo</button>
        </div>
      </div>

      <div class="modal-row" style="margin-top:24px;justify-content:flex-end;gap:10px">
        <button class="btn-ghost" id="set-cancel">Cerrar</button>
        <button class="btn-primary" id="set-ok">Guardar cambios</button>
      </div>`, "settings");

    // Pestañas Menú vs Visualizador vs Descargas
    const tabMenuBtn = $("#tab-btn-menu");
    const tabVizBtn = $("#tab-btn-viz");
    const tabDlBtn = $("#tab-btn-dl");
    const panelMenu = $("#panel-set-menu");
    const panelViz = $("#panel-set-viz");
    const panelDl = $("#panel-set-dl");

    async function refreshDlStats() {
      try {
        const stats = await window.api.dl.stats();
        const countEl = $("#dl-stat-count");
        const sizeEl = $("#dl-stat-size");
        const dirEl = $("#dl-stat-dir");
        if (countEl) countEl.textContent = `${stats.count} canción${stats.count === 1 ? '' : 'es'}`;
        if (sizeEl) sizeEl.textContent = `${(stats.size / (1024 * 1024)).toFixed(1)} MB`;
        if (dirEl) dirEl.textContent = stats.dir ? `Carpeta: ${stats.dir}` : "";
      } catch (e) {
        console.error("Error al obtener estadísticas de descarga:", e);
      }
    }

    function selectTab(btn, panel) {
      [tabMenuBtn, tabVizBtn, tabDlBtn].forEach(b => b && b.classList.remove("active"));
      [panelMenu, panelViz, panelDl].forEach(p => p && p.classList.add("hidden"));
      if (btn) btn.classList.add("active");
      if (panel) panel.classList.remove("hidden");
    }

    if (tabMenuBtn && panelMenu) tabMenuBtn.onclick = () => selectTab(tabMenuBtn, panelMenu);
    if (tabVizBtn && panelViz) tabVizBtn.onclick = () => selectTab(tabVizBtn, panelViz);
    if (tabDlBtn && panelDl) {
      tabDlBtn.onclick = () => {
        selectTab(tabDlBtn, panelDl);
        refreshDlStats();
      };
    }

    const btnOpenDlFolder = $("#btn-open-dl-folder");
    if (btnOpenDlFolder) {
      btnOpenDlFolder.onclick = async () => {
        try {
          await window.api.dl.openFolder();
        } catch (err) {
          console.error("Error abriendo carpeta:", err);
        }
      };
    }

    const btnClearAllDl = $("#btn-clear-all-dl");
    if (btnClearAllDl) {
      btnClearAllDl.onclick = async () => {
        if (confirm("¿Estás seguro de que deseas eliminar TODOS los audios descargados en este equipo?\n\nSe liberará todo el espacio en disco. Tus canciones y playlists seguirán existiendo con normalidad.")) {
          btnClearAllDl.disabled = true;
          btnClearAllDl.textContent = "Borrando...";
          try {
            await window.api.dl.clearAll();
            state.downloadedIds = {};
            document.querySelectorAll(".tr-dl-btn").forEach((btn) => {
              btn.classList.remove("downloaded", "loading");
              btn.innerHTML = I("download");
              btn.title = "Descargar canción (reproducir al instante sin espera)";
            });
            document.querySelectorAll(".track-dl-badge").forEach((b) => b.remove());
            updateNpDownloadBtn();
            await refreshDlStats();
          } catch (e) {
            console.error("Error al borrar descargas:", e);
          } finally {
            btnClearAllDl.disabled = false;
            btnClearAllDl.textContent = "Borrar todo";
          }
        }
      };
    }

    // Eventos inmediatos del modal
    const typeSelect = $("#set-miku-type");
    const customWrap = $("#miku-custom-wrap");
    const urlInput = $("#set-miku-url");
    const preview = $("#miku-preview");
    const setMenuBlurInput = $("#set-bg-blur-menu");
    const setVizBlurInput = $("#set-bg-blur-viz");
    const setAudioSensInput = $("#set-audio-sens");
    const setAudioSensVal = $("#set-audio-sens-val");
    const setSeamlessInput = $("#set-seamless");
    const setSpeedTipsInput = $("#set-speed-tips");

    if (setAudioSensInput) {
      setAudioSensInput.oninput = (e) => {
        const val = parseInt(e.target.value);
        if (setAudioSensVal) setAudioSensVal.textContent = `${val}%`;
        state.settings.audioSensitivity = val;
        if (window.spectrum && typeof window.spectrum.setSensitivity === "function") {
          window.spectrum.setSensitivity(val);
        }
      };
    }

    buildMusicVizConfigUI();

    // Fondo personalizado del inicio
    const homeBgModeSelect = $("#set-home-bg-mode");
    const homeBgYtMusicWrap = $("#home-bg-ytmusic-wrap");
    const homeBgDynamicWrap = $("#home-bg-dynamic-wrap");
    const homeBgCustomWrap = $("#home-bg-custom-wrap");
    const homeBgUrlInput = $("#set-home-bg-url");
    const homeBgBlurInput = $("#set-home-bg-blur");
    const homeBgBrightInput = $("#set-home-bg-brightness");
    const homeBgScaleInput = $("#set-home-bg-scale");
    const homeBgBlurVal = $("#set-home-bg-blur-val");
    const homeBgBrightVal = $("#set-home-bg-brightness-val");
    const homeBgScaleVal = $("#set-home-bg-scale-val");
    const homeBgPreviewBox = $("#home-bg-preview-box");
    const btnBrowseHomeBg = $("#btn-browse-home-bg");
    const btnClearHomeBg = $("#btn-clear-home-bg");

    function updateBgWrappers(mode) {
      const m = mode || state.settings.homeBgMode || "ytmusic";
      if (homeBgYtMusicWrap) homeBgYtMusicWrap.style.display = m === "ytmusic" ? "block" : "none";
      if (homeBgDynamicWrap) homeBgDynamicWrap.style.display = m === "dynamic" ? "block" : "none";
      if (homeBgCustomWrap) homeBgCustomWrap.style.display = m === "custom" ? "block" : "none";
    }
    updateBgWrappers(state.settings.homeBgMode);

    let bgPreviewRaf = null;
    function scheduleCustomBgPreview() {
      if (bgPreviewRaf) cancelAnimationFrame(bgPreviewRaf);
      bgPreviewRaf = requestAnimationFrame(() => {
        updateCustomBgPreview();
      });
    }

    function updateCustomBgPreview() {
      const url = homeBgUrlInput ? homeBgUrlInput.value.trim() : "";
      const blur = homeBgBlurInput ? Number(homeBgBlurInput.value) : 0;
      const bright = homeBgBrightInput ? Number(homeBgBrightInput.value) : 95;
      const scale = homeBgScaleInput ? Number(homeBgScaleInput.value) : (state.settings.homeBgCustomScale ?? 100);
      if (homeBgBlurVal) homeBgBlurVal.textContent = `${blur}px`;
      if (homeBgBrightVal) homeBgBrightVal.textContent = `${bright}%`;
      if (homeBgScaleVal) homeBgScaleVal.textContent = `${scale}%`;

      if (state.settings.homeBgMode === "custom") {
        document.documentElement.style.setProperty("--bg-custom-blur", `${blur}px`);
        document.documentElement.style.setProperty("--bg-custom-brightness", `${bright / 100}`);
        document.documentElement.style.setProperty("--bg-custom-scale", `${scale / 100}`);
      }

      if (homeBgPreviewBox) {
        if (url) {
          let previewImg = $("#home-bg-preview-img");
          if (previewImg && previewImg.getAttribute("data-src") === url) {
            previewImg.style.filter = `blur(${blur}px) brightness(${bright / 100})`;
          } else {
            homeBgPreviewBox.innerHTML = `<img id="home-bg-preview-img" data-src="${esc(url)}" src="${esc(url)}" class="custom-bg-preview-img" style="filter:blur(${blur}px) brightness(${bright / 100})" alt="Vista previa">`;
          }
        } else {
          homeBgPreviewBox.innerHTML = '<span class="muted" style="font-size:11.5px">Sin imagen seleccionada (se usará el fondo oscuro por defecto)</span>';
        }
      }
    }

    if (homeBgModeSelect) {
      homeBgModeSelect.onchange = () => {
        const val = homeBgModeSelect.value;
        state.settings.homeBgMode = val;
        updateBgWrappers(val);
        applyHomeBackground();
        saveSettings();
      };
    }

    if (homeBgUrlInput) {
      homeBgUrlInput.oninput = () => {
        state.settings.homeBgCustomUrl = homeBgUrlInput.value.trim();
        scheduleCustomBgPreview();
        if (state.settings.homeBgMode === "custom") {
          applyHomeBackground();
        }
      };
    }
    if (homeBgBlurInput) {
      homeBgBlurInput.oninput = () => {
        const val = Number(homeBgBlurInput.value);
        state.settings.homeBgCustomBlur = val;
        document.documentElement.style.setProperty("--bg-custom-blur", `${val}px`);
        if (homeBgBlurVal) homeBgBlurVal.textContent = `${val}px`;
        scheduleCustomBgPreview();
      };
    }
    if (homeBgBrightInput) {
      homeBgBrightInput.oninput = () => {
        const val = Number(homeBgBrightInput.value);
        state.settings.homeBgCustomBrightness = val;
        document.documentElement.style.setProperty("--bg-custom-brightness", `${val / 100}`);
        if (homeBgBrightVal) homeBgBrightVal.textContent = `${val}%`;
        scheduleCustomBgPreview();
      };
    }
    if (homeBgScaleInput) {
      homeBgScaleInput.oninput = () => {
        const val = Number(homeBgScaleInput.value);
        state.settings.homeBgCustomScale = val;
        document.documentElement.style.setProperty("--bg-custom-scale", `${val / 100}`);
        if (homeBgScaleVal) homeBgScaleVal.textContent = `${val}%`;
        scheduleCustomBgPreview();
      };
    }

    const applyPickedBg = (pickedUrl) => {
      if (!pickedUrl) return;
      if (homeBgUrlInput) homeBgUrlInput.value = pickedUrl;
      if (homeBgModeSelect) homeBgModeSelect.value = "custom";
      state.settings.homeBgMode = "custom";
      state.settings.homeBgCustomUrl = pickedUrl;
      updateBgWrappers("custom");
      scheduleCustomBgPreview();
      applyHomeBackground(pickedUrl);
      saveSettings();
    };

    const pickFileViaInput = (accept, cb) => {
      let fi = document.getElementById("hidden-global-file-picker");
      if (!fi) {
        fi = document.createElement("input");
        fi.type = "file";
        fi.id = "hidden-global-file-picker";
        fi.style.display = "none";
        document.body.appendChild(fi);
      }
      fi.accept = accept;
      fi.onchange = (ev) => {
        const file = ev.target.files && ev.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (re) => {
          if (re.target && re.target.result) cb(re.target.result);
        };
        reader.readAsDataURL(file);
      };
      fi.click();
    };

    if (btnBrowseHomeBg) {
      btnBrowseHomeBg.onclick = async () => {
        try {
          if (window.api && window.api.util && window.api.util.pickImage) {
            const pickedUrl = await window.api.util.pickImage();
            if (pickedUrl) {
              applyPickedBg(pickedUrl);
              return;
            }
          } else {
            pickFileViaInput("image/png,image/jpeg,image/webp,image/gif", applyPickedBg);
          }
        } catch (err) {
          console.error("Error al seleccionar imagen de fondo:", err);
          pickFileViaInput("image/png,image/jpeg,image/webp,image/gif", applyPickedBg);
        }
      };
    }

    if (btnClearHomeBg) {
      btnClearHomeBg.onclick = () => {
        if (homeBgUrlInput) homeBgUrlInput.value = "";
        state.settings.homeBgCustomUrl = "";
        state.settings.homeBgMode = "ytmusic";
        if (homeBgModeSelect) homeBgModeSelect.value = "ytmusic";
        updateBgWrappers("ytmusic");
        scheduleCustomBgPreview();
        applyHomeBackground();
        saveSettings();
      };
    }

    if (setSeamlessInput) {
      setSeamlessInput.onchange = (e) => {
        state.settings.seamlessBorders = e.target.checked;
        document.body.classList.toggle("show-dividers", !e.target.checked);
      };
    }

    if (setSpeedTipsInput) {
      setSpeedTipsInput.onchange = (e) => {
        state.settings.showSpeedTips = e.target.checked;
        document.body.classList.toggle("hide-speed-tips", !e.target.checked);
      };
    }

    if (setMenuBlurInput) {
      setMenuBlurInput.oninput = (e) => {
        const v = Number(e.target.value);
        state.settings.bgBlurMenu = v;
        state.settings.bgBlur = v;
        applyBgBlurMenu(v);
      };
    }

    if (setVizBlurInput) {
      setVizBlurInput.oninput = (e) => {
        const v = Number(e.target.value);
        state.settings.bgBlurViz = v;
        applyBgBlurViz(v);
      };
    }

    if (typeSelect && customWrap) {
      typeSelect.onchange = () => {
        customWrap.style.display = typeSelect.value === "custom" ? "block" : "none";
        state.settings.mikuType = typeSelect.value;
        applyMikuSettings();
      };
    }

    function refreshDiscordCard() {
      if (!window.api.discord || !window.api.discord.status) return;
      window.api.discord.status().then((res) => {
        const nameEl = $("#discord-user-name");
        const subEl = $("#discord-user-sub");
        const imgEl = $("#discord-user-avatar-img");
        const phEl = $("#discord-user-avatar-placeholder");
        if (!nameEl) return;
        if (res && res.connected && res.user) {
          nameEl.innerHTML = `${esc(res.user.global_name || res.user.username)} <span style="font-size:11px;color:#4ade80;margin-left:6px;font-weight:600">🟢 Conectado</span>`;
          subEl.innerHTML = `@${esc(res.user.username)} · Permisos de estado activos y sincronizados`;
          if (res.user.avatarUrl && imgEl) {
            imgEl.src = res.user.avatarUrl;
            imgEl.style.display = "block";
            if (phEl) phEl.style.display = "none";
          }
        } else if (res && res.connected) {
          nameEl.innerHTML = `Discord Conectado <span style="font-size:11px;color:#4ade80;margin-left:6px;font-weight:600">🟢 Activo</span>`;
          subEl.innerHTML = `Sincronizando música automáticamente`;
        } else {
          nameEl.innerHTML = `Discord no detectado`;
          subEl.innerHTML = `Abre la app de Discord en tu PC para sincronizar tu estado`;
          if (imgEl) imgEl.style.display = "none";
          if (phEl) phEl.style.display = "block";
        }
      }).catch(() => {});
    }

    refreshDiscordCard();

    const btnReconnect = $("#btn-reconnect-discord");
    if (btnReconnect) {
      btnReconnect.onclick = async () => {
        btnReconnect.textContent = "Conectando...";
        try {
          const clientId = "463097721130188830";
          state.settings.discordClientId = clientId;
          await window.api.discord.connect(clientId);
          refreshDiscordCard();
          updateDiscordPresence();
        } catch {
          refreshDiscordCard();
        }
        setTimeout(() => { if (btnReconnect) btnReconnect.textContent = "🔄 Reconectar"; }, 1000);
      };
    }

    const imgInput = $("#set-discord-large");
    const imgPrev = $("#discord-img-preview");
    const imgHint = $("#discord-img-preview-hint");
    function updateImgPreview() {
      if (!imgInput || !imgPrev || !imgHint) return;
      const v = imgInput.value.trim();
      if (/^https?:\/\//i.test(v)) {
        imgPrev.src = v;
        imgPrev.style.display = "block";
        if (/\.(jpe?g|png|webp|gif)(\?.*)?$/i.test(v)) {
          imgHint.style.display = "block";
          imgHint.style.color = "#4ade80";
          imgHint.innerHTML = "✓ Enlace directo válido (.jpg/.png)";
        } else {
          imgHint.style.display = "block";
          imgHint.style.color = "#ffffff";
          imgHint.innerHTML = "💡 Tip: Si no carga, usa el enlace directo que termine en .jpg";
        }
      } else {
        imgPrev.style.display = "none";
        imgHint.style.display = "block";
        imgHint.style.color = "#ffffff";
        imgHint.textContent = v ? `Clave: ${v}` : "Automática de la canción";
      }
    }
    if (imgInput) {
      imgInput.oninput = updateImgPreview;
      updateImgPreview();
    }

    const testDiscordBtn = $("#btn-test-discord");
    const testDiscordRes = $("#discord-test-result");
    if (testDiscordBtn) {
      testDiscordBtn.onclick = async () => {
        if (testDiscordRes) testDiscordRes.innerHTML = `<span style="color:#94a3b8">Enviando prueba a Discord...</span>`;
        try {
          const clientId = "463097721130188830";
          state.settings.discordClientId = clientId;
          await window.api.discord.connect(clientId);
          const t = state.queue[state.index] || {
            title: "Canción de Prueba",
            artist: "SwiftTube Player",
            album: "SwiftTube",
            duration: 210000,
            id: "dQw4w9WgXcQ",
            thumb: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"
          };
          const nowMs = Date.now();
          const curSec = audio && isFinite(audio.currentTime) && audio.currentTime > 0 ? Math.floor(audio.currentTime) : 35;
          const totalSec = t.duration > 1000 ? Math.floor(t.duration / 1000) : (t.duration || 215);
          const actType = $("#set-discord-type") ? Number($("#set-discord-type").value) : 2;
          const customImg = $("#set-discord-large") ? $("#set-discord-large").value.trim() : "";
          const imgKey = customImg || (t.thumb || "https://i.ytimg.com/vi/" + t.id + "/hqdefault.jpg");

          const res = await window.api.discord.setActivity({
            type: actType,
            details: t.title,
            state: t.artist,
            startTimestamp: nowMs - (curSec * 1000),
            endTimestamp: nowMs + ((totalSec - curSec) * 1000),
            largeImageKey: imgKey,
            largeImageText: t.title,
            buttons: [
              { label: ($("#set-discord-btn1") ? $("#set-discord-btn1").value.trim() : "▶ Escuchar canción") || "▶ Escuchar", url: "https://youtu.be/" + t.id }
            ]
          });
          if (res && res.ok) {
            if (testDiscordRes) testDiscordRes.innerHTML = `<span style="color:#4ade80">🟢 ¡Enviado a Discord! Revisa tu perfil.</span>`;
            refreshDiscordCard();
          } else {
            if (testDiscordRes) testDiscordRes.innerHTML = `<span style="color:#f87171">🔴 ${res && res.error ? res.error : "No se pudo conectar a Discord"}</span>`;
          }
        } catch (err) {
          if (testDiscordRes) testDiscordRes.innerHTML = `<span style="color:#f87171">🔴 Error: ${err.message || err}</span>`;
        }
      };
    }

    if (urlInput && preview) {
      urlInput.oninput = () => {
        const val = urlInput.value.trim();
        if (val) {
          preview.innerHTML = `<img src="${esc(val)}" style="max-height:85px;max-width:140px;border-radius:8px;object-fit:contain" alt="Vista previa">`;
        } else {
          preview.innerHTML = '<span class="muted" style="font-size:11.5px">Sin GIF seleccionado</span>';
        }
      };
    }

    const applyPickedGif = (pickedUrl) => {
      if (!pickedUrl) return;
      if (typeSelect) typeSelect.value = "custom";
      state.settings.mikuType = "custom";
      if (customWrap) customWrap.style.display = "block";
      if (urlInput) urlInput.value = pickedUrl;
      if (preview) preview.innerHTML = `<img src="${esc(pickedUrl)}" style="max-height:85px;max-width:140px;border-radius:8px;object-fit:contain" alt="Vista previa">`;
      state.settings.mikuCustomGif = pickedUrl;
      applyMikuSettings();
      saveSettings();
    };

    const browseBtn = $("#btn-browse-gif");
    if (browseBtn) {
      browseBtn.onclick = async () => {
        try {
          if (window.api && window.api.util && window.api.util.pickGif) {
            const pickedUrl = await window.api.util.pickGif();
            if (pickedUrl) {
              applyPickedGif(pickedUrl);
              return;
            }
          } else {
            pickFileViaInput("image/gif,image/webp,image/png,image/jpeg", applyPickedGif);
          }
        } catch (err) {
          console.error("Error al seleccionar GIF:", err);
          pickFileViaInput("image/gif,image/webp,image/png,image/jpeg", applyPickedGif);
        }
      };
    }

    const saveCurrentSettingsFromUI = () => {
      if ($("#set-seamless")) state.settings.seamlessBorders = $("#set-seamless").checked;
      if ($("#set-speed-tips")) state.settings.showSpeedTips = $("#set-speed-tips").checked;
      if ($("#set-fs")) state.settings.fullscreenOnPlay = $("#set-fs").checked;
      if ($("#set-miku")) state.settings.miku = $("#set-miku").checked;
      if (homeBgModeSelect) state.settings.homeBgMode = homeBgModeSelect.value;
      if (homeBgUrlInput) state.settings.homeBgCustomUrl = homeBgUrlInput.value.trim();
      if (homeBgBlurInput) state.settings.homeBgCustomBlur = Number(homeBgBlurInput.value);
      if (homeBgBrightInput) state.settings.homeBgCustomBrightness = Number(homeBgBrightInput.value);
      if (homeBgScaleInput) state.settings.homeBgCustomScale = Number(homeBgScaleInput.value);
      if (setMenuBlurInput) {
        state.settings.bgBlurMenu = Number(setMenuBlurInput.value);
        state.settings.bgBlur = state.settings.bgBlurMenu;
      }
      if (setVizBlurInput) {
        state.settings.bgBlurViz = Number(setVizBlurInput.value);
      }
      if ($("#set-audio-sens")) {
        state.settings.audioSensitivity = Number($("#set-audio-sens").value);
        if (window.spectrum && typeof window.spectrum.setSensitivity === "function") {
          window.spectrum.setSensitivity(state.settings.audioSensitivity);
        }
      }
      if (typeSelect) state.settings.mikuType = typeSelect.value;
      if (urlInput) state.settings.mikuCustomGif = urlInput.value.trim();
      if ($("#set-viz-mode")) {
        state.settings.vizMode = $("#set-viz-mode").value;
        if (npViz) npViz.setMode(state.settings.vizMode);
      }
      state.settings.discordEnabled = $("#set-discord") ? $("#set-discord").checked : true;
      if ($("#set-discord-type")) state.settings.discordActivityType = Number($("#set-discord-type").value);
      state.settings.discordClientId = "463097721130188830";
      if ($("#set-discord-large")) state.settings.discordLargeImage = $("#set-discord-large").value.trim();
      if ($("#set-discord-details")) state.settings.discordDetails = $("#set-discord-details").value.trim() || "{title}";
      if ($("#set-discord-state")) state.settings.discordState = $("#set-discord-state").value.trim() || "{artist}";
      if ($("#set-discord-btns")) state.settings.discordButtons = $("#set-discord-btns").checked;
      if ($("#set-discord-btn1")) state.settings.discordBtn1Label = $("#set-discord-btn1").value.trim() || "▶ Escuchar canción";
      if ($("#set-lastfm-enabled")) state.settings.lastfmEnabled = $("#set-lastfm-enabled").checked;
      if ($("#set-lastfm-user")) state.settings.lastfmUser = $("#set-lastfm-user").value.trim();

      saveSettings();
      applySettings();
      applyHomeBackground();
      applyBgBlurMenu(state.settings.bgBlurMenu);
      applyBgBlurViz(state.settings.bgBlurViz);
      applyMikuSettings();
    };

    // Auto-guardar siempre al salir de configuración (por Escape, botón X, Cerrar o Guardar)
    onModalCloseCallback = saveCurrentSettingsFromUI;

    const btnCancel = $("#set-cancel");
    if (btnCancel) {
      btnCancel.onclick = () => closeModal();
    }
    const btnOk = $("#set-ok");
    if (btnOk) {
      btnOk.onclick = () => closeModal();
    }
  }

  // boton Visualizador / Karaoke: abre la pantalla completa en la vista actual o la cierra si ya está abierta
  $("#btn-viz").onclick = () => {
    const root = $("#np-root");
    const isOpen = root && root.classList.contains("open") && !root.classList.contains("closing");
    if (isOpen) {
      closeNowPlaying();
    } else {
      openNowPlaying(activeNowPlayingView || "karaoke");
    }
  };

  // -------------------------------------------------------------
  // Miku bailando desde la hoja de sprites
  // (Electron/Chromium no decodifica webp animados, asi que avanzamos
  //  los fotogramas a mano solo mientras la musica suena)
  //
  // La fuente original son 165 fotogramas a 25 fps => un ciclo de 6,6 s.
  // Se respeta esa duracion para que el baile se vea natural y no acelerado.
  // -------------------------------------------------------------
  const SHEET = { cols: 16, rows: 11, frames: 165, frameMs: 46 };
  let mikuFrame = 0;
  let mikuTimer = null;
  let mikuLast = 0;
  let mikuAcc = 0;
  let cachedMikuSprites = null;

  // Variables para GIFs personalizados universales
  let customGifFrames = null;   // Array de { canvas, delay }
  let customGifIndex = 0;       // Fotograma actual conservado al pausar (nunca se reinicia a 0)
  let customGifTimer = null;
  let customGifLast = 0;
  let customGifAcc = 0;
  let customGifLoadedUrl = null;
  let customGifLoading = false;

  async function loadCustomGif(url) {
    if (!url) {
      customGifFrames = null;
      customGifLoadedUrl = null;
      return;
    }
    if (customGifLoadedUrl === url && customGifFrames && customGifFrames.length > 0) {
      return customGifFrames;
    }
    if (customGifLoading) return;
    customGifLoading = true;

    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error("HTTP status " + res.status);
      const buf = await res.arrayBuffer();
      const bytes = new Uint8Array(buf);

      const isGif = bytes.length >= 6 && bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46;
      const ReaderClass = typeof GifReader !== "undefined" ? GifReader : (typeof window !== "undefined" ? window.GifReader : null);

      if (isGif && ReaderClass) {
        const gr = new ReaderClass(bytes);
        const numFrames = gr.numFrames();
        const canvasW = gr.width;
        const canvasH = gr.height;
        const frames = [];
        let currentPixels = new Uint8ClampedArray(canvasW * canvasH * 4);
        let prevPixels = null;

        for (let i = 0; i < numFrames; i++) {
          const info = gr.frameInfo(i);
          gr.decodeAndBlitFrameRGBA(i, currentPixels);

          const fc = document.createElement("canvas");
          fc.width = canvasW;
          fc.height = canvasH;
          const fctx = fc.getContext("2d");
          const imgData = fctx.createImageData(canvasW, canvasH);
          imgData.data.set(currentPixels);
          fctx.putImageData(imgData, 0, 0);

          // Calibración de velocidad: cadencia serena, armónica y suave ("ni mucho ni lento")
          let rawMs = (info.delay || 10) * 10;
          if (rawMs < 20) rawMs = 100;
          const calibratedDelay = Math.max(45, Math.round(rawMs * 1.35));

          frames.push({
            canvas: fc,
            delay: calibratedDelay
          });

          // Manejo estándar de disposal del GIF
          if (info.disposal === 2) {
            for (let row = info.y; row < info.y + info.height; row++) {
              for (let col = info.x; col < info.x + info.width; col++) {
                const idx = (row * canvasW + col) * 4;
                currentPixels[idx] = 0;
                currentPixels[idx + 1] = 0;
                currentPixels[idx + 2] = 0;
                currentPixels[idx + 3] = 0;
              }
            }
          } else if (info.disposal === 3 && prevPixels) {
            currentPixels.set(prevPixels);
          }

          if (i + 1 < numFrames && gr.frameInfo(i + 1).disposal === 3) {
            if (!prevPixels) prevPixels = new Uint8ClampedArray(canvasW * canvasH * 4);
            prevPixels.set(currentPixels);
          }
        }

        customGifFrames = frames;
        customGifLoadedUrl = url;
        customGifIndex = customGifIndex % (frames.length || 1);
      } else {
        // Fallback para imágenes estáticas o no-GIF (PNG, JPG, WebP)
        const img = new Image();
        img.crossOrigin = "anonymous";
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = reject;
          img.src = url;
        });
        const fc = document.createElement("canvas");
        fc.width = img.naturalWidth || 200;
        fc.height = img.naturalHeight || 200;
        const fctx = fc.getContext("2d");
        fctx.drawImage(img, 0, 0);
        customGifFrames = [{ canvas: fc, delay: 1000 }];
        customGifLoadedUrl = url;
        customGifIndex = 0;
      }
    } catch (err) {
      console.warn("[CustomGif] Fallback por carga directa:", err);
      try {
        const img = new Image();
        img.crossOrigin = "anonymous";
        await new Promise((resolve, reject) => {
          img.onload = resolve;
          img.onerror = reject;
          img.src = url;
        });
        const fc = document.createElement("canvas");
        fc.width = img.naturalWidth || 200;
        fc.height = img.naturalHeight || 200;
        const fctx = fc.getContext("2d");
        fctx.drawImage(img, 0, 0);
        customGifFrames = [{ canvas: fc, delay: 1000 }];
        customGifLoadedUrl = url;
        customGifIndex = 0;
      } catch (e2) {
        console.error("[CustomGif] No se pudo cargar el archivo:", e2);
      }
    } finally {
      customGifLoading = false;
      paintCustomGifFrame();
      syncMiku();
    }
  }

  function paintCustomGifFrame() {
    if (!customGifFrames || !customGifFrames.length) return;
    const f = customGifFrames[customGifIndex % customGifFrames.length];
    if (!f || !f.canvas) return;

    const canvases = [$("#np-dance-freeze"), $("#musical-dance-freeze")].filter(Boolean);
    for (let i = 0; i < canvases.length; i++) {
      const c = canvases[i];
      if (c.width !== f.canvas.width || c.height !== f.canvas.height) {
        c.width = f.canvas.width;
        c.height = f.canvas.height;
      }
      const ctx = c.getContext("2d");
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.drawImage(f.canvas, 0, 0);
      c.style.display = "block";
    }
  }

  function startCustomGif() {
    if (customGifTimer) return;
    if (!customGifFrames || !customGifFrames.length) {
      if (state.settings.mikuCustomGif && !customGifLoading) {
        loadCustomGif(state.settings.mikuCustomGif);
      }
      return;
    }
    customGifLast = performance.now();
    customGifAcc = 0;

    const tick = (now) => {
      const dt = Math.min(100, Math.max(1, now - customGifLast));
      customGifLast = now;
      customGifAcc += dt;

      const f = customGifFrames[customGifIndex % customGifFrames.length];
      let frameMs = f ? f.delay : 50;

      // Reactividad suave al espectro si está activo
      if (window.spectrum) {
        const b = window.spectrum.bands();
        if (b && b.level > 0.04) {
          frameMs = Math.max(40, Math.round(frameMs / (0.96 + b.level * 0.12)));
        }
      }

      let advanced = false;
      while (customGifAcc >= frameMs) {
        customGifIndex = (customGifIndex + 1) % customGifFrames.length;
        customGifAcc -= frameMs;
        advanced = true;
      }
      if (advanced) {
        paintCustomGifFrame();
      }
      customGifTimer = requestAnimationFrame(tick);
    };
    customGifTimer = requestAnimationFrame(tick);
  }

  function stopCustomGif() {
    if (customGifTimer) {
      cancelAnimationFrame(customGifTimer);
      customGifTimer = null;
    }
    // Conserva customGifIndex intacto para que no se reinicie el baile al reanudar
  }

  function paintMikuFrame() {
    const c = mikuFrame % SHEET.cols;
    const r = Math.floor(mikuFrame / SHEET.cols) % SHEET.rows;
    const pos = `${(c * 100) / (SHEET.cols - 1)}% ${(r * 100) / (SHEET.rows - 1)}%`;
    if (!cachedMikuSprites || !cachedMikuSprites.length) {
      cachedMikuSprites = [
        $("#np-dance-sprite"),
        $("#musical-dance-sprite")
      ].filter(Boolean);
    }
    for (let i = 0; i < cachedMikuSprites.length; i++) {
      cachedMikuSprites[i].style.backgroundPosition = pos;
    }
  }

  function startMiku() {
    if (mikuTimer) return;
    mikuLast = performance.now();
    mikuAcc = 0;
    const tick = (now) => {
      const dt = Math.min(100, Math.max(1, now - mikuLast));
      mikuLast = now;
      mikuAcc += dt;

      // Ritmo sereno, cadencioso y fluido: ~21.7 FPS (46ms por fotograma, ni muy rápido ni muy lento)
      let frameMs = 46;
      if (window.spectrum) {
        const b = window.spectrum.bands();
        if (b && b.level > 0.04) {
          // Acompasa reactivamente con el ritmo y energía musical sin aceleraciones bruscas
          frameMs = Math.max(42, Math.min(50, Math.round(46 / (0.96 + b.level * 0.12))));
        }
      }

      let advanced = false;
      while (mikuAcc >= frameMs) {
        mikuFrame = (mikuFrame + 1) % SHEET.frames;
        mikuAcc -= frameMs;
        advanced = true;
      }
      if (advanced) {
        paintMikuFrame();
      }
      mikuTimer = requestAnimationFrame(tick);
    };
    mikuTimer = requestAnimationFrame(tick);
  }

  function stopMiku() {
    if (mikuTimer) {
      cancelAnimationFrame(mikuTimer);
      mikuTimer = null;
    }
    // Conserva mikuFrame intacto para que no se reinicie el baile al reanudar
  }

  function applyMikuSettings() {
    const show = state.settings.miku !== false;
    document.body.classList.toggle("no-miku", !show);
    const sprites = [$("#np-dance-sprite"), $("#musical-dance-sprite")];
    const gifs = [$("#np-dance-gif"), $("#musical-dance-gif")];
    const freezes = [$("#np-dance-freeze"), $("#musical-dance-freeze")];

    const isCustom = state.settings.mikuType === "custom" && !!state.settings.mikuCustomGif;
    const currentSrc = state.settings.mikuCustomGif;

    if (isCustom) {
      sprites.forEach((s) => { if (s) s.style.display = "none"; });
      gifs.forEach((g) => { if (g) g.style.display = "none"; });
      freezes.forEach((f) => { if (f) f.style.display = "block"; });
      stopMiku();

      if (customGifLoadedUrl !== currentSrc) {
        loadCustomGif(currentSrc);
      } else {
        paintCustomGifFrame();
        syncMiku();
      }
    } else {
      stopCustomGif();
      freezes.forEach((f) => { if (f) f.style.display = "none"; });
      gifs.forEach((g) => { if (g) g.style.display = "none"; });
      sprites.forEach((s) => { if (s) s.style.display = "block"; });
      paintMikuFrame();
      syncMiku();
    }
  }

  function syncMiku() {
    const isCustom = state.settings.mikuType === "custom" && !!state.settings.mikuCustomGif;
    const overlayOpen = $("#np-root").classList.contains("open");

    const sprites = [$("#np-dance-sprite"), $("#musical-dance-sprite")];
    const gifs = [$("#np-dance-gif"), $("#musical-dance-gif")];
    const freezes = [$("#np-dance-freeze"), $("#musical-dance-freeze")];

    if (isCustom) {
      sprites.forEach((s) => { if (s) s.style.display = "none"; });
      gifs.forEach((g) => { if (g) g.style.display = "none"; });
      freezes.forEach((f) => { if (f) f.style.display = "block"; });
      stopMiku();

      if (!customGifFrames && state.settings.mikuCustomGif && !customGifLoading) {
        loadCustomGif(state.settings.mikuCustomGif);
        return;
      }

      if (state.playing && overlayOpen) {
        startCustomGif();
      } else {
        stopCustomGif();
        paintCustomGifFrame();
      }
      return;
    }

    // Modo sprite clásico (Miku):
    stopCustomGif();
    gifs.forEach((g) => { if (g) g.style.display = "none"; });
    freezes.forEach((f) => { if (f) f.style.display = "none"; });
    sprites.forEach((s) => { if (s) s.style.display = "block"; });

    if (state.playing && overlayOpen) {
      startMiku();
    } else {
      stopMiku();
      paintMikuFrame();
    }
  }

  // -------------------------------------------------------------
  // Visualizador Integrado al Fondo Original (Glassmorphism & 5 Modos)
  // -------------------------------------------------------------
  function initBackgroundVisualizer() {
    const curMode = state.settings.vizMode || "bars";
    if (npViz) {
      npViz.setMode(curMode);
      if (state.settings.accent) npViz.setAccent(state.settings.accent);
    }

    const modeBtns = $$(".np-vm-btn");
    modeBtns.forEach((btn) => {
      const m = btn.dataset.vmode || "bars";
      btn.classList.toggle("active", m === curMode);
      btn.onclick = (e) => {
        e.stopPropagation();
        modeBtns.forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        state.settings.vizMode = m;
        if (npViz) npViz.setMode(m);
        saveSettings();
      };
    });
  }

  // -------------------------------------------------------------
  // init
  // -------------------------------------------------------------
  async function init() {
    paintIcons();
    initBackgroundVisualizer();
    // la Miku (barra y visualizador) va con la hoja de sprites: solo pintamos
    // el primer fotograma. Al pausar se queda congelada en el que iba.
    paintMikuFrame();
    document.body.classList.add("paused");
    $("#np-root").classList.add("paused");

    // el visualizador solo existe dentro del overlay (al abrirlo). El menu se
    // queda limpio, sin fondo animado ni barras de espectro.
    npViz = new window.Visualizer($("#np-viz"));
    npViz.setOpen(0);
    npViz.start();
    if (window.spectrum) window.spectrum.ensure(audio);

    await loadSettings();
    if (window.spectrum && state.settings.audioSensitivity) {
      window.spectrum.setSensitivity(state.settings.audioSensitivity);
    }
    applyMikuSettings();
    applyBgBlur(state.settings.bgBlur ?? 30);

    // Carga de índice de pistas descargadas (0ms de latencia offline)
    try {
      if (window.api && window.api.dl && window.api.dl.listIds) {
        state.downloadedIds = (await window.api.dl.listIds()) || {};
        updateNavDlCount();
      }
    } catch (e) {
      console.warn("Error cargando índice de descargas:", e);
      state.downloadedIds = {};
    }

    // Escucha eventos de progreso de descargas individuales y de playlists
    if (window.api && window.api.dl) {
      if (window.api.dl.onTrackProgress) {
        window.api.dl.onTrackProgress(({ track, done }) => {
          if (done && track && track.id) {
            state.downloadedIds[track.id] = true;
            updateTrackDownloadState(track.id, true);
          }
        });
      }

      if (window.api.dl.onPlaylistProgress) {
        window.api.dl.onPlaylistProgress(({ playlistId, current, total, track, done, error, status, succeeded, initialSkipped }) => {
          if (track && track.id && !error && (status === 'track_done' || status === 'completed' || status === 'track_skipped' || done)) {
            state.downloadedIds[track.id] = true;
            updateTrackDownloadState(track.id, true);
          }
          const isFinished = done || status === 'finished';
          const statusEl = $("#pl-dl-status");
          const btnDl = $("#pl-download");
          const counterEl = $("#pl-dl-counter");
          const isCurrentPl = state.currentPlaylist === playlistId || !state.currentPlaylist;

          if (status === 'resuming') {
            if (statusEl && isCurrentPl) {
              statusEl.style.display = "inline-flex";
              statusEl.textContent = `Reanudando: ${succeeded} ya guardadas de ${total}. Continuando…`;
              statusEl.style.color = "rgba(255, 255, 255, 0.85)";
            }
            if (counterEl && isCurrentPl && total > 0) {
              counterEl.innerHTML = `${succeeded} de ${total} descargadas`;
              counterEl.style.color = succeeded > 0 ? "rgba(255, 255, 255, 0.85)" : "var(--muted)";
            }
            updateNavDlCount();
            return;
          }

          if (status === 'track_skipped') {
            if (statusEl && isCurrentPl) {
              statusEl.style.display = "inline-flex";
              statusEl.textContent = `Saltando ya guardada (${succeeded || current}/${total})…`;
              statusEl.style.color = "rgba(255, 255, 255, 0.7)";
            }
            if (counterEl && isCurrentPl && total > 0) {
              counterEl.innerHTML = `${succeeded || current} de ${total} descargadas`;
              counterEl.style.color = "rgba(255, 255, 255, 0.85)";
            }
            updateNavDlCount();
            return;
          }

          if (status === 'downloading') {
            if (statusEl && isCurrentPl) {
              statusEl.style.display = "inline-flex";
              const trackName = track && track.title ? ` · ${track.title.slice(0, 22)}` : '';
              statusEl.textContent = `Descargando ${current}/${total}${trackName} (clic para pausar)…`;
              statusEl.style.color = "rgba(255, 255, 255, 0.85)";
            }
            if (counterEl && isCurrentPl && total > 0) {
              counterEl.innerHTML = `${succeeded || (current - 1)} de ${total} descargadas`;
              counterEl.style.color = "rgba(255, 255, 255, 0.85)";
            }
            return;
          }

          if (status === 'track_done') {
            updateNavDlCount();
            if (counterEl && isCurrentPl && total > 0) {
              counterEl.innerHTML = `${succeeded} de ${total} descargadas`;
              counterEl.style.color = "rgba(255, 255, 255, 0.85)";
            }
            return;
          }

          if (status === 'paused') {
            state.activePlaylistDownloadId = null;
            if (btnDl && isCurrentPl) {
              btnDl.classList.remove("loading");
              btnDl.innerHTML = I("download");
              btnDl.title = `Continuar descarga (${succeeded || 0}/${total} ya guardadas)`;
            }
            if (statusEl && isCurrentPl) {
              statusEl.style.display = "inline-flex";
              statusEl.textContent = `Descarga pausada (${succeeded || 0}/${total}). Clic para continuar`;
              statusEl.style.color = "#ffffff";
            }
            if (counterEl && isCurrentPl && total > 0) {
              counterEl.innerHTML = `${succeeded || 0} de ${total} descargadas`;
              counterEl.style.color = (succeeded || 0) > 0 ? "rgba(255, 255, 255, 0.85)" : "var(--muted)";
            }
            updateNavDlCount();
            return;
          }

          if (isFinished) {
            state.activePlaylistDownloadId = null;
            if (btnDl && isCurrentPl) {
              btnDl.classList.remove("loading");
              btnDl.classList.add("downloaded");
              btnDl.innerHTML = `${I("check")}`;
              btnDl.title = `Playlist completa descargada (${total}/${total}). Clic para opciones`;
            }
            if (statusEl && isCurrentPl) {
              statusEl.textContent = `Descarga completa (${total} canciones)`;
              statusEl.style.color = "#ffffff";
              setTimeout(() => {
                if (statusEl) statusEl.textContent = "";
              }, 4000);
            }
            if (counterEl && isCurrentPl) {
              counterEl.innerHTML = `${I("check")} Todas descargadas (${total}/${total})`;
              counterEl.style.color = "#ffffff";
            }
            updateNavDlCount();
          }
        });
      }
    }

    // Carga de playlists inmediata (locales y cacheadas en 0ms)
    renderPlaylists();

    // Abre de inicio la vista "Mi música" (Tus playlists) como pantalla principal
    setView("library");

    // En segundo plano sin bloquear: verifica cuenta y sincroniza playlists
    refreshAccount().then(() => {
      syncCloudPlaylistsInBackground();
    }).catch(() => {});

    // restaura la ultima reproduccion (como cualquier app de musica)
    try {
      const cfg = await window.api.cfg.get();
      const lp = cfg && cfg.lastPlayback;
      if (lp && Array.isArray(lp.queue) && lp.queue.length && lp.index >= 0 && lp.index < lp.queue.length) {
        state.queue = lp.queue;
        state.index = lp.index;
        restoreTime = lp.time || 0;
        await playCurrent(false);
      }
    } catch {}

    pump();
  }

  init();
})();
