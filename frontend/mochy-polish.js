/* ============================================================================
   SwiftTube · Mochy Polish  (JS aditivo — se carga DESPUÉS de mochy-mode.js)
   - Baja Cuenta y Ajustes al pie del rail izquierdo (conserva ids/handlers).
   - Marca la cuenta como "en línea" cuando hay sesión.
   - Pone iconos en las herramientas de letra (en vez de texto).
   NO toca la lógica de audio ni de app.js. Quitar su <script> revierte 100%.
   ========================================================================== */
(function () {
  "use strict";
  var body = document.body;
  if (!body) return;

  /* ---- 0) Iconos de pestañas (icons.js no trae lyrics / queue) ---- */
  function ensureIcons() {
    var I = window.ICONS || (window.ICONS = {});
    if (!I.lyrics) {
      I.lyrics = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">' +
        '<path d="M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4v-4H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z"/>' +
        '<path d="M6 8.5h12V10H6V8.5Zm0 3.2h8v1.5H6v-1.5Z"/></svg>';
    }
    if (!I.queue) {
      I.queue = '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor" aria-hidden="true">' +
        '<path d="M3 5h2v2H3V5Zm0 5h2v2H3v-2Zm0 5h2v2H3v-2Zm5-10h10v2H8V5Zm0 5h10v2H8v-2Zm0 5h6v2H8v-2Z"/>' +
        '<path d="M19 10.4V7.2l3-.7v5.2a2.2 2.2 0 1 1-2-2.2c.4 0 .8.1 1 .3Z"/></svg>';
    }
  }

  /* ---- 0b) Pestañas Letra/Cola: iconos + burbuja del contador ----
     Sólo cambia el innerHTML: los IDs y los onclick de app.js siguen intactos. */
  function iconifyTabs() {
    var lt = document.getElementById("tab-lyrics");
    var qt = document.getElementById("tab-queue");
    if (!lt || !qt) return;
    if (lt.dataset.mochyIco !== "1" || !lt.querySelector("svg")) {
      lt.dataset.mochyIco = "1";
      lt.setAttribute("title", "Letra");
      lt.setAttribute("aria-label", "Letra");
      lt.innerHTML = (window.ICONS.lyrics || "") + '<span class="mochy-sr-only">Letra</span>';
    }
    if (qt.dataset.mochyIco !== "1" || !qt.querySelector("svg")) {
      var old = document.getElementById("queue-count");
      var count = old ? (old.textContent || "").trim() : "0";
      qt.dataset.mochyIco = "1";
      qt.setAttribute("title", "Cola de reproducción");
      qt.setAttribute("aria-label", "Cola de reproducción");
      qt.innerHTML = (window.ICONS.queue || "") + '<span class="mochy-sr-only">Cola</span>';
      var badge = document.createElement("span");
      badge.id = "queue-count";
      badge.className = "np-badge";
      badge.textContent = count || "0";
      qt.appendChild(badge);
    }
  }

  /* ---- 0c) Herramientas de letra: Fuente · pill Recargar · desfase ----
     app.js escribe el nombre de la fuente y el valor del desfase; aquí sólo
     reordenamos y acortamos la vista. No se tocan los onclick. */
  function polishLyricTools() {
    var tools = document.getElementById("np-lyric-tools");
    if (!tools) return;
    var src = document.getElementById("ly-source");
    var reload = document.getElementById("ly-reload");
    var offset = tools.querySelector(".ly-offset-group");
    if (!src || !reload || !offset) return;

    if (reload.dataset.mochyIco !== "1" || !reload.querySelector("svg")) {
      reload.dataset.mochyIco = "1";
      reload.innerHTML = window.ICONS.reload || "";
    }

    var label = document.querySelector("#np-lyric-tools .mochy-source-label");
    if (!label) {
      label = document.createElement("span");
      label.className = "mochy-source-label";
      label.textContent = "Fuente";
    }
    if (label.parentElement !== tools) {
      tools.appendChild(label);
    }

    var text = src.querySelector(".ly-status-text");
    if (text) {
      var value = (text.textContent || "").trim();
      var short = value.split("·")[0].trim();
      if (short && text.textContent !== short) text.textContent = short;
    }
    label.style.display = src.style.display === "none" ? "none" : "";

    /* Orden visual: Fuente · LRCLIB | Recargar | desfase. */
    tools.insertBefore(src, tools.firstChild);
    tools.appendChild(reload);
    tools.appendChild(offset);
    tools.insertBefore(label, src);
  }

  /* ---- 0d) DURACIONES: segundos → ms, cache por id y "—" si se desconoce ----
     app.js hace fmt(t.duration) asumiendo ms. Algunos datos llegan en segundos
     o con duration: 0; aquí normalizamos SOLO la vista, sin tocar audio/Rust. */
  var durationCache = Object.create(null);

  function parseDuration(value) {
    if (value === null || value === undefined) return 0;
    if (typeof value === "string") {
      var s = value.trim();
      if (!s) return 0;
      if (/^\d+$/.test(s)) return parseDuration(Number(s));
      var m = s.match(/^(\d+):([0-5]?\d)(?:\.(\d+))?$/);
      if (!m) return 0;
      var sec = Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number("0." + m[3]) : 0);
      return Math.round(sec * 1000);
    }
    var n = Number(value);
    if (!isFinite(n) || n <= 0) return 0;
    /* < 1000 es claramente segundos (225 → 3:45); el resto ya está en ms. */
    return n < 1000 ? Math.round(n * 1000) : Math.round(n);
  }
  function formatDuration(ms) {
    ms = parseDuration(ms);
    if (!ms) return "—";
    var s = Math.floor(ms / 1000);
    return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
  }
  function trackKey(t) {
    if (!t || typeof t !== "object") return "";
    var id = t.id || t.videoId;
    if (id) return "id:" + String(id);
    if (!t.title && !t.artist) return "";
    return "ti:" + String(t.title || "") + "|" + String(t.artist || "");
  }
  function rememberDuration(t) {
    var key = trackKey(t);
    var ms = parseDuration(t && t.duration);
    if (key && ms > 0) durationCache[key] = ms;
  }
  function normalizeData(value, seen) {
    if (!value || typeof value !== "object" || seen.has(value)) return;
    seen.add(value);
    if (Array.isArray(value)) {
      value.forEach(function (v) { normalizeData(v, seen); });
      return;
    }
    if (Object.prototype.hasOwnProperty.call(value, "duration")) {
      var known = durationCache[trackKey(value)];
      var ms = parseDuration(value.duration) || known || 0;
      value.duration = ms;
      if (ms > 0) rememberDuration(value);
    }
    Object.keys(value).forEach(function (k) {
      if (k !== "duration") normalizeData(value[k], seen);
    });
  }
  function normalizeResult(res) {
    if (!res || typeof res !== "object") return res;
    try { normalizeData(res, new WeakSet()); } catch (_) {}
    return res;
  }
  function wrapRead(obj, name) {
    if (!obj || typeof obj[name] !== "function") return;
    var fn = obj[name];
    if (fn.__mochyDuration) return;
    obj[name] = function () {
      var self = this;
      var args = arguments;
      try {
        return Promise.resolve(fn.apply(self, args)).then(normalizeResult);
      } catch (e) {
        return Promise.reject(e);
      }
    };
    obj[name].__mochyDuration = true;
  }
  function wrapDurationApis() {
    var api = window.api;
    if (!api || api.__mochyDurationBound) return;
    api.__mochyDurationBound = true;
    [["cfg", "get"], ["lib", "list"], ["lib", "get"], ["lib", "playlists"],
      ["acc", "playlists"], ["acc", "playlist"], ["dl", "list"],
      ["yt", "search"], ["ytdlp", "search"]].forEach(function (pair) {
      wrapRead(api[pair[0]], pair[1]);
    });
  }
  function knownDuration(row) {
    if (!row) return 0;
    var id = row.getAttribute && row.getAttribute("data-id");
    if (id && durationCache["id:" + id]) return durationCache["id:" + id];
    var title = row.querySelector(".track-title, .np-q-title, .result-title, .card-title");
    var sub = row.querySelector(".track-sub, .np-q-sub, .card-sub");
    var artist = sub ? (sub.textContent || "").split("·")[0].trim() : "";
    var t = { title: title ? (title.textContent || "").trim() : "", artist: artist };
    return durationCache[trackKey(t)] || 0;
  }
  function fixDurations() {
    var nodes = document.querySelectorAll(".track-dur, .np-q-dur, .result-sub");
    Array.prototype.forEach.call(nodes, function (node) {
      if (node.dataset.mochyDurFixed) return;
      var row = node.closest(".track, .np-q-item, .result-item");
      var ms = knownDuration(row);
      var text = (node.textContent || "").trim();
      if (node.classList.contains("result-sub")) {
        var parts = text.split("·");
        if (parts.length < 2) return;
        var tail = parts[parts.length - 1].trim();
        var keep = /^\d+:\d{2}$/.test(tail) && parseDuration(tail) > 0;
        var value = ms ? formatDuration(ms) : (keep ? tail : "—");
        if (tail !== value) {
          parts[parts.length - 1] = " " + value;
          node.textContent = parts.join("·");
        }
      } else {
        var keepSimple = /^\d+:\d{2}$/.test(text) && parseDuration(text) > 0;
        var simple = ms ? formatDuration(ms) : (keepSimple ? text : "—");
        if (text !== simple) node.textContent = simple;
      }
      node.dataset.mochyDurFixed = "1";
    });
  }

  /* ---- 1) Mover Cuenta + Ajustes al pie del rail ---- */
  var FOOT_ITEMS = [
    { id: "btn-account", label: "Cuenta" },
    { id: "btn-settings", label: "Ajustes" }
  ];
  function mountRailFoot() {
    var side = document.querySelector(".sidebar");
    if (!side) return;
    var foot = document.getElementById("mochy-rail-foot");
    if (!foot) {
      foot = document.createElement("div");
      foot.id = "mochy-rail-foot";
      foot.className = "mochy-rail-foot";
      side.appendChild(foot);
    }
    FOOT_ITEMS.forEach(function (item) {
      var el = document.getElementById(item.id);
      if (!el) return;
      var wrap = foot.querySelector('[data-mochy-foot="' + item.id + '"]');
      if (!wrap) {
        wrap = document.createElement("div");
        wrap.className = "mochy-foot-item";
        wrap.setAttribute("data-mochy-foot", item.id);
        var label = document.createElement("span");
        label.className = "mochy-foot-label";
        label.textContent = item.label;
        wrap.appendChild(el);
        wrap.appendChild(label);
        foot.appendChild(wrap);
      } else if (el.parentElement !== wrap) {
        wrap.insertBefore(el, wrap.firstChild);
      }
    });
  }

  /* ---- 1b) Rail angosto por defecto, expandido al hover/foco ---- */
  function bindRail() {
    var side = document.querySelector(".sidebar");
    if (!side || side.dataset.mochyRailBound) return;
    side.dataset.mochyRailBound = "1";
    var open = function () { body.classList.add("mochy-rail-open"); };
    var close = function () { body.classList.remove("mochy-rail-open"); };
    side.addEventListener("mouseenter", open);
    side.addEventListener("mouseleave", close);
    side.addEventListener("focusin", open);
    side.addEventListener("focusout", function (e) {
      if (!side.contains(e.relatedTarget)) close();
    });
  }

  /* ---- 2) Indicador de sesión REAL ----
     app.js refreshAccount() consulta window.api.acc.status() y refleja el
     resultado en #btn-account.classList: "on" = conectada, "warn" = caducada.
     Esa clase es la señal auténtica; el avatar y el título son decoración. */
  function markOnline() {
    var acc = document.getElementById("btn-account");
    if (!acc) return;
    var online = acc.classList.contains("on") && !acc.classList.contains("warn");
    // Sólo escribimos si cambia, para no ruidar el MutationObserver.
    if (acc.classList.contains("mochy-online") !== online) {
      acc.classList.toggle("mochy-online", online);
    }
  }

  /* ---- 3) Iconos en herramientas de letra ---- */
  function iconifyTools() {
    var map = { "ly-minus": "−", "ly-plus": "+", "ly-offset": "↺" }; /* − + ↺ */
    Object.keys(map).forEach(function (id) {
      var b = document.getElementById(id);
      if (b) b.setAttribute("data-mochy-ico", map[id]);
    });
  }

  /* ---- 4) Carátula ambiental ÚNICA ----
     app.js ya escribe la portada que suena en .np-bg-blur / #musical-bg. La
     copiamos a --mochy-cover para que #np-root, #app-bg y los modales pinten
     exactamente la misma imagen, sin depender de la vista activa. */
  function coverUrl() {
    var nb = document.querySelector(".np-bg-blur");
    if (nb && nb.style.backgroundImage) return nb.style.backgroundImage;
    var mb = document.getElementById("musical-bg");
    if (mb && mb.style.backgroundImage) return mb.style.backgroundImage;
    var art = document.getElementById("np-overlay-art");
    var src = art && (art.currentSrc || art.src);
    if (src && src !== location.href && !/^about:/.test(src)) return 'url("' + src + '")';
    var ma = document.getElementById("musical-art");
    src = ma && ma.src;
    if (src && src !== location.href && !/^about:/.test(src)) return 'url("' + src + '")';
    return "none";
  }
  function syncCover() {
    var url = coverUrl();
    var root = document.getElementById("np-root");
    if (root && root.dataset.mochyCover !== url) {
      root.style.setProperty("--mochy-cover", url);
      root.dataset.mochyCover = url;
    }
    if (document.documentElement.dataset.mochyCover !== url) {
      document.documentElement.style.setProperty("--mochy-cover", url);
      document.documentElement.dataset.mochyCover = url;
    }
  }

  /* ---- 5) HERO: Reproducir arriba y Aleatorio a su lado ----
     Movemos los botones existentes (conservan sus handlers de app.js). */
  function arrangeHero() {
    var hero = document.getElementById("home-hero");
    var copy = hero && hero.querySelector(".home-hero-copy");
    var play = document.getElementById("home-hero-play");
    var shuffle = document.getElementById("home-shuffle");
    if (!copy || !play || !shuffle) return;
    var actions = copy.querySelector(".mochy-hero-actions");
    if (!actions) {
      actions = document.createElement("div");
      actions.className = "mochy-hero-actions";
      copy.insertBefore(actions, play);
    }
    if (play.parentElement !== actions) actions.appendChild(play);
    if (shuffle.parentElement !== actions) actions.appendChild(shuffle);
  }

  /* ---- 5b) Círculos SIEMPRE con glyph ----------
     app.js pone los SVG de Play/Aleatorio/borrar y de los controles del footer.
     Si un render intermedio los deja vacíos, los rellenamos desde ICONS sin
     tocar IDs, clases ni handlers. */
  function ensureRoundGlyphs() {
    var map = {
      "dl-play": "play",
      "dl-shuffle": "shuffle",
      "dl-clear-all": "trash",
      "btn-play": "play",
      "btn-shuffle": "shuffle",
      "btn-prev": "prev",
      "btn-next": "next",
      "btn-repeat": "repeat",
      "btn-viz": "viz",
      "btn-vol": "volume",
      "btn-np-dl": "download",
      "np-ov-dl": "download"
    };
    Object.keys(map).forEach(function (id) {
      var b = document.getElementById(id);
      if (!b || b.querySelector("svg")) return;
      var ico = window.ICONS && window.ICONS[map[id]];
      if (ico) b.innerHTML = ico;
    });
  }

  function refresh() {
    wrapDurationApis();
    ensureIcons();
    iconifyTabs();
    mountRailFoot();
    bindRail();
    markOnline();
    iconifyTools();
    polishLyricTools();
    arrangeHero();
    syncCover();
    ensureRoundGlyphs();
    fixDurations();
  }

  refresh();

  /* Re-aplica si la barra superior o la cuenta se re-renderizan. */
  var top = document.querySelector(".topbar") || body;
  try {
    new MutationObserver(function () {
      requestAnimationFrame(refresh);
    }).observe(top, { childList: true, subtree: true });
  } catch (_) {}

  /* La señal de sesión vive en las clases de #btn-account, que ya no está en
     el topbar: observamos el botón directamente. */
  var accNode = document.getElementById("btn-account");
  if (accNode && !accNode.dataset.mochyOnlineBound) {
    accNode.dataset.mochyOnlineBound = "1";
    try {
      new MutationObserver(function () {
        requestAnimationFrame(markOnline);
      }).observe(accNode, { attributes: true, attributeFilter: ["class", "title"] });
    } catch (_) {}
  }

  /* La portada cambia con la canción: observamos dónde app.js la escribe. */
  [".np-bg-blur", "#musical-bg"].forEach(function (sel) {
    var node = document.querySelector(sel);
    if (!node || node.dataset.mochyCoverBound) return;
    node.dataset.mochyCoverBound = "1";
    try {
      new MutationObserver(function () {
        requestAnimationFrame(syncCover);
      }).observe(node, { attributes: true, attributeFilter: ["style"] });
    } catch (_) {}
  });

  /* El hero se vuelve a renderizar al cambiar de vista. */
  var contentNode = document.querySelector(".content");
  if (contentNode && !contentNode.dataset.mochyHeroBound) {
    contentNode.dataset.mochyHeroBound = "1";
    try {
      new MutationObserver(function () {
        requestAnimationFrame(arrangeHero);
      }).observe(contentNode, { childList: true, subtree: true });
    } catch (_) {}
  }

  /* Las filas (Top, descargas, playlists y resultados) se re-renderizan:
     reescribimos sus duraciones sin recalcular audio ni tocar app.js. */
  try {
    new MutationObserver(function () {
      requestAnimationFrame(fixDurations);
    }).observe(body, { childList: true, subtree: true });
  } catch (_) {}

  /* app.js vuelve a escribir "Letra" como texto en #tab-lyrics al aplicar iconos:
     vigilamos ese nodo para recuperar el icono sin tocar su onclick. */
  ["tab-lyrics", "tab-queue"].forEach(function (id) {
    var node = document.getElementById(id);
    if (!node || node.dataset.mochyTabBound) return;
    node.dataset.mochyTabBound = "1";
    try {
      new MutationObserver(function () {
        requestAnimationFrame(iconifyTabs);
      }).observe(node, { childList: true });
    } catch (_) {}
  });

  /* La fuente se reescribe al cargar letras: reordenamos y acortamos de nuevo. */
  var sourceNode = document.getElementById("ly-source");
  if (sourceNode && !sourceNode.dataset.mochySourceBound) {
    sourceNode.dataset.mochySourceBound = "1";
    try {
      new MutationObserver(function () {
        requestAnimationFrame(polishLyricTools);
      }).observe(sourceNode, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["style"]
      });
    } catch (_) {}
  }

  /* Los controles se re-renderizan al cambiar de canción o de vista:
     vigilamos sus contenedores para que ningún círculo se quede sin glyph. */
  [".np-controls", "#view-downloads"].forEach(function (sel) {
    var node = document.querySelector(sel);
    if (!node || node.dataset.mochyGlyphBound) return;
    node.dataset.mochyGlyphBound = "1";
    try {
      new MutationObserver(function () {
        requestAnimationFrame(ensureRoundGlyphs);
      }).observe(node, { childList: true, subtree: true });
    } catch (_) {}
  });

  /* Y cuando se entra/sale del modo Mochy. */
  try {
    new MutationObserver(function () {
      requestAnimationFrame(refresh);
    }).observe(body, { attributes: true, attributeFilter: ["class"] });
  } catch (_) {}
})();

/* ===== Capa 5 (2026-12-09): ícono de Cola + botón Musical en el karaoke =====
   Aditivo. No cambia onclick de app.js: Cola usa el suyo (showTab("queue")) y
   el botón Musical llama a window.activarVistaMusical, que app.js ya expone. */
(function () {
  var body = document.body;
  if (!body) return;
  var QUEUE_SVG = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">' +
    '<path d="M3 6h13v2H3V6Zm0 5h13v2H3v-2Zm0 5h9v2H3v-2Zm15-1.5V8l5 3.25L18 14.5Z"/></svg>';
  var MUSICAL_SVG = (window.ICONS && window.ICONS.viz) ||
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">' +
    '<path d="M4 14h2v6H4v-6Zm4-6h2v12H8V8Zm4-4h2v16h-2V4Zm4 7h2v9h-2v-9Zm4-3h2v12h-2V8Z"/></svg>';

  function ensureButtons() {
    var tabs = document.querySelector(".np-tabs");
    var qt = document.getElementById("tab-queue");
    var on = body.classList.contains("mochy-mode");
    if (qt && on && !qt.querySelector("svg")) {
      qt.insertAdjacentHTML("afterbegin", QUEUE_SVG);
    }
    var mb = document.getElementById("mochy-btn-musical");
    if (!on) {
      if (mb) mb.remove();
      return;
    }
    /* Capa 7: el botón Musical del karaoke se retiró (a pedido del usuario);
       el acceso a Musical queda en el toggle y en la barra inferior. */
    if (mb) mb.remove();
    if (false && tabs && !mb) {
      mb = document.createElement("button");
      mb.id = "mochy-btn-musical";
      mb.type = "button";
      mb.title = "Vista Musical";
      mb.setAttribute("aria-label", "Vista Musical");
      mb.innerHTML = MUSICAL_SVG;
      mb.addEventListener("click", function () {
        if (typeof window.activarVistaMusical === "function") window.activarVistaMusical();
      });
      tabs.appendChild(mb);
    }
  }

  ensureButtons();
  setTimeout(ensureButtons, 400);
  try {
    new MutationObserver(function () { requestAnimationFrame(ensureButtons); })
      .observe(body, { attributes: true, attributeFilter: ["class"] });
    var qt = document.getElementById("tab-queue");
    if (qt) new MutationObserver(function () { requestAnimationFrame(ensureButtons); })
      .observe(qt, { childList: true });
  } catch (_) {}
})();

/* ===== Capa 6 (2026-12-09): accesos rápidos en el footer =====
   Sustituyen al volumen en la barra (el volumen sigue en Karaoke y Musical).
   Usan lo que app.js ya expone: #btn-viz (abre/cierra el reproductor),
   window.switchViewKaraoke / switchViewMusical, #tab-queue y el buscador. */
(function () {
  var body = document.body;
  if (!body) return;
  function svg(d) {
    return '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="' + d + '"/></svg>';
  }
  var ICON = {
    karaoke: svg("M12 14a3 3 0 0 0 3-3V5a3 3 0 0 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-3.08A7 7 0 0 0 19 11h-2Z"),
    musical: svg("M4 14h2v6H4v-6Zm4-6h2v12H8V8Zm4-4h2v16h-2V4Zm4 7h2v9h-2v-9Zm4-3h2v12h-2V8Z"),
    queue: svg("M3 6h13v2H3V6Zm0 5h13v2H3v-2Zm0 5h9v2H3v-2Zm15-1.5V8l5 3.25L18 14.5Z"),
    artist: svg("M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm0 2c-3.3 0-8 1.7-8 5v1h16v-1c0-3.3-4.7-5-8-5Z")
  };
  function isOpen() {
    var r = document.getElementById("np-root");
    return !!(r && r.classList.contains("open") && !r.classList.contains("closing"));
  }
  /* Primero se abre el reproductor (en la vista que tenía) y luego se cambia
     de vista: así app.js no deja una clase de animación colgada. */
  function openIn(view) {
    var go = function () {
      if (view === "musical" && window.switchViewMusical) window.switchViewMusical();
      if (view !== "musical" && window.switchViewKaraoke) window.switchViewKaraoke();
    };
    var viz = document.getElementById("btn-viz");
    if (!isOpen() && viz) {
      viz.click();
      setTimeout(go, 60);
    } else {
      go();
    }
  }
  var ACTIONS = [
    { id: "artist", title: "Buscar al artista", run: function () {
        var a = document.getElementById("np-artist");
        var s = document.getElementById("search");
        var name = a ? (a.textContent || "").trim() : "";
        if (!s || name.length < 2) return;
        s.value = name;
        s.dispatchEvent(new Event("input", { bubbles: true }));
        s.focus();
      } },
    { id: "queue", title: "Ver cola", run: function () {
        openIn("karaoke");
        setTimeout(function () {
          var q = document.getElementById("tab-queue");
          if (q) q.click();
        }, 140);
      } },
    { id: "karaoke", title: "Modo Karaoke", run: function () { openIn("karaoke"); } },
    // Abre el visualizador en la vista en la que se cerró (Karaoke de serie)
    { id: "musical", title: "Abrir visualizador", run: function () {
        var viz = document.getElementById("btn-viz");
        if (!isOpen() && viz) viz.click();
      } }
  ];
  function ensure() {
    var right = document.querySelector("footer.player .np-right");
    var box = document.querySelector("footer.player .mochy-np-actions");
    if (!body.classList.contains("mochy-mode")) {
      if (box) box.remove();
      return;
    }
    if (!right || box) return;
    box = document.createElement("div");
    box.className = "mochy-np-actions";
    ACTIONS.forEach(function (a) {
      var b = document.createElement("button");
      b.type = "button";
      b.className = "mochy-np-act";
      b.setAttribute("data-act", a.id);
      b.title = a.title;
      b.setAttribute("aria-label", a.title);
      b.innerHTML = ICON[a.id];
      b.addEventListener("click", function (e) { e.stopPropagation(); a.run(); });
      box.appendChild(b);
    });
    right.insertBefore(box, right.firstChild);
  }
  ensure();
  setTimeout(ensure, 400);
  try {
    new MutationObserver(function () { requestAnimationFrame(ensure); })
      .observe(body, { attributes: true, attributeFilter: ["class"] });
  } catch (_) {}
})();

/* ===== Capa 10 (2026-12-09): controles laterales que se ocultan solos =====
   Mientras el ratón se mueve dentro del reproductor, #np-root lleva la clase
   "mochy-pointer-active"; a los 2,2 s sin movimiento se quita. */
(function () {
  var root = document.getElementById("np-root");
  if (!root) return;
  var timer = null;
  function wake() {
    if (!document.body.classList.contains("mochy-mode")) return;
    root.classList.add("mochy-pointer-active");
    clearTimeout(timer);
    timer = setTimeout(function () { root.classList.remove("mochy-pointer-active"); }, 2200);
  }
  root.addEventListener("mousemove", wake, { passive: true });
  root.addEventListener("mousedown", wake, { passive: true });
  root.addEventListener("mouseleave", function () {
    clearTimeout(timer);
    root.classList.remove("mochy-pointer-active");
  });
})();

/* ===== Capa 11 (2026-12-09): detectar portadas 16:9 con franjas =====
   Si la portada del karaoke es apaisada (miniatura de YouTube), se marca con
   .mochy-letterbox para que el CSS muestre sólo el cuadrado central. */
(function () {
  function check(img) {
    if (!img || !img.naturalWidth || !img.naturalHeight) return;
    var wide = img.naturalWidth / img.naturalHeight > 1.4;
    img.classList.toggle("mochy-letterbox", wide);
  }
  var img = document.getElementById("np-overlay-art");
  if (!img) return;
  img.addEventListener("load", function () { check(img); });
  check(img);
})();

/* ===== Capa 12 (2026-12-09): hero de Mi música + atajos de desfase =====
   Hero: usa las tarjetas de playlist que app.js ya dibujó en #library-grid
   (imagen, nombre, nº de canciones). "Ver" hace click en la tarjeta original,
   así se abre la playlist por el camino de siempre. Avanza solo cada 7 s. */
(function () {
  var body = document.body;
  var view = document.getElementById("view-library");
  var grid = document.getElementById("library-grid");
  if (!view || !grid) return;
  var idx = 0, timer = null, hero = null;

  function slides() {
    return Array.prototype.slice.call(grid.querySelectorAll(".card")).slice(0, 5).map(function (c) {
      var img = c.querySelector(".card-art");
      var t = c.querySelector(".card-title");
      var s = c.querySelector(".card-sub");
      return { card: c, img: img ? (window.__stUpgradeThumb ? window.__stUpgradeThumb(img.src) : img.src) : "", title: t ? t.textContent : "", sub: s ? s.textContent : "" };
    }).filter(function (x) { return x.title; });
  }
  function show(list, i) {
    if (!hero || !list.length) return;
    idx = (i + list.length) % list.length;
    var s = list[idx];
    var bg = hero.querySelector(".mochy-lib-hero-bg");
    var nbg = bg.cloneNode(false);
    nbg.style.backgroundImage = s.img ? 'url("' + s.img.replace(/"/g, '\\"') + '")' : "none";
    bg.replaceWith(nbg);
    hero.querySelector(".mochy-lib-hero-title").textContent = s.title;
    hero.querySelector(".mochy-lib-hero-sub").textContent = s.sub;
    var copy = hero.querySelector(".mochy-lib-hero-copy");
    copy.style.animation = "none"; void copy.offsetWidth; copy.style.animation = "";
    hero.querySelectorAll(".mochy-lib-hero-dots button").forEach(function (d, j) {
      d.classList.toggle("active", j === idx);
    });
  }
  function build() {
    var on = body.classList.contains("mochy-mode");
    var list = slides();
    if (!on || !list.length) {
      if (hero) { hero.remove(); hero = null; }
      view.classList.remove("has-mochy-hero");
      clearInterval(timer);
      return;
    }
    if (!hero) {
      hero = document.createElement("section");
      hero.className = "mochy-lib-hero";
      hero.setAttribute("aria-label", "Destacado");
      hero.innerHTML =
        '<div class="mochy-lib-hero-bg"></div>' +
        '<div class="mochy-lib-hero-copy">' +
        '<span class="mochy-lib-hero-eyebrow"></span>' +
        '<h1 class="mochy-lib-hero-title"></h1>' +
        '<span class="mochy-lib-hero-sub"></span>' +
        '<button type="button" class="mochy-lib-hero-btn">Ver →</button>' +
        "</div>" +
        '<div class="mochy-lib-hero-dots"></div>';
      var title = view.querySelector(".view-title");
      view.insertBefore(hero, title ? title.nextSibling : view.firstChild);
      hero.querySelector(".mochy-lib-hero-btn").addEventListener("click", function () {
        var l = slides();
        if (l[idx]) l[idx].card.click();
      });
    }
    var h = new Date().getHours();
    hero.querySelector(".mochy-lib-hero-eyebrow").textContent =
      (h < 12 ? "Buenos días" : h < 19 ? "Buenas tardes" : "Buenas noches") + " · Bienvenido de vuelta";
    var dots = hero.querySelector(".mochy-lib-hero-dots");
    dots.innerHTML = "";
    list.forEach(function (_, j) {
      var d = document.createElement("button");
      d.type = "button";
      d.setAttribute("aria-label", "Destacado " + (j + 1));
      d.addEventListener("click", function () { show(slides(), j); restart(); });
      dots.appendChild(d);
    });
    view.classList.add("has-mochy-hero");
    show(list, Math.min(idx, list.length - 1));
    restart();
  }
  function restart() {
    clearInterval(timer);
    timer = setInterval(function () {
      if (document.hidden || view.classList.contains("hidden")) return;
      show(slides(), idx + 1);
    }, 7000);
  }
  var pending = null;
  function schedule() { clearTimeout(pending); pending = setTimeout(build, 120); }
  try {
    new MutationObserver(schedule).observe(grid, { childList: true });
    new MutationObserver(schedule).observe(body, { attributes: true, attributeFilter: ["class"] });
  } catch (_) {}
  schedule();

  /* Top música: nº de filas de la rejilla numerada (3 columnas). */
  var homeBody = document.getElementById("home-body");
  if (homeBody) {
    try {
      new MutationObserver(function () {
        var t = document.getElementById("home-tracks");
        if (!t) return;
        var n = t.querySelectorAll(".track").length;
        t.style.setProperty("--mochy-top-rows", String(Math.max(1, Math.ceil(n / 3))));
      }).observe(homeBody, { childList: true, subtree: true });
    } catch (_) {}
  }
})();

/* Atajos de desfase de letra (la fila de botones se ocultó del karaoke):
   [  atrasa 0.5 s · ]  adelanta 0.5 s · \  vuelve a 0.0 s.
   Pulsan los botones originales (#ly-minus/#ly-plus/#ly-offset) de app.js. */
(function () {
  var toast = null, tt = null;
  function say(text) {
    if (!toast) {
      toast = document.createElement("div");
      toast.className = "mochy-toast";
      document.body.appendChild(toast);
    }
    toast.textContent = text;
    toast.classList.add("show");
    clearTimeout(tt);
    tt = setTimeout(function () { toast.classList.remove("show"); }, 1400);
  }
  document.addEventListener("keydown", function (e) {
    if (!document.body.classList.contains("mochy-mode")) return;
    var root = document.getElementById("np-root");
    if (!root || !root.classList.contains("open")) return;
    var tag = (e.target && e.target.tagName) || "";
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    var map = { "[": "ly-minus", "]": "ly-plus", "\\": "ly-offset" };
    var id = map[e.key];
    if (!id) return;
    var b = document.getElementById(id);
    if (!b) return;
    e.preventDefault();
    b.click();
    var off = document.getElementById("ly-offset");
    say("Desfase de letra: " + (off ? off.textContent.trim() : ""));
  });
})();

/* ===== Capa 13 (2026-12-09): tema Miku + marca minimalista =====
   - body.mochy-miku activa el tema (por defecto sí); se guarda en
     localStorage "swifttube.mochy.miku" y se cambia desde el panel ✦ Mochy.
   - El nombre se parte en <b>Swift</b><i>Tube</i> sólo para estilo.
   - Tres notas musicales decorativas en el hero de Mi música. */
(function () {
  var body = document.body;
  var KEY = "swifttube.mochy.miku";
  function read() { try { return localStorage.getItem(KEY); } catch (_) { return null; } }
  function save(v) { try { localStorage.setItem(KEY, v); } catch (_) {} }
  var on = read() !== "0";
  function apply() { body.classList.toggle("mochy-miku", on); }
  apply();

  function brand() {
    var n = document.querySelector(".brand-name");
    if (n && !n.querySelector("b")) {
      var t = (n.textContent || "").trim();
      if (t === "SwiftTube") n.innerHTML = "<b>Swift</b><i>Tube</i>";
    }
  }
  brand();

  function panelRow() {
    var panel = document.getElementById("mochy-panel");
    if (!panel || panel.querySelector(".mochy-theme-row")) return;
    var row = document.createElement("label");
    row.className = "mochy-theme-row";
    row.innerHTML = '<span>Tema Miku</span><input type="checkbox" class="mochy-theme-switch" aria-label="Tema Miku">';
    var input = row.querySelector("input");
    input.checked = on;
    input.addEventListener("click", function (e) { e.stopPropagation(); });
    input.addEventListener("change", function () {
      on = input.checked;
      save(on ? "1" : "0");
      apply();
    });
    var h = panel.querySelector("h4");
    panel.insertBefore(row, h ? h : panel.firstChild);
  }
  panelRow();
  setTimeout(panelRow, 500);

  function notes() {
    var hero = document.querySelector(".mochy-lib-hero");
    if (!hero || hero.querySelector(".mochy-note")) return;
    [72, 80, 88].forEach(function (left) {
      var s = document.createElement("span");
      s.className = "mochy-note";
      s.style.left = left + "%";
      hero.appendChild(s);
    });
  }
  try {
    var lib = document.getElementById("view-library");
    if (lib) new MutationObserver(function () { requestAnimationFrame(notes); }).observe(lib, { childList: true });
  } catch (_) {}
  setTimeout(notes, 800);
})();

/* ===================== Capa 15 · Miku en la cabecera del karaoke =====================
   Con el tema Miku, mueve la bailarina del karaoke encima de la letra; sin el tema,
   la devuelve a su sitio original. Solo mueve el nodo: app.js la sigue encontrando
   por id y la anima igual. */
(function () {
  function place() {
    var miku = document.getElementById("np-overlay-miku-anim");
    var view = document.getElementById("view-karaoke");
    if (!miku || !view) return;
    var right = view.querySelector(".np-overlay-right");
    var left = view.querySelector(".np-overlay-left");
    if (!right || !left) return;
    if (!miku.__mochyHome) miku.__mochyHome = { parent: miku.parentNode, next: miku.nextSibling };
    // En los tres temas el personaje (Miku, Klee o el GIF personalizado) va encima de la letra
    var on = document.body.classList.contains("st-ui") && !document.body.classList.contains("miku-centro");
    if (on) {
      var vp = right.querySelector(".np-lyrics-viewport");
      if (miku.parentNode !== right) right.insertBefore(miku, vp || right.firstChild);
      right.classList.add("mochy-has-miku");
      align();
    } else if (miku.parentNode === right) {
      var h = miku.__mochyHome;
      h.parent.insertBefore(miku, h.next && h.next.parentNode === h.parent ? h.next : null);
      right.classList.remove("mochy-has-miku");
    }
  }
  // Centra al personaje sobre la letra.
  function align() {
    var miku = document.getElementById("np-overlay-miku-anim");
    var ly = document.getElementById("np-lyrics");
    if (!miku || !ly || !miku.parentNode || !miku.parentNode.classList.contains("mochy-has-miku")) return;
    var pr = miku.parentNode.getBoundingClientRect();
    var lr = ly.getBoundingClientRect();
    if (!pr.width || !lr.width) return;
    // Centrado sobre la columna de la letra
    var padP = parseFloat(getComputedStyle(miku.parentNode).paddingLeft) || 0;
    var mw = miku.getBoundingClientRect().width || 110;
    var cx = lr.left + lr.width / 2;
    var x = Math.max(0, Math.round(cx - pr.left - padP - mw / 2));
    miku.style.setProperty("--mochy-miku-x", x + "px");
  }
  function init() {
    place();
    window.addEventListener("resize", align);
    var v = document.getElementById("view-karaoke");
    if (v && window.ResizeObserver) new ResizeObserver(align).observe(v);
    var later = function () { requestAnimationFrame(align); setTimeout(align, 700); };
    if (v) new MutationObserver(later).observe(v, { attributes: true, attributeFilter: ["class"] });
    var lyx = document.getElementById("np-lyrics");
    if (lyx) new MutationObserver(later).observe(lyx, { childList: true });
    new MutationObserver(place).observe(document.body, { attributes: true, attributeFilter: ["class"] });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

/* ===================== Capa 16 · Temas, Configuración y modo ligero =====================
   Tres temas, elegidos en Configuración → Menú y General:
     original → el diseño clásico de SwiftTube en negro (YouTube Music), pulido
     mochy    → estilo Mochy con la portada difuminada de fondo y su personaje original
     miku     → estilo Mochy turquesa con la Miku propia (60 fps)
   Además: modo ligero (de serie en la versión "PC de bajos recursos") y velocidad
   de animaciones. Ctrl+Shift+M pasa al siguiente tema. */
(function () {
  var body = document.body;
  var K_THEME = "swifttube.theme", K_MIKU = "swifttube.mochy.miku",
      K_SPEED = "swifttube.mochy.speed", K_LITE = "swifttube.lite";
  var THEMES = ["original", "mochy", "miku"];
  var K_THEME2 = "swifttube.theme2";
  function read(k) { try { return localStorage.getItem(k); } catch (_) { return null; } }
  function save(k, v) { try { localStorage.setItem(k, v); } catch (_) {} }
  function mochyBtn() { return document.getElementById("btn-mochy-mode"); }

  body.classList.add("mochy-cfg-ui", "st-ui");

  // swifttube.theme2: original (negro clásico) | mochy | miku.
  // Migra la clave anterior, donde "original" era Mochy y "crudo" el clásico.
  var theme = read(K_THEME2);
  if (THEMES.indexOf(theme) === -1) {
    var old = read(K_THEME);
    // Sin elección guardada: el tema principal es Mochy
    theme = old === "crudo" ? "original" : old === "original" ? "mochy" : old === "miku" ? "miku" : "mochy";
  }

  function applyTheme(t) {
    theme = t;
    save(K_THEME2, t);
    var wantMochy = t !== "original";
    if (body.classList.contains("mochy-mode") !== wantMochy && mochyBtn()) mochyBtn().click();
    var miku = t === "miku";
    save(K_MIKU, miku ? "1" : "0");
    body.classList.toggle("mochy-miku", miku);
    THEMES.forEach(function (x) { body.classList.toggle("st-theme-" + x, x === t); });
    document.querySelectorAll(".st-theme-card").forEach(function (c) {
      c.classList.toggle("active", c.dataset.theme === t);
      c.setAttribute("aria-pressed", c.dataset.theme === t ? "true" : "false");
    });
  }
  applyTheme(theme);

  window.addEventListener("keydown", function (e) {
    if (e.ctrlKey && e.shiftKey && (e.key === "m" || e.key === "M")) {
      e.preventDefault();
      e.stopImmediatePropagation();
      applyTheme(THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]);
    }
  }, true);

  // Modo ligero
  var lite = read(K_LITE);
  // Apagado de serie (también en la versión Lite, que ya va optimizada por dentro);
  // solo se activa si el usuario lo enciende en Configuración.
  lite = lite === "1";
  function applyLite() { body.classList.toggle("mochy-lite", lite); }
  applyLite();

  var CARDS = [
    { id: "mochy", name: "Mochy", desc: "Cristal, portada de fondo y animaciones suaves" },
    { id: "miku", name: "Hatsune Miku", desc: "Turquesa con su Miku bailando" },
    { id: "original", name: "Original", desc: "El negro de siempre, estilo YouTube Music", badge: "Mejor rendimiento" }
  ];

  function rangeFill(r) {
    var min = parseFloat(r.min) || 0, max = parseFloat(r.max) || 100, v = parseFloat(r.value) || 0;
    r.style.setProperty("--st-p", (((v - min) / (max - min || 1)) * 100).toFixed(1) + "%");
  }

  function inject() {
    var pane = document.getElementById("panel-set-menu");
    var accBody = document.getElementById("acc-body");
    if (accBody) {
      accBody.querySelectorAll('input[type="range"]').forEach(function (r) {
        if (r.__stFill) return;
        r.__stFill = true;
        rangeFill(r);
        r.addEventListener("input", function () { rangeFill(r); });
      });
    }
    if (pane && !pane.querySelector(".st-note-original")) {
      var sel = pane.querySelector("#set-home-bg-mode");
      var row = sel && sel.closest(".set-row");
      if (row) {
        var note = document.createElement("div");
        note.className = "st-note-original";
        note.textContent = "Con el tema Original el fondo de la app es siempre negro; esta opción se aplica en Mochy y Hatsune Miku.";
        row.insertAdjacentElement("afterend", note);
      }
    }
    if (!pane || pane.querySelector(".mochy-cfg")) return;
    var sec = document.createElement("div");
    sec.className = "mochy-cfg";
    var speed = parseFloat(read(K_SPEED) || "1");
    var speeds = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
    sec.innerHTML =
      '<h3 class="st-cfg-h">Tema de SwiftTube</h3>' +
      '<div class="st-theme-grid" role="group" aria-label="Tema">' +
      CARDS.map(function (c) {
        return '<button type="button" class="st-theme-card' + (c.id === theme ? " active" : "") + '" data-theme="' + c.id + '" aria-pressed="' + (c.id === theme) + '">' +
          '<span class="st-theme-prev st-prev-' + c.id + '"><i class="st-p-side"></i><i class="st-p-card"></i><i class="st-p-bar"></i><i class="st-p-dot"></i><i class="st-p-char"></i></span>' +
          '<span class="st-theme-name">' + c.name + '</span>' +
          '<span class="st-theme-desc">' + c.desc + '</span>' +
          (c.badge ? '<span class="st-theme-badge">' + c.badge + '</span>' : '') + '</button>';
      }).join("") +
      '</div>' +
      '<div class="set-row mochy-cfg-row"><div><div style="font-weight:600">Modo ligero (PC con poca RAM o CPU antigua)</div>' +
      '<div style="font-size:11.5px;color:var(--muted)">Quita desenfoques, brillos y animaciones de la interfaz; los personajes siguen bailando. Recomendado en equipos lentos.</div></div>' +
      '<input type="checkbox" id="mcfg-lite"' + (lite ? " checked" : "") + ' /></div>' +
      '<div class="set-row mochy-cfg-row st-speed-row" style="flex-direction:column;align-items:flex-start;gap:8px"><div><div style="font-weight:600">Velocidad de las animaciones</div>' +
      '<div style="font-size:11.5px;color:var(--muted)">1× es la normal. Más alto = transiciones más rápidas.</div></div>' +
      '<div class="mochy-cfg-speeds">' + speeds.map(function (s) {
        return '<button type="button" class="mochy-cfg-speed' + (s === speed ? " active" : "") + '" data-speed="' + s + '">' + s + '×</button>';
      }).join("") + '</div></div>' +
      '<div class="mochy-cfg-sep"></div>';
    pane.insertBefore(sec, pane.firstChild);

    sec.querySelectorAll(".st-theme-card").forEach(function (c) {
      c.addEventListener("click", function () { applyTheme(c.dataset.theme); });
    });
    sec.querySelector("#mcfg-lite").addEventListener("change", function (e) {
      lite = e.target.checked; save(K_LITE, lite ? "1" : "0"); applyLite();
    });
    sec.querySelectorAll(".mochy-cfg-speed").forEach(function (b) {
      b.addEventListener("click", function () {
        var orig = document.querySelector('#mochy-panel .mochy-speed-row button[data-speed="' + b.dataset.speed + '"]');
        if (orig) orig.click(); else save(K_SPEED, b.dataset.speed);
        sec.querySelectorAll(".mochy-cfg-speed").forEach(function (x) { x.classList.toggle("active", x === b); });
      });
    });
  }
  new MutationObserver(function () { if (document.getElementById("acc-body")) inject(); })
    .observe(document.getElementById("acc-body") || body, { childList: true, subtree: true });
})();

/* ===================== Capa 18 · Miku 60 fps en la GPU =====================
   La hoja de 182 cuadros se mueve con transform (dos capas: filas y columnas),
   que el navegador anima en la GPU aunque la página esté ocupada. Antes se
   animaba background-position, que va por el hilo principal y daba tirones. */
(function () {
  function ensure() {
    document.querySelectorAll(".np-dance-anim").forEach(function (el) {
      if (el.querySelector(".mk60-y")) return;
      var y = document.createElement("div");
      y.className = "mk60-y";
      var x = document.createElement("div");
      x.className = "mk60-x";
      y.appendChild(x);
      el.appendChild(y);
    });
  }
  ensure();
  setTimeout(ensure, 1500);
})();

/* ===================== Capa 19 · Portadas nítidas =====================
   Las playlists llegaban con miniaturas pequeñas (=w60/=w120 de Google o
   default/mqdefault de YouTube) y se veían pixeladas al agrandarse. Se piden
   en 544 px; si esa versión falla, el propio onerror de app.js vuelve a la
   original. */
(function () {
  function upgrade(u) {
    if (!u || typeof u !== "string") return u;
    if (/googleusercontent\.com|ggpht\.com/i.test(u)) {
      var m = u.match(/=w(\d+)-h\d+/i) || u.match(/=s(\d+)/i);
      if (m && parseInt(m[1], 10) >= 400) return u;
      if (/=w\d+-h\d+/i.test(u)) return u.replace(/=w\d+-h\d+[^"'\s)]*/i, "=w544-h544-l90-rj");
      if (/=s\d+/i.test(u)) return u.replace(/=s\d+[^"'\s)]*/i, "=s544");
      if (u.indexOf("=") === -1) return u + "=w544-h544-l90-rj";
      return u;
    }
    var y = u.match(/^(https?:\/\/i\d?\.ytimg\.com\/vi(?:_webp)?\/[^/]+\/)(default|mqdefault|hq1|hq2|hq3)\.(jpg|webp)(\?.*)?$/i);
    if (y) return y[1].replace("/vi_webp/", "/vi/") + "hqdefault.jpg";
    return u;
  }
  window.__stUpgradeThumb = upgrade;
  var SEL = ".pl-item img, #library-grid img, .card img, .mochy-lib-hero img";
  function fix(img) {
    if (!img || img.dataset.stFail) return;
    var cur = img.getAttribute("src") || "";
    var up = upgrade(cur);
    if (up && up !== cur) {
      if (!img.__stErr) {
        img.__stErr = true;
        img.addEventListener("error", function () { img.dataset.stFail = "1"; }, true);
      }
      img.setAttribute("src", up);
    }
  }
  function scan(root) { (root || document).querySelectorAll(SEL).forEach(fix); }
  scan();
  new MutationObserver(function (muts) {
    for (var i = 0; i < muts.length; i++) {
      var m = muts[i];
      if (m.type === "attributes" && m.target.tagName === "IMG" && m.target.matches(SEL)) fix(m.target);
      else if (m.addedNodes && m.addedNodes.length) {
        m.addedNodes.forEach(function (n) {
          if (n.nodeType !== 1) return;
          if (n.tagName === "IMG" && n.matches(SEL)) fix(n); else scan(n);
        });
      }
    }
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] });
})();

/* ===================== Capa 20 · Miku al ritmo de la canción =====================
   La Miku baila más despacio de base (70 %) y acelera hasta su velocidad normal
   cuando la canción tiene más energía. Solo cambia la velocidad de las dos
   animaciones de la GPU (no añade trabajo por cuadro). */
(function () {
  var rate = 0.8;
  function anims() {
    var out = [];
    document.querySelectorAll(".mk60-y, .mk60-x").forEach(function (e) {
      if (!e.getAnimations) return;
      e.getAnimations().forEach(function (a) {
        if (a.animationName === "mk60y" || a.animationName === "mk60x") out.push(a);
      });
    });
    return out;
  }
  setInterval(function () {
    var body = document.body;
    if (!body.classList.contains("mochy-miku") || body.classList.contains("paused")) return;
    var root = document.getElementById("np-root");
    if (!root || !root.classList.contains("open")) return;
    var lvl = 0;
    try { var b = window.spectrum && window.spectrum.bands(); if (b) lvl = b.level || 0; } catch (_) {}
    var target = 0.7 + Math.min(1, lvl * 3) * 0.3;
    rate += (target - rate) * 0.3;
    var r = Math.round(rate * 20) / 20;
    anims().forEach(function (a) { if (Math.abs(a.playbackRate - r) > 0.001) a.playbackRate = r; });
  }, 600);
})();

/* ===================== Capa 21 · El visualizador arranca en Karaoke =====================
   Al iniciar la app el visualizador queda en Karaoke. Luego se abre en la vista
   en la que se cerró: si cierras en Musical, vuelve a abrir en Musical. */
(function () {
  var root = document.getElementById("np-root");
  if (!root) return;
  function toKaraoke() {
    if (root.classList.contains("open") || root.classList.contains("closing")) return;
    if (window.switchViewKaraoke) window.switchViewKaraoke();
  }
  // Solo al arrancar: después se respeta la vista en la que se cerró
  setTimeout(toKaraoke, 1500);
})();

/* ===================== Capa 22 · Arranque animado =====================
   El script del <body> ya aplicó el tema (sin parpadeo) y ocultó la interfaz con
   .st-booting. Aquí se espera a que Mi música esté pintada y se revela todo con
   una entrada escalonada. El tema Original (rendimiento) no lleva animación. */
(function () {
  var body = document.body;
  if (!body.classList.contains("st-booting")) return;
  var done = false;
  function reveal() {
    if (done) return;
    done = true;
    requestAnimationFrame(function () {
      body.classList.add("st-boot-in");
      body.classList.remove("st-booting");
      setTimeout(function () { body.classList.remove("st-boot-in"); }, 1400);
    });
  }
  var t0 = Date.now();
  (function wait() {
    var grid = document.getElementById("library-grid");
    var ready = grid && grid.children.length > 0;
    if (ready || Date.now() - t0 > 1200) { setTimeout(reveal, ready ? 120 : 0); return; }
    setTimeout(wait, 60);
  })();
})();

/* ===================== Capa 24 · Controles multimedia de Windows =====================
   Teclas multimedia del teclado (play/pausa, siguiente, anterior) y el panel de
   Windows con portada, título y artista. Usa los botones del reproductor, así
   que la lógica de reproducción de app.js no cambia. */
(function () {
  var ms = navigator.mediaSession;
  if (!ms || typeof MediaMetadata === "undefined") return;
  var audio = document.getElementById("audio");
  function click(id) { var b = document.getElementById(id); if (b) b.click(); }
  function meta() {
    var t = document.getElementById("np-title"), a = document.getElementById("np-artist"), img = document.getElementById("np-art");
    var title = t ? (t.textContent || "").trim() : "";
    if (!title || title === "—") return;
    var src = img && img.src && /^https?:/i.test(img.src) ? img.src : "";
    if (src && window.__stUpgradeThumb) src = window.__stUpgradeThumb(src);
    try {
      ms.metadata = new MediaMetadata({
        title: title,
        artist: a ? (a.textContent || "").trim() : "",
        album: "SwiftTube",
        artwork: src ? [{ src: src, sizes: "512x512" }] : []
      });
    } catch (_) {}
  }
  var pending = null;
  function later() { clearTimeout(pending); pending = setTimeout(meta, 150); }
  ["np-title", "np-artist", "np-art"].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) new MutationObserver(later).observe(el, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ["src"] });
  });
  function set(action, fn) { try { ms.setActionHandler(action, fn); } catch (_) {} }
  set("play", function () { if (audio && audio.paused) click("btn-play"); });
  set("pause", function () { if (audio && !audio.paused) click("btn-play"); });
  set("nexttrack", function () { click("btn-next"); });
  set("previoustrack", function () { click("btn-prev"); });
  set("seekto", function (d) { if (audio && d && isFinite(d.seekTime)) audio.currentTime = d.seekTime; });
  set("seekbackward", function (d) { if (audio) audio.currentTime = Math.max(0, audio.currentTime - ((d && d.seekOffset) || 10)); });
  set("seekforward", function (d) { if (audio) audio.currentTime = Math.min(audio.duration || 1e9, audio.currentTime + ((d && d.seekOffset) || 10)); });
  if (audio) {
    audio.addEventListener("play", function () { ms.playbackState = "playing"; meta(); });
    audio.addEventListener("pause", function () { ms.playbackState = "paused"; });
    var lastPos = 0;
    audio.addEventListener("timeupdate", function () {
      var now = Date.now();
      if (now - lastPos < 4000 || !isFinite(audio.duration) || !audio.duration) return;
      lastPos = now;
      try { ms.setPositionState({ duration: audio.duration, position: Math.min(audio.currentTime, audio.duration), playbackRate: audio.playbackRate || 1 }); } catch (_) {}
    });
  }
  meta();
})();
