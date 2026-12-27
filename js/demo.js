/* Sample RetroArch folder for the "Try the demo" button. Entirely made up. */
(function () {
  'use strict';
  const RA = (globalThis.RA = globalThis.RA || {});

  const lines = (obj) => Object.keys(obj).map((k) => k + ' = "' + obj[k] + '"').join('\n') + '\n';

  function portBinds(n) {
    const out = {};
    const keys = n === 1
      ? { a: 'x', b: 'z', x: 's', y: 'a', l: 'q', r: 'w', start: 'enter', select: 'rshift', up: 'up', down: 'down', left: 'left', right: 'right' }
      : {};
    const btn = { a: '1', b: '0', x: '3', y: '2', l: '4', r: '5', start: '7', select: '6', up: 'h0up', down: 'h0down', left: 'h0left', right: 'h0right', l3: '8', r3: '9' };
    const axis = { l2: '+2', r2: '+5', l_x_plus: '+0', l_x_minus: '-0', l_y_plus: '+1', l_y_minus: '-1', r_x_plus: '+3', r_x_minus: '-3', r_y_plus: '+4', r_y_minus: '-4' };
    const names = ['a', 'b', 'x', 'y', 'l', 'r', 'l2', 'r2', 'l3', 'r3', 'start', 'select', 'up', 'down', 'left', 'right', 'l_x_plus', 'l_x_minus', 'l_y_plus', 'l_y_minus', 'r_x_plus', 'r_x_minus', 'r_y_plus', 'r_y_minus'];
    for (const name of names) {
      const p = 'input_player' + n + '_' + name;
      out[p] = keys[name] || 'nul';
      out[p + '_btn'] = btn[name] || 'nul';
      out[p + '_axis'] = axis[name] || 'nul';
    }
    out['input_player' + n + '_joypad_index'] = String(n - 1);
    out['input_player' + n + '_analog_dpad_mode'] = n === 1 ? '1' : '0';
    out['input_libretro_device_p' + n] = '1';
    return out;
  }

  const MAIN = Object.assign({
    video_driver: 'vulkan', audio_driver: 'wasapi', input_driver: 'dinput', input_joypad_driver: 'xinput', menu_driver: 'ozone',
    video_fullscreen: 'true', video_windowed_fullscreen: 'true', video_fullscreen_x: '0', video_fullscreen_y: '0',
    video_refresh_rate: '59.940060', video_monitor_index: '0', video_vsync: 'true', video_swap_interval: '1',
    video_hard_sync: 'false', video_hard_sync_frames: '0', video_frame_delay: '0', video_frame_delay_auto: 'false',
    video_max_swapchain_images: '3', video_threaded: 'false', video_smooth: 'false', video_scale_integer: 'false',
    video_scale: '3.000000', aspect_ratio_index: '22', video_aspect_ratio: '-1.000000', video_aspect_ratio_auto: 'false',
    custom_viewport_width: '1280', custom_viewport_height: '960', custom_viewport_x: '320', custom_viewport_y: '60',
    video_rotation: '0', video_crop_overscan: 'true', video_shader_enable: 'true', auto_shaders_enable: 'true',
    video_shader_watch_files: 'false', video_shader_preset_save_reference_enable: 'true',
    video_font_enable: 'true', video_font_size: '32.000000', video_message_pos_x: '0.050000', video_message_pos_y: '0.050000',
    fps_show: 'false', framecount_show: 'false', statistics_show: 'false', menu_enable_widgets: 'true',
    audio_enable: 'true', audio_mute_enable: 'false', audio_volume: '0.000000', audio_sync: 'true', audio_latency: '64',
    audio_out_rate: '48000', audio_resampler: 'sinc', audio_resampler_quality: '3', audio_rate_control: 'true',
    audio_rate_control_delta: '0.005000', audio_max_timing_skew: '0.050000', audio_device: '', audio_dsp_plugin: '',
    audio_fastforward_mute: 'false',
    input_autodetect_enable: 'true', input_max_users: '4', input_menu_toggle_gamepad_combo: '2', input_quit_gamepad_combo: '0',
    input_axis_threshold: '0.500000', input_analog_deadzone: '0.000000', input_analog_sensitivity: '1.000000',
    input_remap_binds_enable: 'true', input_poll_type_behavior: '2', input_overlay_enable: 'false', input_overlay: '',
    input_overlay_opacity: '0.700000', all_users_control_menu: 'false', menu_swap_ok_cancel_buttons: 'false',
    input_enable_hotkey: 'nul', input_enable_hotkey_btn: '6', input_menu_toggle: 'f1', input_menu_toggle_btn: 'nul',
    input_exit_emulator: 'escape', input_toggle_fullscreen: 'f', input_save_state: 'f2', input_save_state_btn: '5',
    input_load_state: 'f4', input_load_state_btn: '4', input_state_slot_increase: 'f7', input_state_slot_decrease: 'f6',
    input_hold_fast_forward: 'l', input_toggle_fast_forward: 'space', input_rewind: 'r', input_pause_toggle: 'p',
    input_frame_advance: 'k', input_reset: 'h', input_screenshot: 'f8', input_audio_mute: 'f9', input_fps_toggle: 'f3',
    input_shader_next: 'm', input_shader_prev: 'n', input_volume_up: 'add', input_volume_down: 'subtract',
    run_ahead_enabled: 'false', run_ahead_frames: '1', run_ahead_secondary_instance: 'false',
    rewind_enable: 'false', rewind_granularity: '1', rewind_buffer_size: '20971520',
    fastforward_ratio: '0.000000', slowmotion_ratio: '3.000000',
    config_save_on_exit: 'true', auto_overrides_enable: 'true', auto_remaps_enable: 'true', game_specific_options: 'true',
    global_core_options: 'false', remap_save_on_exit: 'true',
    check_firmware_before_loading: 'false', load_dummy_on_core_shutdown: 'true', core_updater_auto_extract_archive: 'true',
    core_updater_buildbot_url: 'http://buildbot.libretro.com/nightly/windows/x86_64/latest/',
    savestate_auto_save: 'false', savestate_auto_load: 'false', savestate_auto_index: 'false', savestate_thumbnail_enable: 'true',
    state_slot: '0', autosave_interval: '0', block_sram_overwrite: 'false', sort_savefiles_enable: 'true',
    sort_savestates_enable: 'true', savefiles_in_content_dir: 'false', savestates_in_content_dir: 'false',
    menu_pause_libretro: 'true', menu_savestate_resume: 'true', pause_nonactive: 'true', menu_mouse_enable: 'true',
    menu_show_advanced_settings: 'true', menu_scale_factor: '1.000000', menu_wallpaper: '', menu_thumbnails: '3',
    menu_left_thumbnails: '1', menu_timedate_enable: 'true', menu_core_enable: 'true', quit_on_close_content: '0',
    ozone_menu_color_theme: '1', ozone_collapse_sidebar: 'false', xmb_menu_color_theme: '4', rgui_show_start_screen: 'false',
    content_show_settings: 'true', content_show_favorites: 'true', content_show_history: 'true', content_show_netplay: 'false',
    content_show_images: 'false', content_show_music: 'false', content_show_video: 'false', menu_show_online_updater: 'true',
    quick_menu_show_save_core_overrides: 'true', quick_menu_show_save_game_overrides: 'true', kiosk_mode_enable: 'false',
    history_list_enable: 'true', content_history_size: '200', playlist_sort_alphabetical: 'true', playlist_show_sublabels: 'true',
    content_runtime_log: 'true', scan_without_core_match: 'false',
    libretro_directory: ':\\cores', libretro_info_path: ':\\info', system_directory: 'C:\\RetroArch-Win64\\system',
    savefile_directory: 'C:\\RetroArch-Win64\\saves', savestate_directory: 'C:\\RetroArch-Win64\\states',
    screenshot_directory: 'C:\\RetroArch-Win64\\screenshots', assets_directory: ':\\assets', thumbnails_directory: ':\\thumbnails',
    playlist_directory: ':\\playlists', joypad_autoconfig_dir: ':\\autoconfig', input_remapping_directory: ':\\config\\remaps',
    video_shader_dir: ':\\shaders', video_filter_dir: ':\\filters\\video', audio_filter_dir: ':\\filters\\audio',
    overlay_directory: ':\\overlays', cheat_database_path: ':\\cheats', content_database_path: ':\\database\\rdb',
    rgui_browser_directory: 'D:\\Games\\ROMs', rgui_config_directory: ':\\config', core_assets_directory: ':\\downloads',
    cache_directory: '', log_dir: ':\\logs',
    netplay_nickname: 'Player', netplay_ip_port: '55435', netplay_public_announce: 'true', netplay_nat_traversal: 'true',
    network_cmd_enable: 'false', network_cmd_port: '55355', network_on_demand_thumbnails: 'true',
    cheevos_enable: 'true', cheevos_username: 'demo_user', cheevos_password: '', cheevos_token: 'DEMO0TOKEN0NOT0REAL',
    cheevos_hardcore_mode_enable: 'false', cheevos_richpresence_enable: 'true', cheevos_badges_enable: 'true',
    log_verbosity: 'false', log_to_file: 'false', libretro_log_level: '1', frontend_log_level: '1',
    user_language: '0', discord_allow: 'false', suspend_screensaver_enable: 'true',
  }, portBinds(1), portBinds(2), portBinds(3));

  const FILES = {
    'retroarch.cfg': lines(MAIN),

    'config/Snes9x/Snes9x.cfg': lines({
      video_shader_enable: 'true', video_smooth: 'false', aspect_ratio_index: '22', video_scale_integer: 'true',
      audio_latency: '48', run_ahead_enabled: 'true', run_ahead_frames: '1', input_overlay_enable: 'false',
    }),
    'config/Snes9x/Super Metroid (USA).cfg': lines({
      run_ahead_enabled: 'true', run_ahead_frames: '2', audio_latency: '48', video_scale_integer: 'true', rewind_enable: 'true',
    }),
    'config/Snes9x/Star Fox (USA).cfg': lines({
      run_ahead_enabled: 'false', video_scale_integer: 'false', aspect_ratio_index: '0',
    }),
    'config/Snes9x/Snes9x.opt': lines({
      snes9x_region: 'auto', snes9x_aspect: '4:3', snes9x_overscan: 'enabled', snes9x_hires_blend: 'disabled',
      snes9x_audio_interpolation: 'gaussian', snes9x_up_down_allowed: 'disabled', snes9x_overclock_superfx: '100%',
      snes9x_overclock_cycles: 'disabled', snes9x_reduce_sprite_flicker: 'disabled', snes9x_block_invalid_vram_access: 'enabled',
    }),
    'config/Snes9x/Star Fox (USA).opt': lines({
      snes9x_region: 'auto', snes9x_aspect: '4:3', snes9x_overscan: 'enabled', snes9x_hires_blend: 'disabled',
      snes9x_audio_interpolation: 'gaussian', snes9x_up_down_allowed: 'disabled', snes9x_overclock_superfx: '200%',
      snes9x_overclock_cycles: 'compatible', snes9x_reduce_sprite_flicker: 'enabled', snes9x_block_invalid_vram_access: 'enabled',
    }),
    'config/Snes9x/Snes9x.slangp': '#reference "../../shaders/shaders_slang/crt/crt-royale.slangp"\nmask_type = "1.000000"\nbeam_min_sigma = "0.020000"\n',

    'config/Genesis Plus GX/Genesis Plus GX.cfg': lines({
      video_shader_enable: 'true', video_smooth: 'false', aspect_ratio_index: '22', audio_latency: '64',
      input_player1_analog_dpad_mode: '1', video_crop_overscan: 'true',
    }),
    'config/Genesis Plus GX/Sonic The Hedgehog 2 (World).cfg': lines({
      run_ahead_enabled: 'true', run_ahead_frames: '1', video_shader_enable: 'true',
    }),
    'config/Genesis Plus GX/Genesis Plus GX.opt': lines({
      genesis_plus_gx_system_hw: 'auto', genesis_plus_gx_region_detect: 'auto', genesis_plus_gx_bram: 'per game',
      genesis_plus_gx_ym2612: 'mame (ym2612)', genesis_plus_gx_blargg_ntsc_filter: 'disabled', genesis_plus_gx_overscan: 'disabled',
      genesis_plus_gx_no_sprite_limit: 'disabled', genesis_plus_gx_audio_filter: 'low-pass', genesis_plus_gx_lowpass_range: '60',
    }),

    'config/mGBA/mGBA.cfg': lines({
      video_shader_enable: 'false', video_smooth: 'true', video_scale_integer: 'true', aspect_ratio_index: '22',
      audio_latency: '64', fastforward_ratio: '4.000000',
    }),
    'config/mGBA/Pokemon Emerald (USA).cfg': lines({
      fastforward_ratio: '8.000000', video_smooth: 'true', savestate_auto_save: 'true', savestate_auto_load: 'true',
    }),
    'config/mGBA/mGBA.opt': lines({
      mgba_solar_sensor_level: '0', mgba_allow_opposing_directions: 'no', mgba_gb_model: 'Autodetect', mgba_use_bios: 'ON',
      mgba_skip_bios: 'OFF', mgba_sgb_borders: 'ON', mgba_idle_optimization: 'Remove Known', mgba_frameskip: 'disabled',
      mgba_color_correction: 'OFF', mgba_interframe_blending: 'mix_smart',
    }),

    'config/Beetle PSX HW/Beetle PSX HW.cfg': lines({
      video_driver: 'vulkan', video_shader_enable: 'false', video_smooth: 'false', aspect_ratio_index: '22',
      audio_latency: '96', rewind_enable: 'false', run_ahead_enabled: 'false', system_directory: 'C:\\RetroArch-Win64\\system\\psx',
    }),
    'config/Beetle PSX HW/Beetle PSX HW.opt': lines({
      beetle_psx_hw_renderer: 'hardware_vk', beetle_psx_hw_internal_resolution: '4x', beetle_psx_hw_filter: 'nearest',
      beetle_psx_hw_pgxp_mode: 'memory only', beetle_psx_hw_pgxp_texture: 'enabled', beetle_psx_hw_dither_mode: 'internal resolution',
      beetle_psx_hw_widescreen_hack: 'disabled', beetle_psx_hw_cpu_freq_scale: '100%(native)', beetle_psx_hw_cd_fastload: '2x(native)',
      beetle_psx_hw_analog_toggle: 'enabled', beetle_psx_hw_skip_bios: 'disabled',
    }),

    'config/remaps/Snes9x/Snes9x.rmp': lines({
      input_libretro_device_p1: '1', input_libretro_device_p2: '1', input_player1_analog_dpad_mode: '1',
      input_player1_btn_a: '0', input_player1_btn_b: '8', input_player1_btn_x: '1', input_player1_btn_y: '9',
      input_remap_port_p1: '0', input_remap_port_p2: '1',
    }),
    'config/remaps/mGBA/Pokemon Emerald (USA).rmp': lines({
      input_libretro_device_p1: '1', input_player1_btn_l2: '10', input_player1_btn_r2: '11', input_remap_port_p1: '0',
    }),

    'config/global.slangp': [
      'shaders = "2"',
      'shader0 = "shaders_slang/crt/shaders/crt-easymode.slang"',
      'filter_linear0 = "false"', 'wrap_mode0 = "clamp_to_border"', 'mipmap_input0 = "false"', 'alias0 = ""',
      'float_framebuffer0 = "false"', 'srgb_framebuffer0 = "false"', 'scale_type_x0 = "viewport"', 'scale_x0 = "1.000000"',
      'scale_type_y0 = "viewport"', 'scale_y0 = "1.000000"',
      'shader1 = "shaders_slang/misc/image-adjustment.slang"',
      'filter_linear1 = "true"', 'wrap_mode1 = "clamp_to_border"', 'scale_type1 = "source"', 'scale1 = "1.000000"',
      'parameters = "SHARPNESS_H;SCANLINE_STRENGTH;MASK_STRENGTH;saturation"',
      'SHARPNESS_H = "0.500000"', 'SCANLINE_STRENGTH = "0.850000"', 'MASK_STRENGTH = "0.300000"', 'saturation = "1.100000"',
    ].join('\n') + '\n',
  };

  // A hand-written file with comments, loose formatting and a duplicate key, to show they survive edits.
  FILES['config/Mupen64Plus-Next/Mupen64Plus-Next.cfg'] = [
    '# N64 needs more headroom than the 16-bit cores',
    'audio_latency = 96',
    'video_smooth   =   "true"',
    '',
    '# analog stick tuning',
    'input_analog_deadzone = "0.150000"',
    'input_analog_sensitivity = "1.200000"',
    'audio_latency = "128"   # raised after crackling in Conker',
    '',
  ].join('\n');

  RA.demo = {
    files: () => Object.keys(FILES).map((path) => ({ path, text: FILES[path] })),
  };
})();
