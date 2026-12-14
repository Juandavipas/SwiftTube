// lrc.js - parser de letras sincronizadas (formato LRC).
// Se carga como <script> en el renderer (window.LRC) y también con require() en Node (tests).
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.LRC = factory();
})(typeof self !== "undefined" ? self : this, function () {
  // [mm:ss], [mm:ss.xx], [mm:ss.xxx], [mm:ss:xx]
  const TS = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  const LEADING_TS = /^(?:\s*\[\d{1,3}:\d{2}(?:[.:]\d{1,3})?\])+/;
  // Cabeceras de créditos que algunos proveedores (Netease/QQ) meten como si fueran letra
  const CREDIT = /^(?:作词|作曲|编曲|制作|词|曲|作詞|作曲|編曲)\s*[:：]|^(?:Written|Produced|Composer|Lyricist|Arranger|Lyrics|Music|Source)\s*(?:by)?\s*[:：]/i;
  const CREDIT_WINDOW_MS = 30000; // los créditos solo aparecen al principio

  function toMs(min, sec, frac) {
    const f = frac ? Math.round(parseFloat("0." + frac) * 1000) : 0; // "5"->500ms, "50"->500ms, "500"->500ms
    return (parseInt(min, 10) || 0) * 60000 + (parseInt(sec, 10) || 0) * 1000 + f;
  }

  // Devuelve { lines: [{ time, text, end? }], offset }
  //  - time/end en milisegundos
  //  - soporta varias marcas por línea ("[00:10.00][00:50.00]estribillo")
  //  - quita marcas de palabra estilo <00:12.30>
  //  - respeta [offset:+/-ms]
  //  - una línea vacía con marca indica FIN de la frase anterior (se guarda como `end`)
  function parse(text) {
    const entries = [];
    let offset = 0;
    const rows = String(text || "").split(/\r?\n/);

    for (const row of rows) {
      const off = row.match(/^\s*\[offset:\s*([+-]?\d+)\s*\]/i);
      if (off) { offset = parseInt(off[1], 10) || 0; continue; }

      const lead = row.match(LEADING_TS);
      if (!lead) continue;
      const body = row
        .slice(lead[0].length)
        .replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, "") // marcas por palabra
        .replace(/\s+/g, " ")
        .trim();

      TS.lastIndex = 0;
      let m;
      while ((m = TS.exec(lead[0])) !== null) {
        entries.push({ time: toMs(m[1], m[2], m[3]) - offset, text: body, seq: entries.length });
      }
    }

    entries.sort((a, b) => a.time - b.time || a.seq - b.seq);

    const lines = [];
    for (const e of entries) {
      const t = Math.max(0, e.time);
      if (!e.text) {
        // marca vacía = la frase anterior termina aquí
        const prev = lines[lines.length - 1];
        if (prev && prev.end == null && t > prev.time) prev.end = t;
        continue;
      }
      if (t <= CREDIT_WINDOW_MS && CREDIT.test(e.text)) continue;
      lines.push({ time: t, text: e.text });
    }
    return { lines, offset };
  }

  // Última marca de tiempo (ms) de un LRC en bruto. 0 si no hay.
  function lastTimestamp(text) {
    let max = 0, m;
    const re = new RegExp(TS.source, "g");
    const s = String(text || "");
    while ((m = re.exec(s)) !== null) max = Math.max(max, toMs(m[1], m[2], m[3]));
    return max;
  }

  function hasSync(text) {
    return new RegExp(TS.source).test(String(text || ""));
  }

  // Quita las marcas y devuelve texto plano
  function toPlain(text) {
    return parse(text).lines.map((l) => l.text).join("\n");
  }

  return { parse, lastTimestamp, hasSync, toPlain };
});
