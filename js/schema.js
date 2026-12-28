/* Knowledge about RetroArch settings: categories, friendly labels, value types,
 * known choices and descriptions.
 *
 * Nothing here is required for a key to be editable. Unknown keys fall back to
 * a category picked by prefix and a control picked from the current value, so
 * settings added by newer RetroArch versions still show up and stay editable.
 */
(function () {
  'use strict';
  const RA = (globalThis.RA = globalThis.RA || {});

  const K = Object.create(null);

  // Types: bool, int, float, string, path, dir, enum, bind, secret
  function S(key, type, label, desc, extra) {
    K[key] = Object.assign({ type, label, desc: desc || '' }, extra || {});
  }
  const opts = (list) => ({ options: list.map((o) => (Array.isArray(o) ? o : [o, o])) });
  const range = (min, max, step) => ({ min, max, step });

  /* ------------------------------------------------------------ drivers */
  S('video_driver', 'enum', 'Video driver', 'Graphics backend. Changing it needs a restart.',
    opts(['vulkan', 'glcore', 'gl', 'gl1', 'd3d11', 'd3d12', 'd3d10', 'd3d9_hlsl', 'd3d8', 'metal', 'sdl2', 'gdi', 'null']));
  S('audio_driver', 'enum', 'Audio driver', 'Audio output backend.',
    opts(['wasapi', 'xaudio', 'dsound', 'sdl2', 'pipewire', 'pulse', 'alsa', 'alsathread', 'jack', 'oss', 'coreaudio', 'openal', 'null']));
  S('input_driver', 'enum', 'Input driver', 'Keyboard and mouse backend.',
    opts(['dinput', 'raw', 'sdl2', 'udev', 'x', 'wayland', 'linuxraw', 'cocoa', 'android', 'null']));
  S('input_joypad_driver', 'enum', 'Controller driver', 'Gamepad backend.',
    opts(['xinput', 'dinput', 'sdl2', 'udev', 'linuxraw', 'hid', 'mfi', 'android', 'null']));
  S('menu_driver', 'enum', 'Menu driver', 'Which menu interface to use.',
    opts([['ozone', 'ozone'], ['xmb', 'xmb'], ['rgui', 'rgui'], ['glui', 'glui (MaterialUI)']]));
  S('audio_resampler', 'enum', 'Audio resampler', '', opts(['sinc', 'CC', 'nearest', 'null']));
  S('record_driver', 'enum', 'Record driver', '', opts(['ffmpeg', 'null']));
  S('midi_driver', 'enum', 'MIDI driver', '', opts(['winmm', 'alsa', 'null']));
  S('video_context_driver', 'string', 'Video context driver', 'Usually left empty for automatic selection.');

  /* ------------------------------------------------------------ video */
  const ASPECT = [['0', '4:3'], ['1', '16:9'], ['2', '16:10'], ['3', '16:15'], ['4', '21:9'], ['5', '1:1'], ['6', '2:1'],
    ['7', '3:2'], ['8', '3:4'], ['9', '4:1'], ['10', '9:16'], ['11', '5:4'], ['12', '6:5'], ['13', '7:9'], ['14', '8:3'],
    ['15', '8:7'], ['16', '19:12'], ['17', '19:14'], ['18', '30:17'], ['19', '32:9'], ['20', 'Config (video_aspect_ratio)'],
    ['21', 'Square pixel (1:1 PAR)'], ['22', 'Core provided'], ['23', 'Custom'], ['24', 'Full']];
  const ROT = [['0', 'Normal'], ['1', '90°'], ['2', '180°'], ['3', '270°']];

  S('video_fullscreen', 'bool', 'Start in fullscreen', 'Launch in fullscreen instead of a window.');
  S('video_windowed_fullscreen', 'bool', 'Windowed fullscreen', 'Borderless window instead of exclusive fullscreen.');
  S('video_fullscreen_x', 'int', 'Fullscreen width', '0 uses the desktop resolution.', range(0, 16384, 1));
  S('video_fullscreen_y', 'int', 'Fullscreen height', '0 uses the desktop resolution.', range(0, 16384, 1));
  S('video_refresh_rate', 'float', 'Vertical refresh rate', 'Measured refresh rate of your display, in Hz. Used for audio/video sync.', range(0, 1000, 0.001));
  S('video_monitor_index', 'int', 'Monitor index', '0 = automatic, 1 = first monitor, and so on.', range(0, 16, 1));
  S('video_vsync', 'bool', 'Vertical sync (VSync)', 'Synchronise output to the display refresh.');
  S('video_swap_interval', 'int', 'VSync swap interval', 'Present every Nth refresh. 0 = automatic.', range(0, 4, 1));
  S('video_adaptive_vsync', 'bool', 'Adaptive VSync', 'Turn VSync off automatically when performance drops below the refresh rate.');
  S('video_hard_sync', 'bool', 'Hard GPU sync', 'Hard-synchronise CPU and GPU. Reduces latency at a performance cost (OpenGL).');
  S('video_hard_sync_frames', 'int', 'Hard GPU sync frames', 'How many frames the CPU may run ahead of the GPU.', range(0, 3, 1));
  S('video_frame_delay', 'int', 'Frame delay (ms)', 'Wait this long after VSync before running the core. Lowers latency, risks stutter.', range(0, 19, 1));
  S('video_frame_delay_auto', 'bool', 'Automatic frame delay', 'Lower the frame delay temporarily to avoid dropped frames.');
  S('video_max_swapchain_images', 'int', 'Max swapchain images', '2 = lowest latency double buffering, 3 = triple buffering.', range(1, 4, 1));
  S('video_waitable_swapchains', 'bool', 'Waitable swapchains', 'Direct3D 11 and 12: hard-synchronise the CPU and GPU to lower latency.');
  S('video_max_frame_latency', 'int', 'Maximum frame latency', 'Direct3D 11 and 12: how many frames the driver may queue.');
  S('video_threaded', 'bool', 'Threaded video', 'Run the video driver on its own thread. Can help performance, hurts latency and smoothness.');
  S('video_black_frame_insertion', 'int', 'Black frame insertion', 'Insert black frame(s) between frames for motion clarity on high refresh displays. 0 = off.', range(0, 15, 1));
  S('video_smooth', 'bool', 'Bilinear filtering', 'Slightly blur the image to take the edge off hard pixels.');
  S('video_scale_integer', 'bool', 'Integer scale', 'Scale only in whole-number steps.');
  S('video_scale_integer_axis', 'int', 'Integer scale axis', 'Which axes integer scaling applies to.');
  S('video_scale_integer_overscale', 'bool', 'Integer scale overscale', 'Round the integer scale up instead of down.');
  S('video_scale_integer_scaling', 'enum', 'Integer scale mode', '', opts([['0', 'Underscale'], ['1', 'Overscale'], ['2', 'Smart']]));
  S('video_scale', 'float', 'Windowed scale', 'Window size as a multiple of the core viewport size.', range(1, 10, 0.1));
  S('aspect_ratio_index', 'enum', 'Aspect ratio', 'Display aspect ratio preset.', opts(ASPECT));
  S('video_aspect_ratio', 'float', 'Config aspect ratio', 'Floating point ratio used when the aspect ratio is set to Config.');
  S('video_aspect_ratio_auto', 'bool', 'Auto aspect ratio', 'Let the core decide when the Config aspect ratio is unset.');
  S('custom_viewport_width', 'int', 'Custom viewport width', 'Used when the aspect ratio is Custom.');
  S('custom_viewport_height', 'int', 'Custom viewport height', 'Used when the aspect ratio is Custom.');
  S('custom_viewport_x', 'int', 'Custom viewport X', 'Horizontal offset of the custom viewport.');
  S('custom_viewport_y', 'int', 'Custom viewport Y', 'Vertical offset of the custom viewport.');
  S('video_rotation', 'enum', 'Video rotation', 'Rotation applied on top of whatever the core requests.', opts(ROT));
  S('screen_orientation', 'enum', 'Screen orientation', 'Rotate the whole screen through the OS, where supported.', opts(ROT));
  S('video_allow_rotate', 'bool', 'Allow core rotation', 'Let cores rotate the display (arcade games with vertical screens).');
  S('video_crop_overscan', 'bool', 'Crop overscan', 'Cut off a few pixels around the edges that original hardware usually hid.');
  S('video_force_aspect', 'bool', 'Force aspect ratio', '');
  S('video_gpu_screenshot', 'bool', 'GPU screenshot', 'Capture screenshots with shaders applied.');
  S('video_gpu_record', 'bool', 'GPU recording', 'Record with shaders applied.');
  S('video_ctx_scaling', 'bool', 'Context-specific scaling', '');
  S('video_disable_composition', 'bool', 'Disable desktop composition', 'Windows 7 and earlier only.');
  S('video_shared_context', 'bool', 'Hardware shared context', 'Give hardware-rendered cores their own private context.');
  S('video_force_srgb_disable', 'bool', 'Force-disable sRGB FBO', '');
  S('video_window_opacity', 'int', 'Window opacity', '', range(1, 100, 1));
  S('video_window_show_decorations', 'bool', 'Show window decorations', '');
  S('video_window_save_positions', 'bool', 'Remember window position and size', '');
  S('video_window_custom_size_enable', 'bool', 'Use custom window size', '');
  S('video_windowed_position_x', 'int', 'Window position X', '');
  S('video_windowed_position_y', 'int', 'Window position Y', '');
  S('video_windowed_position_width', 'int', 'Window width', '');
  S('video_windowed_position_height', 'int', 'Window height', '');
  S('video_autoswitch_refresh_rate', 'enum', 'Automatic refresh rate switch', 'Switch the display refresh rate to match the content.',
    opts([['0', 'Exclusive fullscreen only'], ['1', 'Windowed fullscreen only'], ['2', 'All fullscreen modes'], ['3', 'Off']]));
  S('video_hdr_enable', 'bool', 'HDR', '');
  S('video_hdr_max_nits', 'float', 'HDR peak luminance (nits)', '');
  S('video_hdr_paper_white_nits', 'float', 'HDR paper white (nits)', '');
  S('video_hdr_display_contrast', 'float', 'HDR contrast', '');
  S('video_hdr_expand_gamut', 'bool', 'HDR expand gamut', '');
  S('video_filter', 'path', 'Video filter', 'CPU-powered video filter (.filt). Costs performance.');
  S('vrr_runloop_enable', 'bool', 'Sync to exact content framerate', 'For G-Sync / FreeSync displays: no deviation from the core-requested timing.');
  S('crt_switch_resolution', 'enum', 'CRT SwitchRes', 'Native low-resolution output for CRT displays.',
    opts([['0', 'Off'], ['1', '15 kHz'], ['2', '31 kHz'], ['3', 'INI']]));
  S('crt_switch_resolution_super', 'int', 'CRT super resolution', '');
  S('suspend_screensaver_enable', 'bool', 'Suspend screensaver', '');

  /* ------------------------------------------------------------ shaders */
  S('video_shader_enable', 'bool', 'Enable shaders', 'Master switch for the shader pipeline.');
  S('auto_shaders_enable', 'bool', 'Load shader presets automatically', 'Apply core, folder and game shader presets when content starts.');
  S('video_shader_watch_files', 'bool', 'Watch shader files for changes', 'Reload automatically when a shader file is saved.');
  S('video_shader_remember_last_dir', 'bool', 'Remember last shader folder', '');
  S('video_shader_preset_save_reference_enable', 'bool', 'Save presets as references', 'Saved presets point at the original preset with #reference instead of copying it.');
  S('video_shader_delay', 'int', 'Shader load delay (ms)', 'Works around glitches with screen-capture software.');
  S('video_shader_subframes', 'int', 'Shader sub-frames', 'Extra shader frames between content frames, for high refresh displays.');

  /* ------------------------------------------------------------ audio */
  S('audio_enable', 'bool', 'Audio output', '');
  S('audio_mute_enable', 'bool', 'Mute', '');
  S('audio_mixer_mute_enable', 'bool', 'Mute mixer', '');
  S('audio_volume', 'float', 'Volume gain (dB)', '0 dB is normal volume.', range(-80, 12, 0.5));
  S('audio_mixer_volume', 'float', 'Mixer volume gain (dB)', '', range(-80, 12, 0.5));
  S('audio_sync', 'bool', 'Audio sync', 'Synchronise audio. Recommended.');
  S('audio_latency', 'int', 'Audio latency (ms)', 'Desired latency. Too low causes crackling.', range(0, 512, 1));
  S('audio_out_rate', 'int', 'Output rate (Hz)', 'Audio output sample rate, usually 44100 or 48000.');
  S('audio_device', 'string', 'Audio device', 'Override the default output device. Driver-specific.');
  S('audio_rate_control', 'bool', 'Dynamic rate control', '');
  S('audio_rate_control_delta', 'float', 'Dynamic rate control skew', 'Helps smooth out timing imperfections between audio and video.', range(0, 0.02, 0.001));
  S('audio_max_timing_skew', 'float', 'Maximum timing skew', 'Largest allowed change in audio input rate.', range(0, 0.5, 0.01));
  S('audio_resampler_quality', 'enum', 'Resampler quality', '',
    opts([['0', "Don't care"], ['1', 'Lowest'], ['2', 'Lower'], ['3', 'Normal'], ['4', 'Higher'], ['5', 'Highest']]));
  S('audio_dsp_plugin', 'path', 'DSP plugin', 'Audio filter (.dsp) applied before output.');
  S('audio_fastforward_mute', 'bool', 'Mute while fast-forwarding', '');
  S('audio_fastforward_speedup', 'bool', 'Speed up audio while fast-forwarding', '');
  S('audio_wasapi_exclusive_mode', 'bool', 'WASAPI exclusive mode', '');
  S('audio_wasapi_float_format', 'bool', 'WASAPI float format', '');
  S('audio_wasapi_sh_buffer_length', 'int', 'WASAPI shared buffer length', '');
  S('audio_enable_menu', 'bool', 'Menu sounds', '');
  S('audio_block_frames', 'int', 'Audio block frames', '');

  /* ------------------------------------------------------------ input */
  const COMBO = [['0', 'None'], ['1', 'Down + Y + L1 + R1'], ['2', 'L3 + R3'], ['3', 'L1 + R1 + Start + Select'],
    ['4', 'Start + Select'], ['5', 'L3 + R1'], ['6', 'L1 + R1'], ['7', 'Hold Start (2 seconds)'],
    ['8', 'Hold Select (2 seconds)'], ['9', 'Down + Select'], ['10', 'L2 + R2']];
  S('input_autodetect_enable', 'bool', 'Controller autoconfig', 'Configure controllers automatically from autoconfig profiles.');
  S('input_max_users', 'int', 'Maximum users', '', range(1, 16, 1));
  S('input_menu_toggle_gamepad_combo', 'enum', 'Menu toggle controller combo', '', Object.assign(opts(COMBO), { cat: 'Hotkeys' }));
  S('input_quit_gamepad_combo', 'enum', 'Quit controller combo', '', Object.assign(opts(COMBO), { cat: 'Hotkeys' }));
  S('input_hotkey_block_delay', 'int', 'Hotkey enable delay (frames)', '', { cat: 'Hotkeys', min: 0, max: 600, step: 1 });
  S('input_axis_threshold', 'float', 'Analog axis threshold', 'How far an axis must tilt to count as a button press.', range(0, 1, 0.01));
  S('input_analog_deadzone', 'float', 'Analog deadzone', '', range(0, 1, 0.01));
  S('input_analog_sensitivity', 'float', 'Analog sensitivity', '', range(-5, 5, 0.1));
  S('input_turbo_period', 'int', 'Turbo period (frames)', '');
  S('input_duty_cycle', 'int', 'Turbo duty cycle (frames)', '');
  S('input_bind_timeout', 'int', 'Bind timeout (seconds)', '');
  S('input_bind_hold', 'int', 'Bind hold (seconds)', '');
  S('input_remap_binds_enable', 'bool', 'Remap controls for this core', 'Apply input remap files.');
  S('input_descriptor_label_show', 'bool', 'Show input descriptor labels', '');
  S('input_auto_game_focus', 'enum', 'Auto game focus', '', opts([['0', 'Off'], ['1', 'On'], ['2', 'Detect']]));
  S('input_poll_type_behavior', 'enum', 'Polling behaviour', 'Later polling lowers latency.', opts([['0', 'Early'], ['1', 'Normal'], ['2', 'Late']]));
  S('input_block_timeout', 'int', 'Input block timeout', '');
  S('input_rumble_gain', 'int', 'Rumble gain', '', range(0, 100, 1));
  S('input_sensors_enable', 'bool', 'Auxiliary sensor input', '');
  S('input_touch_enable', 'bool', 'Touch input', '');
  S('input_nowinkey_enable', 'bool', 'Disable Windows key', '');
  S('input_keyboard_layout', 'string', 'Keyboard layout', '');
  S('all_users_control_menu', 'bool', 'All users control the menu', '');
  S('menu_swap_ok_cancel_buttons', 'bool', 'Swap OK and Cancel buttons', '', { cat: 'Input' });
  S('input_overlay_enable', 'bool', 'Display overlay', '');
  S('input_overlay', 'path', 'Overlay preset', '');
  S('input_overlay_opacity', 'float', 'Overlay opacity', '', range(0, 1, 0.01));
  S('input_overlay_hide_in_menu', 'bool', 'Hide overlay in menu', '');
  S('input_overlay_hide_when_gamepad_connected', 'bool', 'Hide overlay when a controller is connected', '');
  S('input_overlay_show_mouse_cursor', 'bool', 'Show mouse cursor with overlay', '');
  S('input_overlay_auto_rotate', 'bool', 'Auto-rotate overlay', '');
  S('input_overlay_auto_scale', 'bool', 'Auto-scale overlay', '');

  /* ------------------------------------------------------------ latency & throttle */
  S('run_ahead_enabled', 'bool', 'Run-ahead', 'Run core logic ahead to hide input latency. Needs a core with deterministic savestates.');
  S('run_ahead_frames', 'int', 'Run-ahead frames', '', range(1, 12, 1));
  S('run_ahead_secondary_instance', 'bool', 'Run-ahead second instance', 'Use a second core instance: fewer audio glitches, more CPU.');
  S('run_ahead_hide_warnings', 'bool', 'Hide run-ahead warnings', '');
  S('preemptive_frames_hide_warnings', 'bool', 'Hide preemptive frames warnings', '');
  S('preemptive_frames_enable', 'bool', 'Preemptive frames', 'Rerun core logic with the latest input when the controller state changes.');
  S('rewind_enable', 'bool', 'Rewind', 'Costs performance while playing.');
  S('rewind_granularity', 'int', 'Rewind frames', 'Frames rewound per step.', range(1, 32768, 1));
  S('rewind_buffer_size', 'int', 'Rewind buffer size (bytes)', '');
  S('rewind_buffer_size_step', 'int', 'Rewind buffer size step (MB)', '');
  S('fastforward_ratio', 'float', 'Fast-forward rate', 'Maximum speed multiplier. 0 = unlimited.', range(0, 10, 0.5));
  S('fastforward_frameskip', 'bool', 'Fast-forward frameskip', '');
  S('slowmotion_ratio', 'float', 'Slow-motion rate', '', range(1, 10, 0.5));

  /* ------------------------------------------------------------ configuration */
  const CONF = { cat: 'Configuration' };
  S('config_save_on_exit', 'bool', 'Save configuration on quit', 'RetroArch rewrites retroarch.cfg when it exits. If it is running while you save here, it will overwrite your edits when it closes.', CONF);
  S('auto_overrides_enable', 'bool', 'Load override files automatically', 'Apply core, folder and game override .cfg files on top of retroarch.cfg.', CONF);
  S('auto_remaps_enable', 'bool', 'Load remap files automatically', '', CONF);
  S('remap_save_on_exit', 'bool', 'Save remap files on quit', '', CONF);
  S('game_specific_options', 'bool', 'Load content-specific core options', 'Use per-game .opt files when they exist.', CONF);
  S('global_core_options', 'bool', 'Use global core options file', 'Keep all core options in retroarch-core-options.cfg instead of one .opt file per core.', CONF);
  S('core_option_category_enable', 'bool', 'Core option categories', '', CONF);

  /* ------------------------------------------------------------ core */
  S('check_firmware_before_loading', 'bool', 'Check for missing firmware', 'Refuse to start content when required BIOS files are missing.');
  S('load_dummy_on_core_shutdown', 'bool', 'Load dummy core on shutdown', 'Return to the menu when a core shuts down instead of quitting.');
  S('core_set_supports_no_game_enable', 'bool', 'Start cores without content', '');
  S('driver_switch_enable', 'bool', 'Allow cores to switch the video driver', '');
  S('core_info_cache_enable', 'bool', 'Cache core info files', '');
  S('core_info_savestate_bypass', 'bool', 'Bypass core info save state checks', '');
  S('always_reload_core_on_run_content', 'bool', 'Always reload core on run content', '');
  S('apply_cheats_after_load', 'bool', 'Apply cheats after loading a game', '', { cat: 'Core' });
  S('apply_cheats_after_toggle', 'bool', 'Apply cheats after toggling', '', { cat: 'Core' });
  S('core_updater_auto_extract_archive', 'bool', 'Extract downloaded archives', '');
  S('core_updater_show_experimental_cores', 'bool', 'Show experimental cores', '');
  S('core_updater_auto_backup', 'bool', 'Back up cores when updating', '');
  S('core_updater_auto_backup_history_size', 'int', 'Core backup history size', '');
  S('core_updater_buildbot_url', 'string', 'Buildbot cores URL', '');

  /* ------------------------------------------------------------ saving */
  S('savestate_auto_save', 'bool', 'Auto save state', 'Save a state automatically when content closes.');
  S('savestate_auto_load', 'bool', 'Auto load state', 'Load the auto save state when content starts.');
  S('savestate_auto_index', 'bool', 'Increment save state index automatically', '');
  S('savestate_max_keep', 'int', 'Maximum auto-increment states to keep', '0 = unlimited.');
  S('savestate_thumbnail_enable', 'bool', 'Save state thumbnails', '');
  S('savestate_file_compression', 'bool', 'Compress save states', '');
  S('save_file_compression', 'bool', 'Compress SRAM saves', '');
  S('state_slot', 'int', 'Current state slot', '', { cat: 'Saving', min: -1, max: 999, step: 1 });
  S('block_sram_overwrite', 'bool', "Don't overwrite SRAM on state load", '');
  S('autosave_interval', 'int', 'SRAM autosave interval (seconds)', '0 = only save on exit.');
  S('sort_savefiles_enable', 'bool', 'Sort saves into folders by core name', '');
  S('sort_savestates_enable', 'bool', 'Sort save states into folders by core name', '');
  S('sort_savefiles_by_content_enable', 'bool', 'Sort saves into folders by content folder', '');
  S('sort_savestates_by_content_enable', 'bool', 'Sort save states into folders by content folder', '');
  S('sort_screenshots_by_content_enable', 'bool', 'Sort screenshots into folders by content folder', '');
  S('savefiles_in_content_dir', 'bool', 'Write saves to the content folder', '');
  S('savestates_in_content_dir', 'bool', 'Write save states to the content folder', '');
  S('screenshots_in_content_dir', 'bool', 'Write screenshots to the content folder', '');
  S('systemfiles_in_content_dir', 'bool', 'Look for system files in the content folder', '');

  /* ------------------------------------------------------------ menu */
  S('menu_pause_libretro', 'bool', 'Pause content when menu is active', '');
  S('menu_savestate_resume', 'bool', 'Resume content after using save states', '');
  S('menu_insert_disk_resume', 'bool', 'Resume content after changing discs', '');
  S('quit_on_close_content', 'enum', 'Quit on close content', '', opts([['0', 'Off'], ['1', 'On'], ['2', 'Only when launched from the command line']]));
  S('pause_nonactive', 'bool', 'Pause when not focused', '');
  S('menu_mouse_enable', 'bool', 'Mouse support in menu', '');
  S('menu_pointer_enable', 'bool', 'Touch support in menu', '');
  S('menu_navigation_wraparound_enable', 'bool', 'Navigation wrap-around', '');
  S('menu_show_advanced_settings', 'bool', 'Show advanced settings', '', { cat: 'Menu' });
  S('menu_enable_widgets', 'bool', 'Graphics widgets', 'Decorated notifications and indicators.');
  S('menu_scale_factor', 'float', 'Menu scale factor', '', range(0.2, 5, 0.01));
  S('menu_wallpaper', 'path', 'Menu wallpaper', '');
  S('menu_wallpaper_opacity', 'float', 'Wallpaper opacity', '', range(0, 1, 0.01));
  S('menu_framebuffer_opacity', 'float', 'Menu opacity', '', range(0, 1, 0.01));
  S('menu_dynamic_wallpaper_enable', 'bool', 'Dynamic wallpaper', '');
  S('menu_throttle_framerate', 'bool', 'Throttle menu framerate', '');
  S('menu_linear_filter', 'bool', 'Menu linear filter', '');
  S('menu_ticker_type', 'enum', 'Ticker text animation', '', opts([['0', 'Bounce left/right'], ['1', 'Scroll left']]));
  S('menu_timedate_enable', 'bool', 'Show date and time', '');
  S('menu_battery_level_enable', 'bool', 'Show battery level', '');
  S('menu_core_enable', 'bool', 'Show core name', '');
  S('menu_show_sublabels', 'bool', 'Show menu sublabels', '', { cat: 'Menu' });
  S('menu_thumbnails', 'enum', 'Primary thumbnail', '', opts([['0', 'Off'], ['1', 'Screenshot'], ['2', 'Title screen'], ['3', 'Boxart']]));
  S('menu_left_thumbnails', 'enum', 'Secondary thumbnail', '', opts([['0', 'Off'], ['1', 'Screenshot'], ['2', 'Title screen'], ['3', 'Boxart']]));
  S('menu_screensaver_timeout', 'int', 'Menu screensaver timeout (seconds)', '0 = off.');
  S('kiosk_mode_enable', 'bool', 'Kiosk mode', 'Hide all configuration-related settings.');
  S('kiosk_mode_password', 'secret', 'Kiosk mode password', '');
  S('desktop_menu_enable', 'bool', 'Desktop menu', '');
  S('ui_menubar_enable', 'bool', 'Window menu bar', '');
  S('ui_companion_start_on_boot', 'bool', 'Start UI companion on boot', '');
  S('show_hidden_files', 'bool', 'Show hidden files and folders', '');
  S('use_last_start_directory', 'bool', 'Remember last used start folder', '');
  S('rgui_show_start_screen', 'bool', 'Show start screen', '');

  /* ------------------------------------------------------------ on-screen display */
  S('video_font_enable', 'bool', 'On-screen notifications', '');
  S('video_font_path', 'path', 'Notification font', '');
  S('video_font_size', 'float', 'Notification size', '');
  S('video_message_pos_x', 'float', 'Notification position X', '0 = left edge, 1 = right edge.', range(0, 1, 0.01));
  S('video_message_pos_y', 'float', 'Notification position Y', '0 = bottom edge, 1 = top edge.', range(0, 1, 0.01));
  S('video_message_color', 'string', 'Notification colour', 'Hex RRGGBB, for example ffff00.');
  S('video_msg_bgcolor_enable', 'bool', 'Notification background', '');
  S('fps_show', 'bool', 'Show framerate', '');
  S('notification_show_autoconfig', 'bool', 'Notify when a controller is configured', '');
  S('notification_show_fast_forward', 'bool', 'Show the fast-forward indicator', '');
  S('notification_show_config_override_load', 'bool', 'Notify when an override loads', '');
  S('notification_show_remap_load', 'bool', 'Notify when a remap loads', '');
  S('fps_update_interval', 'int', 'Framerate update interval (frames)', '');
  S('framecount_show', 'bool', 'Show frame count', '');
  S('memory_show', 'bool', 'Show memory usage', '');
  S('statistics_show', 'bool', 'Show statistics', '');

  /* ------------------------------------------------------------ playlists */
  S('history_list_enable', 'bool', 'History', 'Keep a playlist of recently used content.');
  S('content_history_size', 'int', 'History size', '');
  S('content_favorites_size', 'int', 'Favourites size', '-1 = unlimited.');
  S('playlist_entry_remove_enable', 'int', 'Allow removing entries', '');
  S('playlist_sort_alphabetical', 'bool', 'Sort playlists alphabetically', '');
  S('playlist_use_old_format', 'bool', 'Save playlists in the old format', '');
  S('playlist_compression', 'bool', 'Compress playlists', '');
  S('playlist_show_sublabels', 'bool', 'Show playlist sublabels', '');
  S('playlist_fuzzy_archive_match', 'bool', 'Fuzzy archive matching', '');
  S('playlist_portable_paths', 'bool', 'Portable playlist paths', 'Store paths relative to the RetroArch folder where possible.');
  S('playlist_use_filename', 'bool', 'Use filenames for thumbnail matching', '');
  S('scan_without_core_match', 'bool', 'Scan without core match', '');
  S('scan_serial_and_crc', 'bool', 'Scan checks CRC on possible duplicates', '');
  S('content_runtime_log', 'bool', 'Save runtime log (per core)', '');
  S('content_runtime_log_aggregate', 'bool', 'Save runtime log (aggregate)', '');

  /* ------------------------------------------------------------ network */
  S('netplay_nickname', 'string', 'Netplay nickname', '');
  S('netplay_ip_address', 'string', 'Netplay server address', '');
  S('netplay_ip_port', 'int', 'Netplay TCP port', '', range(1, 65535, 1));
  S('netplay_password', 'secret', 'Netplay server password', '');
  S('netplay_spectate_password', 'secret', 'Netplay spectate-only password', '');
  S('netplay_public_announce', 'bool', 'Publicly announce netplay', '');
  S('netplay_start_as_spectator', 'bool', 'Start netplay as spectator', '');
  S('netplay_nat_traversal', 'bool', 'Netplay NAT traversal', '');
  S('netplay_use_mitm_server', 'bool', 'Use relay server', '');
  S('netplay_max_connections', 'int', 'Max simultaneous connections', '');
  S('netplay_max_ping', 'int', 'Ping limiter', '');
  S('netplay_allow_pausing', 'bool', 'Allow pausing', '');
  S('network_cmd_enable', 'bool', 'Network commands', 'Accept commands over UDP.');
  S('network_cmd_port', 'int', 'Network command port', '', range(1, 65535, 1));
  S('network_remote_enable', 'bool', 'Network RetroPad', '');
  S('stdin_cmd_enable', 'bool', 'stdin commands', '');
  S('network_buildbot_url', 'string', 'Buildbot assets URL', '');
  S('network_buildbot_auto_extract_archive', 'bool', 'Extract downloaded archives', '');
  S('network_on_demand_thumbnails', 'bool', 'On-demand thumbnail downloads', '');

  /* ------------------------------------------------------------ achievements */
  S('cheevos_enable', 'bool', 'Achievements', 'RetroAchievements support.');
  S('cheevos_username', 'string', 'RetroAchievements username', '');
  S('cheevos_password', 'secret', 'RetroAchievements password', '');
  S('cheevos_token', 'secret', 'RetroAchievements login token', '');
  S('cheevos_hardcore_mode_enable', 'bool', 'Hardcore mode', 'Disables save states, rewind, cheats and slow motion.');
  S('cheevos_leaderboards_enable', 'string', 'Leaderboards', '');
  S('cheevos_richpresence_enable', 'bool', 'Rich presence', '');
  S('cheevos_badges_enable', 'bool', 'Achievement badges', '');
  S('cheevos_test_unofficial', 'bool', 'Test unofficial achievements', '');
  S('cheevos_verbose_enable', 'bool', 'Verbose mode', '');
  S('cheevos_auto_screenshot', 'bool', 'Automatic screenshot', '');
  S('cheevos_start_active', 'bool', 'Encore mode', '');
  S('cheevos_unlock_sound_enable', 'bool', 'Unlock sound', '');
  S('cheevos_challenge_indicators', 'bool', 'Challenge indicators', '');

  /* ------------------------------------------------------------ recording & streaming */
  S('youtube_stream_key', 'secret', 'YouTube stream key', '');
  S('twitch_stream_key', 'secret', 'Twitch stream key', '');
  S('facebook_stream_key', 'secret', 'Facebook Gaming stream key', '');

  /* ------------------------------------------------------------ AI service */
  S('ai_service_enable', 'bool', 'AI Service', '');
  S('ai_service_mode', 'enum', 'AI Service output', '', opts([['0', 'Image mode'], ['1', 'Speech mode'], ['2', 'Narrator mode']]));
  S('ai_service_url', 'string', 'AI Service URL', '');
  S('ai_service_pause', 'bool', 'Pause during translation', '');

  /* ------------------------------------------------------------ logging */
  const LOGLEVEL = [['0', 'Debug'], ['1', 'Info'], ['2', 'Warning'], ['3', 'Error']];
  S('log_verbosity', 'bool', 'Logging verbosity', 'Log events to the terminal or a file.');
  S('log_to_file', 'bool', 'Log to file', '');
  S('log_to_file_timestamp', 'bool', 'Timestamp log files', '');
  S('libretro_log_level', 'enum', 'Core logging level', '', opts(LOGLEVEL));
  S('frontend_log_level', 'enum', 'Frontend logging level', '', opts(LOGLEVEL));
  S('perfcnt_enable', 'bool', 'Performance counters', '');

  /* ------------------------------------------------------------ user */
  S('user_language', 'enum', 'Language', '', opts([['0', 'English'], ['1', 'Japanese'], ['2', 'French'], ['3', 'Spanish'],
    ['4', 'German'], ['5', 'Italian'], ['6', 'Dutch'], ['7', 'Portuguese (Brazil)'], ['8', 'Portuguese (Portugal)'],
    ['9', 'Russian'], ['10', 'Korean'], ['11', 'Chinese (Traditional)'], ['12', 'Chinese (Simplified)'], ['13', 'Esperanto'],
    ['14', 'Polish'], ['15', 'Vietnamese'], ['16', 'Arabic'], ['17', 'Greek'], ['18', 'Turkish'], ['19', 'Slovak'],
    ['20', 'Persian'], ['21', 'Hebrew'], ['22', 'Asturian'], ['23', 'Finnish'], ['24', 'Indonesian'], ['25', 'Swedish'],
    ['26', 'Ukrainian'], ['27', 'Czech'], ['28', 'Catalan (Valencia)'], ['29', 'Catalan'], ['30', 'English (UK)'],
    ['31', 'Hungarian'], ['32', 'Belarusian'], ['33', 'Galician'], ['34', 'Norwegian']]));
  S('discord_allow', 'bool', 'Discord rich presence', '');
  S('gamemode_enable', 'bool', 'Game Mode', 'Linux GameMode integration.');
  S('accessibility_enable', 'bool', 'Accessibility', 'Text-to-speech for menu navigation.');
  S('accessibility_narrator_speech_speed', 'int', 'Narrator speech speed', '', range(1, 10, 1));

  /* ------------------------------------------------------------ paths */
  const PATH_NOTE = 'A leading ":" means relative to the RetroArch folder. "default" uses the built-in location.';
  const D = (key, label, desc) => S(key, 'dir', label, (desc ? desc + ' ' : '') + PATH_NOTE);
  D('libretro_directory', 'Cores folder');
  D('libretro_info_path', 'Core info folder');
  D('system_directory', 'System / BIOS folder');
  D('savefile_directory', 'Save files folder');
  D('savestate_directory', 'Save states folder');
  D('screenshot_directory', 'Screenshots folder');
  D('assets_directory', 'Assets folder');
  D('core_assets_directory', 'Downloads folder');
  D('dynamic_wallpapers_directory', 'Dynamic backgrounds folder');
  D('thumbnails_directory', 'Thumbnails folder');
  D('playlist_directory', 'Playlists folder');
  D('content_database_path', 'Databases folder');
  D('cheat_database_path', 'Cheats folder');
  D('cursor_directory', 'Cursors folder');
  D('content_favorites_directory', 'Favourites playlist folder');
  D('content_history_directory', 'History playlist folder');
  D('runtime_log_directory', 'Runtime logs folder');
  D('joypad_autoconfig_dir', 'Controller profiles folder');
  D('input_remapping_directory', 'Input remaps folder');
  D('overlay_directory', 'Overlays folder');
  D('osk_overlay_directory', 'Keyboard overlays folder');
  D('video_shader_dir', 'Shaders folder');
  D('video_filter_dir', 'Video filters folder');
  D('audio_filter_dir', 'Audio filters folder');
  D('recording_output_directory', 'Recordings folder');
  D('recording_config_directory', 'Recording configs folder');
  D('cache_directory', 'Cache folder');
  D('log_dir', 'System event logs folder');
  D('rgui_browser_directory', 'File browser start folder');
  D('rgui_config_directory', 'Configuration files folder', 'Where overrides and core options are stored.');
  D('resampler_directory', 'Resamplers folder');
  D('video_layout_directory', 'Video layouts folder');
  D('bundle_assets_dst_path', 'Bundled assets destination');
  D('bundle_assets_src_path', 'Bundled assets source');
  S('content_favorites_path', 'path', 'Favourites playlist file', PATH_NOTE, { cat: 'Paths' });
  S('content_history_path', 'path', 'History playlist file', PATH_NOTE, { cat: 'Paths' });
  S('core_options_path', 'path', 'Core options file', PATH_NOTE, { cat: 'Paths' });

  /* ------------------------------------------------------------ shader presets */
  const WRAP = ['clamp_to_border', 'clamp_to_edge', 'repeat', 'mirrored_repeat'];
  const SCALE = ['source', 'viewport', 'absolute'];
  const SHADER_PASS = {
    shader: ['path', 'Shader file'],
    filter_linear: ['bool', 'Linear filtering'],
    wrap_mode: ['enum', 'Wrap mode', WRAP],
    mipmap_input: ['bool', 'Mipmap input'],
    alias: ['string', 'Alias'],
    float_framebuffer: ['bool', 'Float framebuffer'],
    srgb_framebuffer: ['bool', 'sRGB framebuffer'],
    scale_type: ['enum', 'Scale type', SCALE],
    scale_type_x: ['enum', 'Scale type X', SCALE],
    scale_type_y: ['enum', 'Scale type Y', SCALE],
    scale: ['float', 'Scale'],
    scale_x: ['float', 'Scale X'],
    scale_y: ['float', 'Scale Y'],
    frame_count_mod: ['int', 'Frame count modulo'],
  };
  const SHADER_TOP = {
    shaders: ['int', 'Number of passes', 'How many shaderN passes this preset uses.'],
    textures: ['string', 'Textures', 'Semicolon-separated list of lookup texture names.'],
    parameters: ['string', 'Parameters', 'Semicolon-separated list of overridden parameter names.'],
    feedback_pass: ['int', 'Feedback pass', ''],
  };

  /* ------------------------------------------------------------ binds */
  const BIND_NAMES = {
    a: 'A (right)', b: 'B (down)', x: 'X (top)', y: 'Y (left)', l: 'L shoulder', r: 'R shoulder',
    l2: 'L2 trigger', r2: 'R2 trigger', l3: 'L3 (left stick click)', r3: 'R3 (right stick click)',
    start: 'Start', select: 'Select', up: 'D-pad up', down: 'D-pad down', left: 'D-pad left', right: 'D-pad right',
    l_x_plus: 'Left stick X+ (right)', l_x_minus: 'Left stick X- (left)', l_y_plus: 'Left stick Y+ (down)',
    l_y_minus: 'Left stick Y- (up)', r_x_plus: 'Right stick X+ (right)', r_x_minus: 'Right stick X- (left)',
    r_y_plus: 'Right stick Y+ (down)', r_y_minus: 'Right stick Y- (up)', turbo: 'Turbo',
    gun_trigger: 'Gun trigger', gun_offscreen_shot: 'Gun reload', gun_aux_a: 'Gun aux A', gun_aux_b: 'Gun aux B',
    gun_aux_c: 'Gun aux C', gun_start: 'Gun start', gun_select: 'Gun select', gun_dpad_up: 'Gun D-pad up',
    gun_dpad_down: 'Gun D-pad down', gun_dpad_left: 'Gun D-pad left', gun_dpad_right: 'Gun D-pad right',
  };
  const BIND_SUFFIX = {
    '': ['keyboard', 'Keyboard key name such as "z", "f1" or "escape". "nul" means unbound.'],
    _btn: ['controller button', 'Button number, or a hat direction like "h0up". "nul" means unbound.'],
    _axis: ['controller axis', 'Axis with direction, like "+0" or "-1". "nul" means unbound.'],
    _mbtn: ['mouse button', 'Mouse button number. "nul" means unbound.'],
  };
  const HOTKEYS = {
    enable_hotkey: 'Hotkey enable (modifier)', toggle_fullscreen: 'Toggle fullscreen', exit_emulator: 'Quit',
    menu_toggle: 'Toggle menu', save_state: 'Save state', load_state: 'Load state',
    state_slot_increase: 'Next save state slot', state_slot_decrease: 'Previous save state slot',
    hold_fast_forward: 'Fast-forward (hold)', toggle_fast_forward: 'Fast-forward (toggle)', rewind: 'Rewind',
    pause_toggle: 'Pause', frame_advance: 'Frame advance', reset: 'Reset content', screenshot: 'Take screenshot',
    audio_mute: 'Mute audio', osk_toggle: 'On-screen keyboard', fps_toggle: 'Show FPS',
    toggle_statistics: 'Show statistics', netplay_game_watch: 'Netplay play/spectate', netplay_host_toggle: 'Netplay hosting',
    netplay_ping_toggle: 'Netplay ping', netplay_player_chat: 'Netplay chat', netplay_fade_chat_toggle: 'Netplay fade chat',
    hold_slowmotion: 'Slow motion (hold)', toggle_slowmotion: 'Slow motion (toggle)', slowmotion: 'Slow motion',
    volume_up: 'Volume up', volume_down: 'Volume down', shader_next: 'Next shader', shader_prev: 'Previous shader',
    shader_toggle: 'Toggle shaders', cheat_toggle: 'Toggle cheat', cheat_index_plus: 'Next cheat',
    cheat_index_minus: 'Previous cheat', grab_mouse_toggle: 'Grab mouse', game_focus_toggle: 'Game focus',
    desktop_menu_toggle: 'Desktop menu', disk_eject_toggle: 'Eject disc', disk_next: 'Next disc', disk_prev: 'Previous disc',
    recording_toggle: 'Toggle recording', streaming_toggle: 'Toggle streaming', runahead_toggle: 'Toggle run-ahead',
    preempt_toggle: 'Toggle preemptive frames', ai_service: 'AI Service', close_content: 'Close content',
    overlay_next: 'Next overlay', send_debug_info: 'Send debug info', toggle_vrr_runloop: 'Toggle exact content framerate',
    record_replay: 'Record replay', play_replay: 'Play replay', halt_replay: 'Stop replay',
    replay_slot_increase: 'Next replay slot', replay_slot_decrease: 'Previous replay slot', turbo_fire_toggle: 'Toggle turbo fire',
  };
  const KEY_NAMES = ['nul', 'escape', 'enter', 'space', 'tab', 'backspace', 'shift', 'rshift', 'ctrl', 'rctrl', 'alt', 'ralt',
    'up', 'down', 'left', 'right', 'insert', 'del', 'home', 'end', 'pageup', 'pagedown', 'tilde', 'backquote', 'add', 'subtract',
    'multiply', 'divide', 'kp_enter', 'capslock', 'scroll_lock', 'print_screen', 'pause', 'comma', 'period', 'minus', 'equals',
    'leftbracket', 'rightbracket', 'backslash', 'semicolon', 'quote', 'slash',
    'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9', 'f10', 'f11', 'f12',
    'num0', 'num1', 'num2', 'num3', 'num4', 'num5', 'num6', 'num7', 'num8', 'num9',
    'keypad0', 'keypad1', 'keypad2', 'keypad3', 'keypad4', 'keypad5', 'keypad6', 'keypad7', 'keypad8', 'keypad9',
  ].concat('abcdefghijklmnopqrstuvwxyz'.split(''));

  const ANALOG_DPAD = [['0', 'None'], ['1', 'Left analog'], ['2', 'Right analog'], ['3', 'Left analog (forced)'], ['4', 'Right analog (forced)']];
  const DEVICE = [['0', 'None'], ['1', 'RetroPad'], ['2', 'Mouse'], ['3', 'Keyboard'], ['4', 'Lightgun'], ['5', 'RetroPad with analog'], ['6', 'Pointer']];
  const RETROPAD_ID = [['-1', 'Unmapped'], ['0', 'B'], ['1', 'Y'], ['2', 'Select'], ['3', 'Start'], ['4', 'Up'], ['5', 'Down'],
    ['6', 'Left'], ['7', 'Right'], ['8', 'A'], ['9', 'X'], ['10', 'L'], ['11', 'R'], ['12', 'L2'], ['13', 'R2'], ['14', 'L3'],
    ['15', 'R3'], ['16', 'Left stick X+'], ['17', 'Left stick X-'], ['18', 'Left stick Y+'], ['19', 'Left stick Y-'],
    ['20', 'Right stick X+'], ['21', 'Right stick X-'], ['22', 'Right stick Y+'], ['23', 'Right stick Y-']];

  /* ------------------------------------------------------------ categories */
  const CATEGORY_ORDER = ['Device', 'Preset', 'Drivers', 'Video', 'Shaders', 'Audio', 'Input', 'Hotkeys', 'On-screen overlay',
    'Latency & throttle', 'Configuration', 'Core', 'Saving', 'Menu', 'Menu visibility', 'On-screen display', 'Playlists',
    'Paths', 'Network', 'Achievements', 'Recording & streaming', 'AI Service', 'Logging', 'System & services',
    'Binds', 'Labels', 'Parameters & textures', 'Other'];

  const CONFIG_RULES = [
    [/^input_player(\d+)_/, (m) => 'Port ' + m[1]],
    [/^input_.*_p(\d+)$/, (m) => 'Port ' + m[1]],
    [/_driver$/, 'Drivers'],
    [/(_directory|_dir)$/, 'Paths'],
    [/^(libretro_info_path|content_database_path|cheat_database_path|bundle_assets_)/, 'Paths'],
    [/^(input_overlay|input_osk_overlay|overlay_|osk_overlay)/, 'On-screen overlay'],
    [/^input_/, 'Input'], // hotkeys are split out in categorize()
    [/^(video_shader_|shader_|auto_shaders_)/, 'Shaders'],
    [/^(video_font_|video_msg_|video_message_|notification_|fps_|framecount_|memory_show|memory_update|statistics_show|menu_enable_widgets|menu_widget_)/, 'On-screen display'],
    [/^(video_record_|video_stream_|video_gpu_record|video_post_filter_record|streaming_|recording_|youtube_|twitch_|facebook_)/, 'Recording & streaming'],
    [/^(run_ahead_|preemptive_frames|rewind_|fastforward_|slowmotion_|frame_time_counter)/, 'Latency & throttle'],
    [/^(video_|crt_|vrr_|aspect_ratio|custom_viewport|screen_orientation|suspend_screensaver)/, 'Video'],
    [/^(audio_|microphone_)/, 'Audio'],
    [/^(savestate|savefile|save_file|autosave|sort_save|sort_screenshots|block_sram|savefiles_in|savestates_in|screenshots_in|systemfiles_in|replay_)/, 'Saving'],
    [/^(content_show_|menu_show_|quick_menu_show_|settings_show_|kiosk_)/, 'Menu visibility'],
    [/^cheevos_/, 'Achievements'],
    [/^(netplay_|network_|stdin_cmd)/, 'Network'],
    [/^(playlist_|content_history|content_favorites|history_list|scan_|content_runtime|content_.*_history_size)/, 'Playlists'],
    [/^ai_service_/, 'AI Service'],
    [/^(log_|libretro_log_level|frontend_log_level|perfcnt_)/, 'Logging'],
    [/^(core_|libretro_|check_firmware|load_dummy|always_reload|driver_switch|apply_cheats|cheat_)/, 'Core'],
    [/^(menu_|xmb_|ozone_|rgui_|materialui_|ui_|desktop_menu|pause_nonactive|show_hidden_files|use_last_start|quit_on_close|filter_by_)/, 'Menu'],
    [/^(user_language|accessibility_|discord_|steam_|cloud_sync_|webdav_|gamemode_|sustained_performance|camera_|location_|bluetooth_|wifi_|led_|midi_|vibrate_|enable_device_vibration)/, 'System & services'],
  ];

  const BIND_SUFFIX_RE = /(_btn|_axis|_mbtn)$/;

  function categorizeConfig(key) {
    if (key.startsWith('input_') && !/^input_player\d+_/.test(key)) {
      const base = key.slice(6).replace(BIND_SUFFIX_RE, '');
      if (HOTKEYS[base]) return 'Hotkeys';
    }
    for (const [re, cat] of CONFIG_RULES) {
      const m = re.exec(key);
      if (m) return typeof cat === 'function' ? cat(m) : cat;
    }
    return 'Other';
  }

  function categorize(key, kind) {
    switch (kind) {
      case 'shader': {
        if (SHADER_TOP[key]) return 'Preset';
        const m = /^(.*?)(\d+)$/.exec(key);
        if (m && SHADER_PASS[m[1]]) return 'Pass ' + m[2];
        return 'Parameters & textures';
      }
      case 'core-options':
      case 'game-options': {
        const m = /^([A-Za-z0-9]+)[_-]/.exec(key);
        return m ? m[1] : 'Other';
      }
      case 'autoconfig':
        if (/_label$/.test(key)) return 'Labels';
        if (BIND_SUFFIX_RE.test(key)) return 'Binds';
        return 'Device';
      case 'cheat': {
        const m = /^cheat(\d+)_/.exec(key);
        return m ? 'Cheat ' + m[1] : 'Preset';
      }
      case 'overlay': {
        const m = /^overlay(\d+)_/.exec(key);
        return m ? 'Overlay ' + m[1] : 'Preset';
      }
      default:
        return categorizeConfig(key);
    }
  }

  // Sort key for categories: known order first, numbered groups ("Port 2") numerically, rest alphabetical.
  function categoryRank(cat) {
    const i = CATEGORY_ORDER.indexOf(cat);
    if (i !== -1) return [i, 0, cat];
    const m = /^(Port|Pass|Cheat|Overlay) (\d+)$/.exec(cat);
    if (m) {
      const anchor = m[1] === 'Port' ? CATEGORY_ORDER.indexOf('Hotkeys') + 0.5 : CATEGORY_ORDER.indexOf('Preset') + 0.5;
      return [anchor, Number(m[2]), cat];
    }
    return [CATEGORY_ORDER.length - 1.5, 0, cat.toLowerCase()];
  }
  function compareCategories(a, b) {
    const ra = categoryRank(a), rb = categoryRank(b);
    return ra[0] - rb[0] || ra[1] - rb[1] || (ra[2] < rb[2] ? -1 : ra[2] > rb[2] ? 1 : 0);
  }

  /* ------------------------------------------------------------ describe */
  function humanize(key) {
    const s = key.replace(/[_-]+/g, ' ').trim();
    return s ? s.charAt(0).toUpperCase() + s.slice(1) : key;
  }

  function isPathKey(key) {
    const k = K[key];
    if (k) return k.type === 'dir' || k.type === 'path';
    return /(_directory|_dir|_path)$/.test(key);
  }

  function inferType(key, value, kind) {
    if (value === 'true' || value === 'false') return 'bool';
    if (/(_directory|_dir)$/.test(key)) return 'dir';
    if (/_path$/.test(key)) return 'path';
    if (/(password|_token|stream_key)$/.test(key)) return 'secret';
    if (kind === 'core-options' || kind === 'game-options') return 'string';
    if (/^-?\d+$/.test(value)) return 'int';
    if (/^-?\d*\.\d+$/.test(value)) return 'float';
    return 'string';
  }

  const TOGGLE_PAIRS = [['enabled', 'disabled'], ['Enabled', 'Disabled'], ['ON', 'OFF'], ['on', 'off'], ['On', 'Off'], ['yes', 'no']];

  function describeSpecial(key, value, kind) {
    let m;
    if (kind === 'shader') {
      if (SHADER_TOP[key]) { const t = SHADER_TOP[key]; return { type: t[0], label: t[1], desc: t[2] }; }
      m = /^(.*?)(\d+)$/.exec(key);
      if (m && SHADER_PASS[m[1]]) {
        const p = SHADER_PASS[m[1]];
        return { type: p[0], label: p[1], desc: '', options: p[2] ? p[2].map((o) => [o, o]) : undefined };
      }
      if (/_wrap_mode$/.test(key)) return { type: 'enum', label: humanize(key), desc: '', options: WRAP.map((o) => [o, o]) };
      return null;
    }
    if (kind === 'core-options' || kind === 'game-options') {
      for (const pair of TOGGLE_PAIRS) {
        if (pair.includes(value)) return { type: 'enum', label: humanize(key), desc: '', options: pair.map((o) => [o, o]) };
      }
      return null;
    }
    if (kind === 'remap') {
      m = /^input_player(\d+)_(btn|stk)_(.+)$/.exec(key);
      if (m) {
        return {
          type: 'enum', options: RETROPAD_ID,
          label: (m[2] === 'btn' ? 'Button ' : 'Stick ') + m[3].replace(/_/g, ' ').toUpperCase() + ' sends',
          desc: 'Which RetroPad input the core receives when this is pressed.',
        };
      }
      m = /^input_player(\d+)_key_(.+)$/.exec(key);
      if (m) return { type: 'int', label: 'Button ' + m[2].toUpperCase() + ' sends key', desc: 'Keyboard key code sent to the core. 0 = none.' };
    }
    if (kind === 'autoconfig') {
      m = /^input_(.+?)(_btn|_axis)$/.exec(key);
      if (m) {
        const s = BIND_SUFFIX[m[2]];
        return { type: 'bind', label: (BIND_NAMES[m[1]] || HOTKEYS[m[1]] || humanize(m[1])) + ' — ' + s[0], desc: s[1] };
      }
    }
    m = /^input_player(\d+)_(.+?)(_btn|_axis|_mbtn)?$/.exec(key);
    if (m) {
      if (m[2] === 'analog_dpad_mode' && !m[3]) {
        return { type: 'enum', label: 'Analog to digital', desc: 'Let an analog stick act as the D-pad.', options: ANALOG_DPAD };
      }
      if ((m[2] === 'joypad_index' || m[2] === 'mouse_index') && !m[3]) {
        return { type: 'int', label: humanize(m[2]), desc: 'Which physical device this port uses.' };
      }
      if (BIND_NAMES[m[2]]) {
        const s = BIND_SUFFIX[m[3] || ''];
        return { type: 'bind', label: BIND_NAMES[m[2]] + ' — ' + s[0], desc: s[1], keyboard: !m[3] };
      }
      return null;
    }
    m = /^input_libretro_device_p(\d+)$/.exec(key);
    if (m) return { type: 'enum', label: 'Device type', desc: 'Larger numbers are core-specific device subtypes.', options: DEVICE };
    m = /^input_remap_port_p(\d+)$/.exec(key);
    if (m) return { type: 'int', label: 'Mapped port', desc: 'Which core port this physical port drives.' };
    if (key.startsWith('input_')) {
      const sm = BIND_SUFFIX_RE.exec(key);
      const base = key.slice(6).replace(BIND_SUFFIX_RE, '');
      if (HOTKEYS[base]) {
        const s = BIND_SUFFIX[sm ? sm[1] : ''];
        return { type: 'bind', label: HOTKEYS[base] + ' — ' + s[0], desc: s[1], keyboard: !sm };
      }
    }
    return null;
  }

  /* Returns everything the UI needs to render a setting:
   * { cat, type, label, desc, options, min, max, step, known } */
  function describe(key, value, kind) {
    const isConfig = !kind || kind === 'main' || kind === 'core-override' || kind === 'content-override' || kind === 'other';
    const known = isConfig || kind === 'remap' ? K[key] : null;
    const special = known ? null : describeSpecial(key, value, kind);
    const base = known || special;
    const info = {
      key,
      cat: (known && known.cat) || categorize(key, kind),
      type: base ? base.type : inferType(key, value, kind),
      label: base ? base.label : humanize(key),
      desc: base ? base.desc || '' : '',
      options: base ? base.options : undefined,
      min: base ? base.min : undefined,
      max: base ? base.max : undefined,
      step: base ? base.step : undefined,
      keyboard: !!(base && base.keyboard),
      known: !!base,
    };
    // A bool-typed setting holding something else (or an unexpected value) degrades to free text.
    if (info.type === 'bool' && value !== undefined && value !== 'true' && value !== 'false') info.type = 'string';
    if (info.type === 'string' && (value === 'true' || value === 'false')) info.type = 'bool';
    return info;
  }

  RA.schema = {
    describe, categorize, compareCategories, humanize, isPathKey,
    knownKeys: () => Object.keys(K),
    keyNames: KEY_NAMES,
  };
})();
