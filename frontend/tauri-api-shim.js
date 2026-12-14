// Shim de compatibilidad: reimplementa window.api (el IPC de Electron) sobre Tauri.
// CÓMO USARLO: en src/renderer/index.html, añade ESTA línea ANTES de <script src="app.js">:
//   <script src="tauri-api-shim.js"></script>
// (cópialo junto al frontend al compilar, o ajústalo con el bundler de Tauri).
(function () {
  const invoke = (cmd, args) => window.__TAURI__.core.invoke(cmd, args);
  const listen = (ev, cb) => window.__TAURI__.event.listen(ev, (e) => cb(e.payload));

  let cachedAudioPort = null;
  const getAudioPort = async () => {
    if (cachedAudioPort) return cachedAudioPort;
    try {
      const p = await invoke("get_audio_port");
      if (p && p > 0) {
        cachedAudioPort = p;
        return p;
      }
    } catch {}
    return 48920;
  };

  listen("audio-server-ready", (port) => {
    if (port && port > 0) cachedAudioPort = port;
  });

  const resolveStreamUrl = async (videoId, meta) => {
    const port = await getAudioPort();
    const forceOnline = meta && meta.forceOnline;
    if (!forceOnline) {
      try {
        const isDl = await invoke("dl_is_downloaded", { id: videoId });
        if (isDl) {
          return `http://127.0.0.1:${port}/audio/local/${encodeURIComponent(videoId)}`;
        }
      } catch {}
    }
    // Servir por el loopback server HTTP local (127.0.0.1):
    // Soporta Range (206), streaming asíncrono sin bloqueo de RAM y cabeceras CORS
    // para que el AnalyserNode (visualizador) funcione con sonido completo.
    return `http://127.0.0.1:${port}/audio/stream/${encodeURIComponent(videoId)}`;
  };

  window.api = {
    // --- ajustes (equiv. electron-store) ---
    cfg: {
      getAll: () => invoke("cfg_get_all"),
      // app.js llama cfg.get() SIN clave esperando todo el objeto de config
      // (con .settings dentro). Sin clave -> devolvemos el store completo.
      get: (key) =>
        key === undefined || key === null
          ? invoke("cfg_get_all")
          : invoke("cfg_get", { key }),
      set: (key, value) => invoke("cfg_set", { key, value }),
    },

    // --- audio / yt-dlp (expuesto en ytdlp y con alias en yt para 100% de paridad con app.js) ---
    ytdlp: {
      ready: () => invoke("ytdlp_ready"),
      streamUrl: resolveStreamUrl,
      search: (query, limit) => invoke("ytdlp_search", { query, limit: limit || 20 }),
      resolve: (videoId) => invoke("ytdlp_stream_url", { videoId }),
      clearCache: async () => {},
    },
    yt: {
      ready: () => invoke("ytdlp_ready"),
      streamUrl: resolveStreamUrl,
      search: (query, limit) => invoke("ytdlp_search", { query, limit: limit || 20 }),
      resolve: (videoId) => invoke("ytdlp_stream_url", { videoId }),
      clearCache: async () => {},
    },

    // --- descargas y modo sin conexión (0ms) ---
    dl: {
      download: (videoId) => invoke("dl_download", { videoId }),
      downloadTrack: (track) => invoke("dl_download_track", { track }),
      downloadPlaylist: async (playlistId, tracks) => {
        if (!Array.isArray(tracks) || !tracks.length) {
          return { total: 0, succeeded: 0, failed: 0 };
        }
        let succeeded = 0;
        let failed = 0;
        const total = tracks.length;
        for (let i = 0; i < tracks.length; i++) {
          const t = tracks[i];
          if (!t || !t.id) continue;
          try {
            const isDl = await invoke("dl_is_downloaded", { id: t.id });
            if (isDl) {
              succeeded++;
              continue;
            }
            await invoke("dl_download_track", { track: t });
            succeeded++;
          } catch {
            failed++;
          }
        }
        return { total, succeeded, failed };
      },
      list: () => invoke("dl_list"),
      listIds: () => invoke("dl_list_ids"),
      isDownloaded: (id) => invoke("dl_is_downloaded", { id }),
      getFilePath: (id) => invoke("dl_get_file_path", { id }),
      deleteTrack: (id) => invoke("dl_delete_track", { id }),
      clearAll: () => invoke("dl_clear_all"),
      stats: () => invoke("dl_stats"),
      openFolder: () => invoke("dl_open_folder"),
      cancel: async () => {},
      onTrackProgress: (cb) => listen("dl:track-progress", cb),
      onPlaylistProgress: (cb) => listen("dl:playlist-progress", cb),
    },

    // --- letras sincronizadas (LRCLIB) ---
    lyrics: {
      get: (title, artist, duration, videoId, force) =>
        invoke("lyrics_get", {
          title,
          artist,
          duration: duration ? Math.round(duration) : 0,
          videoId,
          force: !!force,
        }),
    },

    // --- cuenta / OAuth / YouTube Music ---
    acc: {
      status: () => invoke("acc_status"),
      oauthStart: () => invoke("acc_oauth_start"),
      oauthPoll: (deviceCode) => invoke("acc_oauth_poll", { deviceCode }),
      oauthCancel: async () => {},
      login: async () => ({ success: false }),
      connectAccount: async () => ({ success: false }),
      listAllAccounts: async () => [],
      logout: () => invoke("acc_logout"),
      onOauthStatus: (cb) => listen("acc:oauthStatus", cb),
      playlists: () => invoke("acc_playlists"),
      playlist: (id, _opts) => invoke("acc_playlist", { id }),
      addToPlaylist: (playlistId, videoId) =>
        invoke("acc_add_to_playlist", { playlistId, videoId }),
      createPlaylist: (title, description) =>
        invoke("acc_create_playlist", { title, description: description || "" }),
    },

    // --- biblioteca local ---
    lib: {
      list: () => invoke("lib_list"),
      playlists: () => invoke("lib_list"),
      get: (id) => invoke("lib_get", { id }),
      create: (name) => invoke("lib_create", { name }),
      remove: (id) => invoke("lib_remove", { id }),
      addTrack: (playlistId, track) => invoke("lib_add_track", { playlistId, track }),
      removeTrack: (playlistId, index) => invoke("lib_remove_track", { playlistId, index }),
    },

    // --- cierre de ventana (equiv. app:request-close / confirm-close) ---
    app: {
      onCloseRequest: (cb) => listen("app:request-close", cb),
      confirmClose: () => invoke("app_confirm_close"),
    },

    // --- selector de imagen / GIF (equiv. util:pickImage / util:pickGif, usa el plugin dialog) ---
    util: {
      pickImage: () => invoke("util_pick_image"),
      pickGif: () => invoke("util_pick_gif"),
      openExternal: (url) => invoke("util_open_url", { url }).catch(() => window.open(url, "_blank")),
    },

    // --- Discord RPC (equiv. discord:set, discord:setActivity, connect, disconnect, status) ---
    discord: {
      connect: (clientId) => invoke("discord_connect", { clientId }),
      disconnect: () => invoke("discord_disconnect"),
      status: () => invoke("discord_status"),
      setActivity: (activity) => invoke("discord_set_activity", { activity }).catch(() => {}),
      set: (activity) => invoke("discord_set_activity", { activity }).catch(() => {}),
      clear: () => invoke("discord_clear").catch(() => {}),
    },
  };
})();
