/* ============================================================================
   SwiftTube · lógica del "Modo Mochy"
   ----------------------------------------------------------------------------
   Se carga como <script> después de app.js. NO llama a funciones internas de
   app.js: observa el DOM y reacciona. Por eso sirve igual en la build Tauri
   que en preview.html.

   Lo que hace:
   1. Botón ✦ Mochy (clic = activar/desactivar, caret = ajustes rápidos).
   2. Indicador deslizante de la barra lateral.
   3. "Vuelo" de la carátula al abrir el reproductor.
   4. Relleno palabra por palabra del karaoke usando el --lp que ya calcula
      app.js, sin duplicar su lógica ni tocar el audio.
   5. Velocidad de animación persistida (tipo "animation modifier" de Mochy).
   ========================================================================== */
(function () {
  "use strict";

  var KEY_MODE = "swifttube.mochy.mode";
  var KEY_SPEED = "swifttube.mochy.speed";
  /* Mismo control que Mochy 8.5.2 ("animationSpeed"): 7 topes fijos. */
  var SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
  var root = document.documentElement;
  var body = document.body;
  if (!body) return;

  function read(key, fallback) {
    try { return localStorage.getItem(key) ?? fallback; } catch (_) { return fallback; }
  }
  function save(key, value) {
    try { localStorage.setItem(key, value); } catch (_) {}
  }

  var speed = parseFloat(read(KEY_SPEED, "1"));
  if (SPEEDS.indexOf(speed) === -1) speed = 1;

  function applySpeed() {
    root.style.setProperty("--mochy-dur", (0.42 / speed).toFixed(3) + "s");
    root.style.setProperty("--mochy-dur-2", (0.65 / speed).toFixed(3) + "s");
    root.style.setProperty("--mochy-dur-3", (1.05 / speed).toFixed(3) + "s");
    root.style.setProperty("--mochy-recenter", (0.95 / speed).toFixed(3) + "s");
    root.style.setProperty("--mochy-page", (0.42 / speed).toFixed(3) + "s");
    document.querySelectorAll(".mochy-speed-row button").forEach(function (b) {
      b.classList.toggle("active", parseFloat(b.dataset.speed) === speed);
    });
  }

  /* ---------------- 1. Botón + panel ---------------- */
  var btn = document.getElementById("btn-mochy-mode");
  if (!btn) {
    btn = document.createElement("button");
    btn.id = "btn-mochy-mode";
    btn.type = "button";
    btn.title = "Activar/desactivar estilo Mochy";
    btn.innerHTML = '<span>✦ Mochy</span><span class="mochy-caret" title="Ajustes">⌄</span>';
    var actions = document.querySelector(".top-actions");
    if (actions) actions.appendChild(btn);
    else {
      btn.style.position = "fixed";
      btn.style.top = "10px";
      btn.style.right = "16px";
      btn.style.zIndex = "3000";
      body.appendChild(btn);
    }
  }
  var caret = btn.querySelector(".mochy-caret");
  var panel = document.getElementById("mochy-panel");
  if (!panel) {
    panel = document.createElement("div");
    panel.id = "mochy-panel";
    panel.innerHTML =
      '<h4>Animación Mochy</h4>' +
      '<div class="mochy-speed-row">' +
        SPEEDS.map(function (s) {
          return '<button type="button" data-speed="' + s + '">' + s + '×</button>';
        }).join("") +
      '</div>' +
      '<p>El botón ✦ alterna el estilo. Tu música, letras, visualizadores, Miku y Discord siguen igual: esto sólo cambia la piel y el movimiento.</p>';
    body.appendChild(panel);
  }
  panel.querySelectorAll(".mochy-speed-row button").forEach(function (b) {
    b.addEventListener("click", function (e) {
      e.stopPropagation();
      speed = parseFloat(b.dataset.speed);
      save(KEY_SPEED, String(speed));
      applySpeed();
    });
  });
  if (caret) {
    caret.addEventListener("click", function (e) {
      e.stopPropagation();
      panel.classList.toggle("open");
    });
  }

  /* ---------------- 1b. Menú inferior estilo Mochy ----------------
     Botones nuevos, pero TODOS delegan en los controles originales:
     no se duplica lógica ni se pierde ninguna opción de tu app. */
  var NAV_ITEMS = [
    { action: "library", label: "Mi música", icon: "music", glyph: "♫" },
    { action: "home", label: "Top música", icon: "compass", glyph: "✦" },
    { action: "downloads", label: "Descargas", icon: "download", glyph: "↓" },
    { action: "playlists", label: "Playlists", icon: "sparkle", glyph: "✧" },
    { action: "account", label: "Cuenta", icon: "user", glyph: "◎" },
    { action: "settings", label: "Ajustes", icon: "settings", glyph: "⚙" }
  ];
  var mochyNav = document.getElementById("mochy-nav");
  if (!mochyNav) {
    mochyNav = document.createElement("nav");
    mochyNav.id = "mochy-nav";
    mochyNav.className = "mochy-nav";
    mochyNav.innerHTML = '<span class="mochy-nav-pill" aria-hidden="true"></span>' +
      NAV_ITEMS.map(function (it) {
        var ico = window.ICONS && window.ICONS[it.icon] ? window.ICONS[it.icon] : it.glyph;
        return '<button type="button" data-action="' + it.action + '" title="' + it.label + '">' +
          '<span class="mn-ico">' + ico + '</span>' +
          '<span class="mn-label">' + it.label + '</span></button>';
      }).join("");
    body.appendChild(mochyNav);
  }

  /* Las opciones sin vista propia (Playlists/Cuenta/Ajustes) mantienen la
     píldora puesta hasta que el usuario elige otra vista de la app. */
  var manualNav = null;
  function syncMochyNav() {
    if (!mochyNav) return;
    var activeView = manualNav || "library";
    if (!manualNav) {
      var a = document.querySelector(".sidebar .nav .nav-item.active");
      if (a && a.dataset && a.dataset.view) activeView = a.dataset.view;
    }
    mochyNav.querySelectorAll("button").forEach(function (b) {
      b.classList.toggle("active", b.dataset.action === activeView);
    });
    var activeBtn = mochyNav.querySelector("button.active") || mochyNav.querySelector("button");
    var pill = mochyNav.querySelector(".mochy-nav-pill");
    if (activeBtn && pill) {
      pill.style.setProperty("--mochy-nav-x", activeBtn.offsetLeft + "px");
      pill.style.setProperty("--mochy-nav-w", activeBtn.offsetWidth + "px");
    }
  }
  mochyNav.querySelectorAll("button").forEach(function (b) {
    b.addEventListener("click", function () {
      var action = b.dataset.action;
      manualNav = (action === "account" || action === "settings" || action === "playlists") ? action : null;
      if (action === "account" || action === "settings") {
        var real = document.getElementById("btn-" + action);
        if (real) real.click();
      } else if (action === "playlists") {
        var lib = document.querySelector('.nav-item[data-view="library"]');
        if (lib) lib.click();
        // lib.click() dispara el listener del nav original: volvemos a fijar
        // la píldora en Playlists después de ese clic sintético.
        manualNav = "playlists";
        var list = document.getElementById("playlists");
        if (list && list.scrollIntoView) list.scrollIntoView({ behavior: "smooth", block: "nearest" });
      } else {
        var target = document.querySelector('.nav-item[data-view="' + action + '"]');
        if (target) target.click();
      }
      syncMochyNav();
    });
  });
  window.addEventListener("resize", syncMochyNav);

  var karaokeRaf = null;

  function setMode(on) {
    body.classList.toggle("mochy-mode", on);
    save(KEY_MODE, on ? "1" : "0");
    if (on) {
      body.classList.add("mochy-mode");
      applySpeed();
      moveNavIndicator();
      syncMochyNav();
      startKaraoke();
    } else {
      stopKaraoke();
      panel.classList.remove("open");
      document.querySelectorAll(".mochy-cover-flight").forEach(function (el) { el.remove(); });
    }
  }

  btn.addEventListener("click", function () { setMode(!body.classList.contains("mochy-mode")); });
  document.addEventListener("click", function (e) {
    if (panel.classList.contains("open") && !panel.contains(e.target) && e.target !== btn && !btn.contains(e.target)) {
      panel.classList.remove("open");
    }
  });
  document.addEventListener("keydown", function (e) {
    if (e.ctrlKey && e.shiftKey && (e.key === "m" || e.key === "M")) {
      e.preventDefault();
      setMode(!body.classList.contains("mochy-mode"));
    }
  });

  /* ---------------- 2. Indicador deslizante del nav ---------------- */
  function moveNavIndicator() {
    var nav = document.querySelector(".sidebar .nav");
    if (!nav) return;
    var ind = nav.querySelector(".mochy-nav-indicator");
    if (!ind) {
      ind = document.createElement("span");
      ind.className = "mochy-nav-indicator";
      nav.appendChild(ind);
    }
    var active = nav.querySelector(".nav-item.active") || nav.querySelector(".nav-item");
    if (!active) return;
    ind.style.setProperty("--mochy-nav-y", active.offsetTop + "px");
    ind.style.height = active.offsetHeight + "px";
  }
  var navRoot = document.querySelector(".sidebar .nav");
  if (navRoot) {
    var navObserver = new MutationObserver(function () {
      requestAnimationFrame(function () {
        moveNavIndicator();
        syncMochyNav();
      });
    });
    navObserver.observe(navRoot, { attributes: true, childList: true, subtree: true, attributeFilter: ["class"] });
    navRoot.addEventListener("click", function () {
      manualNav = null;
      requestAnimationFrame(function () {
        moveNavIndicator();
        syncMochyNav();
      });
    });
  }
  window.addEventListener("resize", function () { requestAnimationFrame(moveNavIndicator); });

  /* ---------------- 3. Vuelo de carátula al abrir ---------------- */
  function flyCover() {
    if (!body.classList.contains("mochy-mode")) return;
    var mini = document.getElementById("np-art");
    var big = document.getElementById("np-overlay-art");
    if (!mini || !big || !mini.src) return;
    var a = mini.getBoundingClientRect();
    var b = big.getBoundingClientRect();
    if (!a.width || !b.width) return;

    var ghost = document.createElement("div");
    ghost.className = "mochy-cover-flight";
    ghost.style.backgroundImage = 'url("' + mini.src.replace(/"/g, "%22") + '")';
    ghost.style.left = a.left + "px";
    ghost.style.top = a.top + "px";
    ghost.style.width = a.width + "px";
    ghost.style.height = a.height + "px";
    ghost.style.borderRadius = "15px";
    body.appendChild(ghost);

    var anim = ghost.animate([
      { left: a.left + "px", top: a.top + "px", width: a.width + "px", height: a.height + "px", borderRadius: "15px", opacity: 1, offset: 0 },
      { left: (a.left + (b.left - a.left) * 0.55) + "px", top: (a.top + (b.top - a.top) * 0.55) + "px",
        width: a.width + (b.width - a.width) * 0.55 + "px", height: a.height + (b.height - a.height) * 0.55 + "px",
        borderRadius: "22px", opacity: 0.95, offset: 0.55 },
      { left: b.left + "px", top: b.top + "px", width: b.width + "px", height: b.height + "px",
        borderRadius: "26px", opacity: 0, offset: 1 }
    ], { duration: 520 / speed, easing: "cubic-bezier(0.22, 1, 0.36, 1)", fill: "forwards" });
    anim.onfinish = function () { ghost.remove(); };
    anim.oncancel = function () { ghost.remove(); };
  }

  var npRoot = document.getElementById("np-root");
  if (npRoot) {
    var wasOpen = false;
    var openingTimer = null;
    new MutationObserver(function () {
      var open = npRoot.classList.contains("open");
      if (open && !wasOpen) {
        if (!npRoot.classList.contains("mochy-opening")) {
          npRoot.classList.add("mochy-opening");
        }
        flyCover();
        if (openingTimer) clearTimeout(openingTimer);
        /* El escalonado termina a 0.5*--mochy-dur + --mochy-dur-2
           (0.86 s a 1×). Quitar la clase antes recorta la animación. */
        openingTimer = setTimeout(function () {
          if (npRoot.classList.contains("mochy-opening")) {
            npRoot.classList.remove("mochy-opening");
          }
          openingTimer = null;
        }, 900 / speed);
      } else if (!open) {
        // OJO: classList.remove() de una clase ausente puede generar igualmente
        // un MutationRecord en WebView2 -> bucle infinito. Solo tocamos si está.
        if (npRoot.classList.contains("mochy-opening")) {
          npRoot.classList.remove("mochy-opening");
        }
      }
      wasOpen = open;
    }).observe(npRoot, { attributes: true, attributeFilter: ["class"] });
  }

  /* ---------------- 4. Karaoke palabra por palabra ---------------- */
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

  function tickKaraoke() {
    if (!body.classList.contains("mochy-mode")) { karaokeRaf = null; return; }
    var open = npRoot && npRoot.classList.contains("open");
    if (open) {
      var active = document.querySelector("#np-lyrics .np-line.active");
      if (active) {
        var raw = active.style.getPropertyValue("--lp"); // lo escribe app.js: "42.0%"
        var p = clamp01((parseFloat(raw) || 0) / 100);
        var words = active.querySelectorAll(".w");
        if (words.length) {
          var n = words.length;
          for (var i = 0; i < n; i++) {
            var fill = clamp01(p * n - i);
            words[i].style.setProperty("--mp", (fill * 100).toFixed(1) + "%");
            words[i].style.setProperty("--mpn", fill.toFixed(3));
          }
        }
      }
    }
    karaokeRaf = requestAnimationFrame(tickKaraoke);
  }
  function startKaraoke() {
    if (karaokeRaf == null) karaokeRaf = requestAnimationFrame(tickKaraoke);
  }
  function stopKaraoke() {
    if (karaokeRaf != null) cancelAnimationFrame(karaokeRaf);
    karaokeRaf = null;
    document.querySelectorAll("#np-lyrics .w").forEach(function (w) {
      w.style.removeProperty("--mp");
      w.style.removeProperty("--mpn");
    });
  }

  /* ---------------- arranque ---------------- */
  applySpeed();
  if (read(KEY_MODE, "0") === "1") setMode(true);
  else applySpeed();
  requestAnimationFrame(function () {
    moveNavIndicator();
    syncMochyNav();
  });

  // API mínima para la maqueta / pruebas desde consola.
  window.MochyMode = {
    set: setMode,
    speed: function (s) { speed = s; save(KEY_SPEED, String(s)); applySpeed(); }
  };
})();
