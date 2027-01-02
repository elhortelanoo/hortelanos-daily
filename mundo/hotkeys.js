// Los atajos de RetroArch, todos cerrados. La web solo usa órdenes por código (guardar, cargar, pausar…): un
// atajo abierto dejaría al jugador guardar y cargar estados, rebobinar o abrir el menú del emulador.
// Nostalgist ya anula la mayoría del teclado, pero no el menú (F1 de fábrica).

export const HOTKEYS = Object.freeze([
  'enable_hotkey', 'menu_toggle', 'desktop_menu_toggle', 'exit_emulator', 'close_content', 'reset', 'osk_toggle',
  'save_state', 'load_state', 'state_slot_increase', 'state_slot_decrease',
  'rewind', 'frame_advance', 'pause_toggle', 'toggle_fast_forward', 'hold_fast_forward', 'toggle_slowmotion',
  'hold_slowmotion', 'runahead_toggle', 'preempt_toggle', 'vrr_runloop_toggle',
  'play_replay', 'record_replay', 'halt_replay', 'replay_slot_increase', 'replay_slot_decrease',
  'save_replay_checkpoint', 'prev_replay_checkpoint', 'next_replay_checkpoint',
  'cheat_toggle', 'cheat_index_plus', 'cheat_index_minus',
  'netplay_ping_toggle', 'netplay_host_toggle', 'netplay_game_watch', 'netplay_player_chat', 'netplay_fade_chat_toggle',
  'screenshot', 'recording_toggle', 'streaming_toggle', 'send_debug_info', 'ai_service', 'toggle_statistics',
  'fps_toggle', 'shader_toggle', 'shader_hold', 'shader_next', 'shader_prev', 'overlay_next',
  'disk_eject_toggle', 'disk_next', 'disk_prev', 'turbo_fire_toggle', 'grab_mouse_toggle', 'game_focus_toggle',
  'toggle_fullscreen', 'audio_mute', 'volume_up', 'volume_down',
]);

/** Teclado, botón de mando, eje y ratón de cada uno, más los combos de mando. */
export const HOTKEY_CONFIG = Object.freeze({
  ...Object.fromEntries(HOTKEYS.flatMap((name) => ['', '_btn', '_axis', '_mbtn'].map((kind) => [`input_${name}${kind}`, 'nul']))),
  input_menu_toggle_gamepad_combo: 0,
  input_quit_gamepad_combo: 0,
});
