/* ==========================================================================
   SwiftTube · Extras (2026-12-09)
   - Ecualizador de 3 bandas con preajustes
   - Fundido entre canciones
   - Temporizador para dormir
   - Mini reproductor flotante (siempre visible)
   - "Recientes" en Top música
   - Atajos de teclado (tecla ? o F1)
   Todo usa los botones y el <audio> de app.js; no cambia cómo se reproduce.
   Los ajustes se guardan en localStorage (claves swifttube.*).
   ========================================================================== */
(function () {
  "use strict";
  var body = document.body;
  var audio = document.getElementById("audio");
  function read(k, d) { try { var v = localStorage.getItem(k); return v === null ? d : v; } catch (_) { return d; } }
  function save(k, v) { try { localStorage.setItem(k, v); } catch (_) {} }
  function readJSON(k, d) { try { return JSON.parse(read(k, "")) || d; } catch (_) { return d; } }
  function $(id) { return document.getElementById(id); }
  function click(id) { var b = $(id); if (b) b.click(); }
  function isTyping(e) {
    var t = e.target;
    return t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
  }
  function toast(msg) {
    var t = document.querySelector(".st-toast");
    if (!t) { t = document.createElement("div"); t.className = "st-toast"; body.appendChild(t); }
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(t.__h);
    t.__h = setTimeout(function () { t.classList.remove("show"); }, 2200);
  }
  var SVG = {
    moon: '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M12.3 2a9.5 9.5 0 1 0 9.7 11.9A8 8 0 0 1 12.3 2Z"/></svg>',
    mini: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><rect x="3" y="5" width="18" height="14" rx="3"/><rect x="12" y="11" width="7" height="6" rx="1.5" fill="currentColor" stroke="none"/></svg>',
    expand: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/></svg>'
  };

  /* ---------------- 1. Ecualizador ---------------- */
  var PRESETS = {
    plano: { name: "Plano", low: 0, mid: 0, high: 0 },
    graves: { name: "Más graves", low: 6, mid: 0, high: 1 },
    voces: { name: "Voces", low: -2, mid: 4, high: 2 },
    brillo: { name: "Brillante", low: -1, mid: 1, high: 5 },
    noche: { name: "Noche", low: 3, mid: -1, high: -3 }
  };
  var eq = readJSON("swifttube.eq", { low: 0, mid: 0, high: 0 });
  function applyEq() { if (window.spectrum && window.spectrum.setEq) window.spectrum.setEq(eq.low, eq.mid, eq.high); }
  applyEq();

  /* ---------------- 2. Fundido entre canciones ---------------- */
  var fadeSecs = parseFloat(read("swifttube.fade", "0")) || 0;
  var fadedOut = false, needFadeIn = false;
  function fxOk() { return window.spectrum && window.spectrum.fxReady && window.spectrum.fxReady(); }
  if (audio) {
    audio.addEventListener("loadstart", function () { fadedOut = false; needFadeIn = fadeSecs > 0; });
    audio.addEventListener("playing", function () {
      applyEq();
      if (!fxOk()) return;
      if (needFadeIn) { window.spectrum.fade(0, 0); window.spectrum.fade(1, Math.min(2.5, fadeSecs * 0.6)); }
      else if (!fadedOut && !sleepFading) window.spectrum.fade(1, 0.05);
      needFadeIn = false;
    });
    audio.addEventListener("seeked", function () {
      if (!fxOk() || sleepFading) return;
      var rem = (audio.duration || 0) - audio.currentTime;
      if (!(fadeSecs > 0 && rem <= fadeSecs)) { fadedOut = false; window.spectrum.fade(1, 0.12); }
    });
    audio.addEventListener("timeupdate", function () {
      if (fadeSecs <= 0 || fadedOut || audio.paused || !isFinite(audio.duration) || audio.duration < fadeSecs * 3) return;
      var rem = audio.duration - audio.currentTime;
      if (rem <= fadeSecs && rem > 0.2 && fxOk()) { fadedOut = true; window.spectrum.fade(0, rem); }
    });
  }

  /* ---------------- 3. Temporizador para dormir ---------------- */
  var sleepEnd = 0, sleepTimer = null, sleepTick = null, sleepAtEnd = false, sleepFading = false;
  function stopPlayback() {
    if (audio && !audio.paused) click("btn-play");
  }
  function clearSleep(silent) {
    clearTimeout(sleepTimer); clearInterval(sleepTick);
    sleepEnd = 0; sleepAtEnd = false;
    if (sleepFading && fxOk()) window.spectrum.fade(1, 0.3);
    sleepFading = false;
    renderSleepChip();
    if (!silent) toast("Temporizador cancelado");
  }
  function setSleep(min) {
    clearSleep(true);
    if (min === "end") { sleepAtEnd = true; renderSleepChip(); toast("Se detendrá al terminar esta canción"); return; }
    if (!min) { renderSleepChip(); return; }
    sleepEnd = Date.now() + min * 60000;
    var fadeLead = 8000;
    sleepTimer = setTimeout(function () {
      sleepFading = true;
      if (fxOk()) window.spectrum.fade(0, fadeLead / 1000);
      setTimeout(function () {
        stopPlayback();
        sleepFading = false;
        sleepEnd = 0;
        setTimeout(function () { if (fxOk()) window.spectrum.fade(1, 0); }, 300);
        clearInterval(sleepTick);
        renderSleepChip();
        toast("Temporizador: música en pausa. ¡Buenas noches!");
      }, fadeLead);
    }, Math.max(0, min * 60000 - fadeLead));
    sleepTick = setInterval(renderSleepChip, 15000);
    renderSleepChip();
    toast("La música se pausará en " + min + " min");
  }
  if (audio) {
    audio.addEventListener("timeupdate", function () {
      if (!sleepAtEnd || audio.paused || !isFinite(audio.duration)) return;
      if (audio.duration - audio.currentTime <= 0.35) {
        sleepAtEnd = false;
        stopPlayback();
        renderSleepChip();
        toast("Temporizador: música en pausa. ¡Buenas noches!");
      }
    });
  }
  function sleepLabel() {
    if (sleepAtEnd) return "Al terminar";
    if (!sleepEnd) return "";
    var m = Math.max(1, Math.round((sleepEnd - Date.now()) / 60000));
    return m + " min";
  }
  function renderSleepChip() {
    var btn = document.querySelector(".st-foot-sleep");
    var lab = sleepLabel();
    if (btn) {
      btn.classList.toggle("on", !!lab);
      var chip = btn.querySelector(".st-sleep-left");
      if (chip) chip.textContent = lab;
      btn.title = lab ? "Temporizador: " + lab + " (clic para cambiar)" : "Temporizador para dormir";
    }
    document.querySelectorAll(".st-sleep-opt").forEach(function (o) {
      var v = o.dataset.min;
      o.classList.toggle("active", (v === "end" && sleepAtEnd) || (v === "0" && !lab));
    });
  }

  /* ---------------- 4. Mini reproductor ---------------- */
  var T = window.__TAURI__ || null;
  function tWin() { try { return T && T.window && T.window.getCurrentWindow ? T.window.getCurrentWindow() : null; } catch (_) { return null; } }
  function LSize(w, h) {
    var C = (T && T.dpi && T.dpi.LogicalSize) || (T && T.window && T.window.LogicalSize);
    return C ? new C(w, h) : null;
  }
  var prevState = null;
  async function enterMini() {
    if (body.classList.contains("st-mini")) return;
    var root = $("np-root");
    if (root && root.classList.contains("open")) { var e = new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true }); document.dispatchEvent(e); }
    body.classList.add("st-mini");
    var w = tWin();
    if (!w) return;
    try {
      var sf = await w.scaleFactor();
      var sz = await w.innerSize();
      prevState = { w: sz.width / sf, h: sz.height / sf, max: await w.isMaximized() };
      if (prevState.max) await w.unmaximize();
      await w.setMinSize(LSize(340, 112));
      await w.setSize(LSize(420, 132));
      await w.setAlwaysOnTop(true);
    } catch (err) { console.warn("[mini] ", err); }
  }
  async function exitMini() {
    if (!body.classList.contains("st-mini")) return;
    body.classList.remove("st-mini");
    var w = tWin();
    if (!w) return;
    try {
      await w.setAlwaysOnTop(false);
      await w.setMinSize(LSize(980, 640));
      if (prevState) {
        await w.setSize(LSize(Math.max(980, prevState.w), Math.max(640, prevState.h)));
        if (prevState.max) await w.maximize();
      }
    } catch (err) { console.warn("[mini] ", err); }
  }
  function toggleMini() { body.classList.contains("st-mini") ? exitMini() : enterMini(); }
  window.swiftMini = toggleMini;

  /* ---------------- Botones del reproductor (los 3 temas) ---------------- */
  function footButtons() {
    var right = document.querySelector("footer.player .np-right");
    if (!right || right.querySelector(".st-foot")) return;
    var box = document.createElement("div");
    box.className = "st-foot";
    box.innerHTML =
      '<button type="button" class="st-foot-btn st-foot-sleep" title="Temporizador para dormir" aria-haspopup="true">' + SVG.moon + '<span class="st-sleep-left"></span></button>' +
      '<button type="button" class="st-foot-btn st-foot-mini" title="Mini reproductor (M)">' + SVG.mini + '</button>' +
      '<div class="st-sleep-menu" role="menu">' +
        '<div class="st-sleep-h">Pausar la música en…</div>' +
        [["15", "15 minutos"], ["30", "30 minutos"], ["45", "45 minutos"], ["60", "1 hora"], ["end", "Al terminar la canción"], ["0", "Apagado"]]
          .map(function (o) { return '<button type="button" class="st-sleep-opt" data-min="' + o[0] + '" role="menuitem">' + o[1] + '</button>'; }).join("") +
      '</div>';
    right.appendChild(box);
    // El menú vive en <body>: dentro de la barra quedaría recortado
    var menu = box.querySelector(".st-sleep-menu");
    body.appendChild(menu);
    box.querySelector(".st-foot-sleep").addEventListener("click", function (e) {
      e.stopPropagation();
      // Se coloca con position:fixed encima del botón (la barra recorta lo que sobresale)
      var r = e.currentTarget.getBoundingClientRect();
      menu.style.right = Math.max(8, Math.round(window.innerWidth - r.right)) + "px";
      menu.style.bottom = Math.round(window.innerHeight - r.top + 10) + "px";
      menu.classList.toggle("open");
      renderSleepChip();
    });
    box.querySelectorAll(".st-sleep-opt").forEach(function (o) {
      o.addEventListener("click", function (e) {
        e.stopPropagation();
        var v = o.dataset.min;
        if (v === "0") clearSleep(!sleepEnd && !sleepAtEnd); else setSleep(v === "end" ? "end" : parseInt(v, 10));
        menu.classList.remove("open");
      });
    });
    box.querySelector(".st-foot-mini").addEventListener("click", function (e) { e.stopPropagation(); toggleMini(); });
    document.addEventListener("click", function (e) { if (!box.contains(e.target) && !menu.contains(e.target)) menu.classList.remove("open"); });
    // Botón para salir del mini reproductor y zona para arrastrar la ventana
    var player = document.querySelector("footer.player");
    if (player && !player.querySelector(".st-mini-exit")) {
      var ex = document.createElement("button");
      ex.type = "button";
      ex.className = "st-mini-exit";
      ex.title = "Volver a la ventana completa (M)";
      ex.innerHTML = SVG.expand;
      ex.addEventListener("click", function (e) { e.stopPropagation(); exitMini(); });
      player.appendChild(ex);
      var drag = document.createElement("div");
      drag.className = "st-mini-drag";
      drag.setAttribute("data-tauri-drag-region", "");
      player.insertBefore(drag, player.firstChild);
    }
    renderSleepChip();
  }
  footButtons();
  setTimeout(footButtons, 1200);

  /* ---------------- 5. Recientes en Top música ---------------- */
  var homeMode = read("swifttube.home.mode", "top");
  var stats = null;
  async function loadStats() {
    try { stats = (await window.api.cfg.get("trackStats")) || {}; } catch (_) { stats = {}; }
    return stats;
  }
  async function applyHomeMode() {
    var box = $("home-tracks");
    var bar = document.querySelector("#view-home .pl-toolbar");
    if (!box || !bar) return;
    if (!bar.querySelector(".st-seg")) {
      var seg = document.createElement("div");
      seg.className = "st-seg";
      seg.innerHTML = '<button type="button" data-m="top">Más escuchadas</button><button type="button" data-m="recent">Recientes</button>';
      bar.appendChild(seg);
      seg.querySelectorAll("button").forEach(function (b) {
        b.addEventListener("click", function () { homeMode = b.dataset.m; save("swifttube.home.mode", homeMode); applyHomeMode(); });
      });
    }
    bar.querySelectorAll(".st-seg button").forEach(function (b) { b.classList.toggle("active", b.dataset.m === homeMode); });
    var rows = Array.prototype.slice.call(box.querySelectorAll(":scope > .track"));
    if (!rows.length) return;
    rows.forEach(function (r, i) { if (r.__stOrder == null) r.__stOrder = i; });
    if (homeMode === "recent") {
      await loadStats();
      rows.sort(function (a, b) {
        var la = (stats[a.dataset.id] || {}).lastPlayed || 0, lb = (stats[b.dataset.id] || {}).lastPlayed || 0;
        return lb - la || a.__stOrder - b.__stOrder;
      });
    } else {
      rows.sort(function (a, b) { return a.__stOrder - b.__stOrder; });
    }
    box.classList.toggle("st-recent", homeMode === "recent");
    var frag = document.createDocumentFragment();
    rows.forEach(function (r, i) {
      var rk = r.querySelector(".track-rank");
      if (rk) rk.textContent = String(i + 1);
      frag.appendChild(r);
    });
    homeBusy = true;
    box.appendChild(frag);
    setTimeout(function () { homeBusy = false; }, 0);
  }
  var homeBusy = false, homeT = null;
  var vh = $("view-home");
  if (vh) new MutationObserver(function () {
    if (homeBusy) return;
    clearTimeout(homeT);
    homeT = setTimeout(applyHomeMode, 60);
  }).observe(vh, { childList: true, subtree: true });

  /* ---------------- 6. Atajos de teclado ---------------- */
  var KEYS = [
    ["Espacio", "Reproducir / pausar"],
    ["Ctrl + →", "Siguiente canción"],
    ["Ctrl + ←", "Canción anterior"],
    ["M", "Mini reproductor"],
    ["Ctrl + Shift + M", "Cambiar de tema"],
    ["[  /  ]", "Adelantar o atrasar la letra"],
    ["\\", "Restablecer el tiempo de la letra"],
    ["Esc", "Cerrar el reproductor o una ventana"],
    ["?  o  F1", "Ver esta lista"],
    ["Teclas multimedia", "Play, pausa, siguiente y anterior"]
  ];
  function showKeys() {
    var ov = document.querySelector(".st-keys");
    if (!ov) {
      ov = document.createElement("div");
      ov.className = "st-keys";
      ov.innerHTML = '<div class="st-keys-card" role="dialog" aria-label="Atajos de teclado"><div class="st-keys-h">Atajos de teclado<button type="button" class="st-keys-x" aria-label="Cerrar">&times;</button></div>' +
        KEYS.map(function (k) { return '<div class="st-keys-row"><kbd>' + k[0] + '</kbd><span>' + k[1] + '</span></div>'; }).join("") + '</div>';
      body.appendChild(ov);
      ov.addEventListener("click", function (e) { if (e.target === ov || e.target.closest(".st-keys-x")) ov.classList.remove("open"); });
    }
    ov.classList.add("open");
  }
  window.swiftShowKeys = showKeys;
  document.addEventListener("keydown", function (e) {
    var ov = document.querySelector(".st-keys.open");
    if (ov && e.key === "Escape") { ov.classList.remove("open"); e.stopPropagation(); return; }
    if (isTyping(e) || e.ctrlKey || e.altKey || e.metaKey) return;
    if (e.key === "?" || e.key === "F1") { e.preventDefault(); showKeys(); }
    else if ((e.key === "m" || e.key === "M") && !e.shiftKey) { e.preventDefault(); toggleMini(); }
  }, true);

  /* ---------------- Sección "Reproducción" en Configuración ---------------- */
  function cfgSection() {
    var pane = $("panel-set-menu");
    if (!pane || pane.querySelector(".st-play-cfg")) return;
    var sec = document.createElement("div");
    sec.className = "st-play-cfg";
    var row = function (id, label, val) {
      return '<div class="st-eq-row"><span>' + label + '</span><input type="range" id="' + id + '" min="-12" max="12" step="1" value="' + val + '"><b id="' + id + '-v">' + (val > 0 ? "+" : "") + val + ' dB</b></div>';
    };
    sec.innerHTML =
      '<h3 class="st-cfg-h">Reproducción</h3>' +
      '<div class="set-row mochy-cfg-row" style="flex-direction:column;align-items:stretch;gap:10px">' +
        '<div><div style="font-weight:600">Ecualizador</div><div style="font-size:11.5px;color:var(--muted)">Ajusta graves, medios y agudos. "Plano" deja el sonido original.</div></div>' +
        '<div class="mochy-cfg-speeds st-eq-presets">' + Object.keys(PRESETS).map(function (k) { return '<button type="button" class="mochy-cfg-speed st-eq-p" data-p="' + k + '">' + PRESETS[k].name + '</button>'; }).join("") + '</div>' +
        row("st-eq-low", "Graves", eq.low) + row("st-eq-mid", "Medios", eq.mid) + row("st-eq-high", "Agudos", eq.high) +
      '</div>' +
      '<div class="set-row mochy-cfg-row" style="flex-direction:column;align-items:flex-start;gap:8px">' +
        '<div><div style="font-weight:600">Fundido entre canciones</div><div style="font-size:11.5px;color:var(--muted)">La canción baja de volumen al final y la siguiente entra suave.</div></div>' +
        '<div class="mochy-cfg-speeds st-fade-opts">' + [[0, "Apagado"], [2, "2 s"], [4, "4 s"], [6, "6 s"], [8, "8 s"]].map(function (o) { return '<button type="button" class="mochy-cfg-speed st-fade-o" data-s="' + o[0] + '">' + o[1] + '</button>'; }).join("") + '</div>' +
      '</div>' +
      '<div class="set-row mochy-cfg-row"><div><div style="font-weight:600">Mini reproductor y temporizador</div><div style="font-size:11.5px;color:var(--muted)">Están en la barra del reproductor (icono de ventana y luna). Tecla M para el mini reproductor.</div></div>' +
        '<button type="button" class="btn-ghost st-keys-open" style="white-space:nowrap">Ver atajos</button></div>' +
      '<div class="mochy-cfg-sep"></div>';
    var after = pane.querySelector(".mochy-cfg");
    if (after && after.nextSibling) pane.insertBefore(sec, after.nextSibling); else pane.insertBefore(sec, pane.firstChild);

    function sync() {
      sec.querySelectorAll(".st-eq-p").forEach(function (b) {
        var p = PRESETS[b.dataset.p];
        b.classList.toggle("active", p.low === eq.low && p.mid === eq.mid && p.high === eq.high);
      });
      [["st-eq-low", "low"], ["st-eq-mid", "mid"], ["st-eq-high", "high"]].forEach(function (x) {
        var r = $(x[0]), v = $(x[0] + "-v");
        if (r && +r.value !== eq[x[1]]) { r.value = eq[x[1]]; r.dispatchEvent(new Event("input")); }
        if (v) v.textContent = (eq[x[1]] > 0 ? "+" : "") + eq[x[1]] + " dB";
      });
      sec.querySelectorAll(".st-fade-o").forEach(function (b) { b.classList.toggle("active", parseFloat(b.dataset.s) === fadeSecs); });
    }
    [["st-eq-low", "low"], ["st-eq-mid", "mid"], ["st-eq-high", "high"]].forEach(function (x) {
      var r = $(x[0]);
      r.addEventListener("input", function () {
        eq[x[1]] = parseInt(r.value, 10) || 0;
        save("swifttube.eq", JSON.stringify(eq));
        applyEq();
        var v = $(x[0] + "-v"); if (v) v.textContent = (eq[x[1]] > 0 ? "+" : "") + eq[x[1]] + " dB";
        sec.querySelectorAll(".st-eq-p").forEach(function (b) {
          var p = PRESETS[b.dataset.p];
          b.classList.toggle("active", p.low === eq.low && p.mid === eq.mid && p.high === eq.high);
        });
      });
    });
    sec.querySelectorAll(".st-eq-p").forEach(function (b) {
      b.addEventListener("click", function () {
        var p = PRESETS[b.dataset.p];
        eq = { low: p.low, mid: p.mid, high: p.high };
        save("swifttube.eq", JSON.stringify(eq));
        applyEq();
        sync();
      });
    });
    sec.querySelectorAll(".st-fade-o").forEach(function (b) {
      b.addEventListener("click", function () {
        fadeSecs = parseFloat(b.dataset.s) || 0;
        save("swifttube.fade", String(fadeSecs));
        if (!fadeSecs && fxOk() && !sleepFading) { fadedOut = false; window.spectrum.fade(1, 0.2); }
        sync();
      });
    });
    sec.querySelector(".st-keys-open").addEventListener("click", showKeys);
    sync();
  }
  var acc = $("acc-body");
  if (acc) new MutationObserver(function () { if ($("panel-set-menu")) cfgSection(); }).observe(acc, { childList: true, subtree: true });
})();
