// Every tunable number lives here (port of popcorn/config.py). Edit the defaults to tune the game.

function animalConfig(o) {
  return Object.assign({
    eat_radius: 70.0,
    steer_gain: 8.0,
    stop_dist: 6.0,
    stop_speed: 20.0,
    target_omega: 7.0,
    retarget_deadzone: 70.0,
    flip_threshold: 40.0,
    flip_duration: 0.18,
    pitch_gain: 0.35,
    pitch_max_deg: 12.0,
    pitch_tau: 0.12,
    squash_gain: 0.08,
    squash_tau: 0.10,
    gait_blend: [10.0, 60.0],
    bob_px: 4.0,
    idle_delay: 1.2,
    blink_interval: [2.0, 5.0],
    blink_duration: 0.12,
    eat_settle: 0.15,
    happy_duration: 0.75,
    hop_duration: 0.25,
    hop_height: 26.0,
    wander_speed_factor: 0.45,
    wander_pause: [1.0, 4.0],
    half_width: 140.0,
    top_clearance: 130.0,
    art_scale: 1.4,
  }, o);
}

export function mouseConfig() {
  return animalConfig({ max_speed: 460.0, max_accel: 1600.0, slow_radius: 220.0, stride: 34.0, mouth_dx: 86.0 });
}
export function pigeonConfig() {
  return animalConfig({ max_speed: 300.0, max_accel: 1100.0, slow_radius: 180.0, stride: 26.0, mouth_dx: 66.0,
    half_width: 120.0, top_clearance: 150.0, art_scale: 1.5 });
}
export function elephantConfig() {
  return animalConfig({ max_speed: 240.0, max_accel: 650.0, slow_radius: 280.0, stride: 64.0, mouth_dx: 178.0,
    eat_radius: 85.0, half_width: 210.0, top_clearance: 330.0, art_scale: 1.0, flip_duration: 0.45,
    flip_threshold: 30.0, pitch_max_deg: 5.0, squash_gain: 0.03, bob_px: 3.0, eat_settle: 0.25,
    happy_duration: 1.6, hop_height: 0.0, gait_blend: [8.0, 40.0], retarget_deadzone: 90.0, idle_delay: 1.5 });
}

export function makeConfig() {
  return {
    display: {
      logical_w: 1920, logical_h: 1080,
      fixed_dt: 1.0 / 120.0,
      max_frame_dt: 0.1,
      depth_near_y_scale: [0.80, 1.10],
      supersample: 2,
      outline_px: 3.0,
      outline_color: [0x4A, 0x34, 0x26],
    },
    input: { max_spawns_per_sec: 6, quit_word: "", calib_word: "cali" },
    food: {
      max_items: 20, play_margin: 120, min_y: 200, min_spacing: 140, min_animal_distance: 200,
      placement_tries: 30, pop_duration: 0.45, pop_hop_px: 40.0, fade_duration: 0.4, bites: 3,
      bite_scales: [1.0, 0.7, 0.4, 0.0], popcorn_size: 46.0, crumb_size: 40.0, banana_size: 74.0,
      wobble_amp: 0.02, letter_px: 160, letter_life: 1.0, letter_rise_px: 120.0, burst_particles: [8, 10],
    },
    camera: {
      index: 0, deviceId: "", width: 1280, height: 720, fps: 30, reopen_interval: 5.0,
      model_path: "assets/models/face_landmarker.task", num_faces: 4,
      min_detection_conf: 0.5, min_presence_conf: 0.5, min_tracking_conf: 0.5,
      preview_size: [320, 240],
    },
    face: { min_iod_frac: 0.025, switch_ratio: 1.35, switch_hold: 1.0, lost_timeout: 0.7 },
    gaze: {
      kx: 1.15, ky: 1.6, gh: 2.5, gv: 2.0, k_eye: 0.6, k_bs: 0.6, gy_offset: 0.35,
      k_pos_x: 1.0, k_pos_y: 0.6,
      yaw_sign: 1.0, pitch_sign: 1.0, look_h_sign: 1.0, look_v_sign: -1.0,
      blink_threshold: 0.5, lid_gap_min: 0.15,
      camera_hfov_deg: 65.0, viewer_iod_mm: 58.0, screen_mm: [344.0, 194.0], camera_y_offset: -0.02,
      distance_smooth: 0.3, head_gain: 1.0, drift_rate: 0.25, drift_max: 0.25,
      ridge_alpha: 0.05, calib_max_loo: 0.30, full_feature_min_samples: 9,
      euro_min_cutoff: 1.0, euro_beta: 0.02, euro_d_cutoff: 1.0,
      fixation_window: 0.22, fixation_dispersion: 0.10, fixation_min_samples: 3,
      snap_radius: 320.0, lost_timeout: 1.5,
      online_enabled: true, online_watch: 1.5, online_max_dist: 0.30, online_max_samples: 60,
      online_weight: 0.5, online_refit_every: 8,
      sim_rate_hz: 30.0,
    },
    calib: {
      inset: 0.15, use_edge_midpoints: false, target_duration: 2.2, collect_last: 1.2, min_samples: 8,
      grabber_px: 220.0, loom_from: 0.6, loom_to: 1.2, shrink_to: 0.5, loom_time: 0.8, ready_timeout: 8.0,
      // The browser needs longer than the Python app to load the model the first time (15 MB of WASM).
      ready_timeout_loading: 25.0,
    },
    audio: { master: 0.5 },
    voice: { enabled: true, volume: 0.9, pitch: 1.15, rate: 1.0, voiceURI: "", spoken: {} },
    perf: {
      enabled: true, degrade_ms: 12.5, recover_ms: 6.0, degrade_after: 3.0, recover_after: 20.0,
      camera_rate_low: 15.0,
    },
    robust: { max_errors: 50, error_window: 10.0, particle_pool: 400, max_letters: 12 },
    mouse: mouseConfig(),
    pigeon: pigeonConfig(),
    elephant: elephantConfig(),
  };
}
