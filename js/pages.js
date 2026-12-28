/* Task pages: related settings gathered on one page, wherever they sit in
 * RetroArch's menu and whichever file they live in. Some pages are built in;
 * the rest are made by the user and kept in the browser's local storage.
 *
 * A page is plain JSON:
 *   { id, title, desc, sections: [{ title, note, collapsed, items: [item] }] }
 * and an item is one of
 *   { key }                    a setting in whichever file the page is editing
 *   { key, file }              a setting pinned to one file (path in the folder)
 *   { match }                  every setting in the page's file whose key fits a pattern
 *   { match, across: [kinds] } the same, in every loaded file of those kinds
 */
(function () {
  'use strict';
  const RA = (globalThis.RA = globalThis.RA || {});
  const { cfg, store } = RA;

  const STORE_KEY = 'ra-config-editor-pages';
  const CONFIG_KINDS = ['main', 'core-override', 'content-override'];
  const OPTION_KINDS = ['core-options', 'game-options'];

  /* ---------------------------------------------------------------- patterns */

  /* A pattern is a list of terms separated by spaces. A key fits when it fits
   * at least one plain term (or there are none) and no term that starts with "!".
   * A term containing * must fit the whole key; any other term may sit anywhere
   * in it. Case is ignored. */
  function compilePattern(pattern) {
    const yes = [], no = [];
    for (let term of String(pattern || '').toLowerCase().split(/\s+/)) {
      const negate = term[0] === '!';
      if (negate) term = term.slice(1);
      if (!term) continue;
      const parts = term.split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&'));
      (negate ? no : yes).push(new RegExp(parts.length > 1 ? '^' + parts.join('.*') + '$' : parts[0]));
    }
    if (!yes.length && !no.length) return () => false;
    return (key) => {
      const k = String(key).toLowerCase();
      return (!yes.length || yes.some((r) => r.test(k))) && !no.some((r) => r.test(k));
    };
  }

  /* ---------------------------------------------------------------- built-in pages */

  // Each hotkey can be bound to a keyboard key, a controller button and a controller axis.
  const hk = (...names) => names.flatMap((n) => ['input_' + n, 'input_' + n + '_btn', 'input_' + n + '_axis']);
  const PORT_KEYS = (n) => 'input_player' + n + '_* !*_btn !*_axis !*_mbtn !*_index !*_mode !*_type !*reserved*';
  const PORT_PAD = (n) => 'input_player' + n + '_*_btn input_player' + n + '_*_axis';

  const BUILTIN = [
    {
      id: 'b:latency', title: 'Input lag',
      desc: 'Everything that decides how quickly a button press reaches the screen.',
      sections: [
        { title: 'Run-ahead and preemptive frames', items: ['run_ahead_enabled', 'run_ahead_frames', 'run_ahead_secondary_instance',
          'run_ahead_hide_warnings', 'preemptive_frames_enable', 'preemptive_frames_hide_warnings'] },
        { title: 'Sync and frame timing', items: ['video_vsync', 'video_swap_interval', 'video_adaptive_vsync', 'video_frame_delay',
          'video_frame_delay_auto', 'video_max_swapchain_images', 'video_hard_sync', 'video_hard_sync_frames',
          'video_waitable_swapchains', 'video_max_frame_latency', 'vrr_runloop_enable', 'video_threaded'] },
        { title: 'Display mode', items: ['video_driver', 'video_fullscreen', 'video_windowed_fullscreen', 'video_refresh_rate'] },
        { title: 'Input and audio', items: ['input_poll_type_behavior', 'input_block_timeout', 'input_driver', 'input_joypad_driver',
          'audio_latency', 'audio_driver', 'audio_sync'] },
      ],
    },
    {
      id: 'b:picture', title: 'Picture and scaling',
      desc: 'Shape, sharpness and size of the image, plus shaders and the screen it is shown on.',
      sections: [
        { title: 'Aspect and scaling', items: ['aspect_ratio_index', 'video_aspect_ratio', 'video_aspect_ratio_auto', 'video_scale_integer',
          'video_scale_integer_axis', 'video_scale_integer_scaling', 'video_scale_integer_overscale', 'video_smooth',
          'video_crop_overscan', 'video_rotation', { match: 'custom_viewport_*' }] },
        { title: 'Shaders and filters', items: ['video_shader_enable', 'auto_shaders_enable', 'video_shader_preset_save_reference_enable',
          'video_filter', 'video_black_frame_insertion', 'video_shader_subframes'] },
        { title: 'Screen', items: ['video_fullscreen', 'video_windowed_fullscreen', 'video_fullscreen_x', 'video_fullscreen_y',
          'video_monitor_index', 'video_refresh_rate', 'video_autoswitch_refresh_rate', 'video_hdr_enable', 'video_scale'] },
      ],
    },
    {
      id: 'b:controllers', title: 'Controllers',
      desc: 'Controller detection, stick tuning and the bindings for the first two players. The Editor has the remaining ports.',
      sections: [
        { title: 'All controllers', items: ['input_autodetect_enable', 'input_joypad_driver', 'input_max_users', 'input_axis_threshold',
          'input_analog_deadzone', 'input_analog_sensitivity', 'menu_swap_ok_cancel_buttons', 'input_remap_binds_enable',
          'auto_remaps_enable', 'notification_show_autoconfig', 'joypad_autoconfig_dir'] },
        { title: 'Player 1', items: ['input_player1_joypad_index', 'input_libretro_device_p1', 'input_player1_analog_dpad_mode',
          'input_remap_port_p1', 'input_player1_mouse_index'] },
        { title: 'Player 1 controller buttons', collapsed: true, items: [{ match: PORT_PAD(1) }] },
        { title: 'Player 1 keyboard keys', collapsed: true, items: [{ match: PORT_KEYS(1) }] },
        { title: 'Player 2', collapsed: true, items: ['input_player2_joypad_index', 'input_libretro_device_p2',
          'input_player2_analog_dpad_mode', 'input_remap_port_p2', 'input_player2_mouse_index'] },
        { title: 'Player 2 controller buttons', collapsed: true, items: [{ match: PORT_PAD(2) }] },
        { title: 'Player 2 keyboard keys', collapsed: true, items: [{ match: PORT_KEYS(2) }] },
      ],
    },
    {
      id: 'b:hotkeys', title: 'Hotkeys',
      desc: 'Shortcuts for the menu, save states, speed and sound. Each has a keyboard key, a controller button and a controller axis; "nul" means unbound.',
      sections: [
        { title: 'Controller combos', items: ['input_menu_toggle_gamepad_combo', 'input_quit_gamepad_combo', 'input_hotkey_block_delay'] },
        { title: 'Essentials', items: hk('enable_hotkey', 'menu_toggle', 'exit_emulator', 'close_content', 'pause_toggle', 'reset',
          'toggle_fullscreen', 'screenshot') },
        { title: 'Save states', items: hk('save_state', 'load_state', 'state_slot_increase', 'state_slot_decrease') },
        { title: 'Speed', items: hk('hold_fast_forward', 'toggle_fast_forward', 'rewind', 'hold_slowmotion', 'toggle_slowmotion',
          'frame_advance') },
        { title: 'Sound and picture', collapsed: true, items: hk('audio_mute', 'volume_up', 'volume_down', 'shader_toggle',
          'shader_next', 'shader_prev', 'fps_toggle') },
      ],
    },
    {
      id: 'b:saves', title: 'Saves and save states',
      desc: 'Where saves go, when they are written, and the shortcuts that use them.',
      sections: [
        { title: 'Where they go', items: ['savefile_directory', 'savestate_directory', 'sort_savefiles_enable', 'sort_savestates_enable',
          'sort_savefiles_by_content_enable', 'sort_savestates_by_content_enable', 'savefiles_in_content_dir', 'savestates_in_content_dir'] },
        { title: 'In-game saves', items: ['autosave_interval', 'block_sram_overwrite', 'save_file_compression'] },
        { title: 'Save states', items: ['savestate_auto_save', 'savestate_auto_load', 'savestate_auto_index', 'savestate_max_keep',
          'savestate_thumbnail_enable', 'savestate_file_compression', 'state_slot', 'menu_savestate_resume',
          'cheevos_hardcore_mode_enable'] },
        { title: 'Shortcuts', items: hk('save_state', 'load_state', 'state_slot_increase', 'state_slot_decrease') },
      ],
    },
    {
      id: 'b:speed', title: 'Rewind and speed',
      desc: 'Rewind, fast-forward and slow motion, with their shortcuts.',
      sections: [
        { title: 'Rewind', items: ['rewind_enable', 'rewind_granularity', 'rewind_buffer_size', 'rewind_buffer_size_step'] },
        { title: 'Fast-forward and slow motion', items: ['fastforward_ratio', 'fastforward_frameskip', 'slowmotion_ratio',
          'audio_fastforward_mute', 'audio_fastforward_speedup', 'notification_show_fast_forward'] },
        { title: 'Shortcuts', items: hk('rewind', 'hold_fast_forward', 'toggle_fast_forward', 'hold_slowmotion', 'toggle_slowmotion',
          'frame_advance', 'pause_toggle') },
        { title: 'Also involved', note: 'Hardcore achievements switch rewind and slow motion off.', items: ['cheevos_hardcore_mode_enable'] },
      ],
    },
    {
      id: 'b:sound', title: 'Sound',
      desc: 'Output device, volume, quality and the volume shortcuts.',
      sections: [
        { title: 'Output', items: ['audio_enable', 'audio_driver', 'audio_device', 'audio_out_rate', 'audio_latency', 'audio_sync'] },
        { title: 'Volume', items: ['audio_volume', 'audio_mute_enable', 'audio_mixer_volume', 'audio_mixer_mute_enable',
          'audio_enable_menu', 'audio_fastforward_mute'] },
        { title: 'Quality and timing', items: ['audio_resampler', 'audio_resampler_quality', 'audio_rate_control',
          'audio_rate_control_delta', 'audio_max_timing_skew', 'audio_dsp_plugin', { match: 'audio_wasapi_*' }] },
        { title: 'Shortcuts', items: hk('audio_mute', 'volume_up', 'volume_down') },
      ],
    },
    {
      id: 'b:osd', title: 'On-screen messages',
      desc: 'Notifications, the frame rate counter and how they look.',
      sections: [
        { title: 'Notifications', items: ['video_font_enable', 'menu_enable_widgets', { match: 'notification_show_*' }] },
        { title: 'Counters', items: ['fps_show', 'fps_update_interval', 'framecount_show', 'memory_show', 'statistics_show'] },
        { title: 'Look', items: ['video_font_size', 'video_font_path', 'video_message_pos_x', 'video_message_pos_y',
          'video_message_color', 'video_msg_bgcolor_enable', { match: 'video_msg_bgcolor_*' }] },
        { title: 'Shortcuts', items: hk('fps_toggle', 'toggle_statistics') },
      ],
    },
    {
      id: 'b:folders', title: 'Folders',
      desc: 'Where RetroArch looks for games, saves, system files and everything else.',
      sections: [
        { title: 'Games and saves', items: ['rgui_browser_directory', 'savefile_directory', 'savestate_directory', 'screenshot_directory',
          'system_directory', 'savefiles_in_content_dir', 'savestates_in_content_dir', 'screenshots_in_content_dir',
          'systemfiles_in_content_dir'] },
        { title: 'Per-game and per-core files', items: ['rgui_config_directory', 'input_remapping_directory', 'video_shader_dir',
          'core_options_path', 'cheat_database_path'] },
        { title: 'Cores and data', items: ['libretro_directory', 'libretro_info_path', 'content_database_path', 'playlist_directory',
          'thumbnails_directory', 'joypad_autoconfig_dir', 'overlay_directory', 'assets_directory', 'core_assets_directory',
          'cache_directory', 'log_dir', 'recording_output_directory'] },
        { title: 'Every other folder and file setting', collapsed: true, items: [{ match: '*_directory *_dir *_path' }] },
      ],
    },
    {
      id: 'b:overrides', title: 'Per-game and per-core setup',
      desc: 'The switches that decide whether RetroArch loads and saves overrides, remaps, core options and shader presets.',
      sections: [
        { title: 'Loading', items: ['auto_overrides_enable', 'auto_remaps_enable', 'auto_shaders_enable', 'game_specific_options',
          'global_core_options', 'input_remap_binds_enable'] },
        { title: 'Saving', items: ['config_save_on_exit', 'remap_save_on_exit', 'video_shader_preset_save_reference_enable'] },
        { title: 'Where they live', items: ['rgui_config_directory', 'input_remapping_directory', 'video_shader_dir', 'core_options_path'] },
        { title: 'Tell me when they load', items: ['notification_show_config_override_load', 'notification_show_remap_load'] },
      ],
    },
    {
      id: 'b:menu', title: 'Menu',
      desc: 'How the menu looks and behaves, and which entries it shows.',
      sections: [
        { title: 'Look', items: ['menu_driver', 'menu_scale_factor', { match: '*_menu_color_theme xmb_theme' }, 'menu_wallpaper',
          'menu_thumbnails', 'menu_left_thumbnails', 'menu_timedate_enable', 'menu_battery_level_enable', 'menu_core_enable'] },
        { title: 'Behaviour', items: ['menu_pause_libretro', 'pause_nonactive', 'menu_navigation_wraparound_enable',
          'menu_swap_ok_cancel_buttons', 'menu_show_advanced_settings', 'quit_on_close_content', 'kiosk_mode_enable'] },
        { title: 'What the main menu shows', collapsed: true, items: [{ match: 'content_show_* menu_show_*' }] },
        { title: 'What the quick menu shows', collapsed: true, items: [{ match: 'quick_menu_show_*' }] },
        { title: 'What Settings shows', collapsed: true, items: [{ match: 'settings_show_*' }] },
      ],
    },
    {
      id: 'b:cheevos', title: 'Achievements',
      desc: 'RetroAchievements, and the features hardcore mode turns off.',
      sections: [
        { title: 'RetroAchievements', items: ['cheevos_enable', 'cheevos_hardcore_mode_enable', { match: 'cheevos_*' }] },
        { title: 'Switched off by hardcore mode', items: ['rewind_enable', 'savestate_auto_load', 'apply_cheats_after_load'] },
      ],
    },
    {
      id: 'b:cores', title: 'Across all cores',
      desc: 'Core options that do the same job, gathered from every core options file. They are found by name, so expect the odd stray.',
      sections: [
        { title: 'Internal resolution', items: [{ match: 'resolution screensize efb_scale upscal res_scale', across: OPTION_KINDS }] },
        { title: 'Filtering and smoothing', items: [{ match: 'filter antialias msaa anisotrop smooth blend !audio', across: OPTION_KINDS }] },
        { title: 'Aspect, overscan and widescreen', items: [{ match: 'aspect overscan widescreen crop', across: OPTION_KINDS }] },
        { title: 'Frameskip and speed', items: [{ match: 'frameskip overclock cpu_freq speedhack idle fastload', across: OPTION_KINDS }] },
        { title: 'Region, BIOS and system model', items: [{ match: 'region bios system_hw _model', across: OPTION_KINDS }] },
      ],
    },
  ];

  /* ---------------------------------------------------------------- cleaning up page data */

  const text = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
  const cleanPath = (p) => String(p).replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/{2,}/g, '/').trim().slice(0, 400);

  function normalizeItem(raw) {
    if (typeof raw === 'string') raw = { key: raw };
    if (!raw || typeof raw !== 'object') return null;
    if (typeof raw.match === 'string') {
      const match = text(raw.match, 300);
      if (!match) return null;
      if (raw.across === undefined) return { match };
      const across = Array.isArray(raw.across) ? [...new Set(raw.across.filter((k) => typeof k === 'string' && store.KINDS[k]))] : [];
      return across.length ? { match, across } : null;
    }
    const key = typeof raw.key === 'string' ? cfg.sanitizeKey(raw.key).slice(0, 200) : '';
    if (!key) return null;
    const file = typeof raw.file === 'string' ? cleanPath(raw.file) : '';
    return file ? { key, file } : { key };
  }

  // Returns a clean copy of a page, or null when it is not usable. Used for built-ins, storage and imports.
  function normalizePage(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const title = text(raw.title, 80);
    if (!title) return null;
    const page = { id: typeof raw.id === 'string' ? raw.id : '', title, desc: text(raw.desc, 300), sections: [] };
    for (const s of Array.isArray(raw.sections) ? raw.sections.slice(0, 60) : []) {
      if (!s || typeof s !== 'object') continue;
      const sec = { title: text(s.title, 80) || 'Settings', items: [] };
      if (text(s.note, 300)) sec.note = text(s.note, 300);
      if (s.collapsed === true) sec.collapsed = true;
      for (const it of Array.isArray(s.items) ? s.items.slice(0, 500) : []) {
        const item = normalizeItem(it);
        if (item) sec.items.push(item);
      }
      page.sections.push(sec);
    }
    return page;
  }

  const sameItem = (a, b) => a.key === b.key && (a.file || '').toLowerCase() === (b.file || '').toLowerCase()
    && a.match === b.match && String(a.across || '') === String(b.across || '');

  const builtin = BUILTIN.map((p) => Object.assign(normalizePage(p), { builtin: true }));

  /* ---------------------------------------------------------------- the user's pages */

  let custom = null;

  function newId() {
    let id;
    do { id = 'c:' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); } while (get(id));
    return id;
  }

  function load() {
    if (custom) return custom;
    custom = [];
    try {
      const saved = JSON.parse(globalThis.localStorage.getItem(STORE_KEY) || 'null');
      for (const raw of saved && Array.isArray(saved.pages) ? saved.pages : []) {
        const page = normalizePage(raw);
        if (!page) continue;
        if (!/^c:/.test(page.id) || custom.some((p) => p.id === page.id)) page.id = newId();
        custom.push(page);
      }
    } catch (e) { /* no storage, or nothing usable in it */ }
    return custom;
  }

  const strip = (p) => ({ id: p.id, title: p.title, desc: p.desc, sections: p.sections });

  // Writes the user's pages to local storage. False when the browser refuses (private mode, quota).
  function save() {
    try {
      globalThis.localStorage.setItem(STORE_KEY, JSON.stringify({ version: 1, pages: load().map(strip) }));
      return true;
    } catch (e) { return false; }
  }

  function get(id) {
    return builtin.find((p) => p.id === id) || load().find((p) => p.id === id) || null;
  }

  function uniqueTitle(title) {
    const taken = new Set(builtin.concat(load()).map((p) => p.title.toLowerCase()));
    if (!taken.has(title.toLowerCase())) return title;
    for (let n = 2; ; n++) if (!taken.has((title + ' ' + n).toLowerCase())) return title + ' ' + n;
  }

  function create(title, desc) {
    const page = normalizePage({ title: text(title, 80) || 'My page', desc: desc || '', sections: [] });
    page.title = uniqueTitle(page.title);
    page.id = newId();
    load().push(page);
    save();
    return page;
  }

  // A page of the user's own with the same contents as `source` (which may be built in).
  function copy(source) {
    const page = normalizePage(JSON.parse(JSON.stringify(strip(source))));
    page.title = uniqueTitle(source.builtin ? 'My ' + source.title.charAt(0).toLowerCase() + source.title.slice(1) : source.title + ' copy');
    page.id = newId();
    load().push(page);
    save();
    return page;
  }

  function remove(id) {
    const list = load();
    const i = list.findIndex((p) => p.id === id);
    if (i === -1) return false;
    list.splice(i, 1);
    save();
    return true;
  }

  // Finds the section called `title` (ignoring case) or adds it.
  function section(page, title) {
    title = text(title, 80) || 'Settings';
    let sec = page.sections.find((s) => s.title.toLowerCase() === title.toLowerCase());
    if (!sec) { sec = { title, items: [] }; page.sections.push(sec); }
    return sec;
  }

  // Adds items to a section, skipping any the page already has. Returns how many were added.
  function addItems(page, sectionTitle, items) {
    const sec = section(page, sectionTitle);
    let added = 0;
    for (const raw of items) {
      const item = normalizeItem(raw);
      if (!item || page.sections.some((s) => s.items.some((x) => sameItem(x, item)))) continue;
      sec.items.push(item);
      added++;
    }
    save();
    return added;
  }

  function exportJSON(pages) {
    return JSON.stringify({
      app: 'retroarch-config-editor', kind: 'task-pages', version: 1,
      pages: pages.map((p) => ({ title: p.title, desc: p.desc, sections: p.sections })),
    }, null, 2) + '\n';
  }

  // Adds the pages in an exported file to the user's pages and returns them. Throws when the text is not one.
  function importJSON(textIn) {
    let data;
    try { data = JSON.parse(textIn); } catch (e) { throw new Error('That file is not valid JSON.'); }
    const list = data && data.kind === 'task-pages' && Array.isArray(data.pages) ? data.pages : null;
    if (!list) throw new Error('That file does not contain task pages from this editor.');
    const added = [];
    for (const raw of list.slice(0, 200)) {
      const page = normalizePage(raw);
      if (!page) continue;
      page.title = uniqueTitle(page.title);
      page.id = newId();
      load().push(page);
      added.push(page);
    }
    if (!added.length) throw new Error('That file has no usable pages in it.');
    save();
    return added;
  }

  /* ---------------------------------------------------------------- resolving a page against the loaded files */

  const isConfig = (file) => !!file && CONFIG_KINDS.includes(file.kind);

  // Files a page can be pointed at: the main config and every override.
  const targets = () => store.files.filter((f) => isConfig(f) && !f.deleted);

  /* A pinned path is relative to the folder that was open when it was pinned.
   * If a different level of the same tree is open now, match on the tail. */
  function findFile(path) {
    const exact = store.byPath(path);
    if (exact) return exact.deleted ? null : exact;
    const want = path.toLowerCase();
    const hits = store.files.filter((f) => {
      const have = f.path.toLowerCase();
      return !f.deleted && (have.endsWith('/' + want) || want.endsWith('/' + have));
    });
    return hits.length === 1 ? hits[0] : null;
  }

  // The state of one setting in one file: is it there, and what applies if it is not.
  function look(file, key) {
    const line = cfg.find(file.doc, key)[0] || null;
    const inherited = store.inherited(file, key);
    return {
      line, inherited,
      state: line ? 'set' : inherited ? 'inherited' : 'absent',
      value: line ? line.value : inherited ? inherited.value : undefined,
    };
  }

  // Configs layered on top of `file`: every override for the main config, a core's game overrides for a core override.
  function overriders(file) {
    if (!isConfig(file)) return [];
    return store.files.filter((f) => f !== file && isConfig(f) && !f.deleted && store.parents(f).includes(file));
  }

  /* Turns a page into rows for the files that are loaded right now.
   * Returns [{ title, note, collapsed, index, rows }] where a row is
   *   { file, key, origin: 'target' | 'pinned' | 'across', item, path? }
   * `item` is the index of the page item the row came from; a pinned row whose
   * file is not loaded has file: null and the wanted path in `path`.
   * A setting appears once per page: its first mention wins. */
  function resolve(page, target) {
    const seen = new Set();
    return page.sections.map((sec, index) => {
      const rows = [];
      const push = (file, key, origin, item) => {
        const id = file.id + '\n' + key;
        if (seen.has(id)) return;
        seen.add(id);
        rows.push({ file, key, origin, item });
      };
      const matching = (file, test, each) => {
        const got = new Set();
        for (const l of file.doc.lines) {
          if (l.t !== 'e' || got.has(l.key) || !test(l.key)) continue;
          got.add(l.key);
          each(l.key);
        }
      };
      sec.items.forEach((item, i) => {
        if (item.match && item.across) {
          const test = compilePattern(item.match);
          for (const f of store.files) {
            if (!f.deleted && item.across.includes(f.kind)) matching(f, test, (key) => push(f, key, 'across', i));
          }
        } else if (item.match) {
          if (!target) return;
          const test = compilePattern(item.match);
          for (const f of [target].concat(store.parents(target))) matching(f, test, (key) => push(target, key, 'target', i));
        } else if (item.file) {
          const f = findFile(item.file);
          if (f) push(f, item.key, 'pinned', i);
          else rows.push({ file: null, path: item.file, key: item.key, origin: 'pinned', item: i });
        } else if (target) {
          push(target, item.key, 'target', i);
        }
      });
      return { title: sec.title, note: sec.note || '', collapsed: !!sec.collapsed, index, rows };
    });
  }

  // True when the page has anything that depends on which file it is pointed at.
  const needsTarget = (page) => page.sections.some((s) => s.items.some((it) => !it.file && !it.across));

  RA.pages = {
    CONFIG_KINDS, OPTION_KINDS, STORE_KEY,
    builtin, custom: load, all: () => builtin.concat(load()), get,
    create, copy, remove, save, section, addItems, exportJSON, importJSON,
    compilePattern, normalizePage, normalizeItem, sameItem,
    resolve, look, overriders, targets, findFile, needsTarget, isConfig,
    _reset: () => { custom = null; },
  };
})();
