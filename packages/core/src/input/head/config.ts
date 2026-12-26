// The numbers the head pointer reads. Every number lives in config/thresholds.ts with its range (R9,
// config-and-thresholds §2); this file only re-exports them. Nothing below is a visible string (R12).
export {
  DWELL_COOLDOWN_MS,
  DWELL_MS,
  HEAD_FPS_TARGET,
  HEAD_GAIN,
  MAGNET_RADIUS_PX,
  ONE_EURO_BETA,
  ONE_EURO_MIN_CUTOFF_HZ,
} from '../../config/thresholds';

/** The feature flag. The head pointer is opt-in and off until the visitor asks for it (accessibility §8E, 2.5.4). */
export const HEAD_POINTER_DEFAULT_ON = false;

export {
  HEAD_CALIBRATION_MAX_SPREAD,
  HEAD_CALIBRATION_SAMPLES,
  HEAD_GAIN_MAX,
  HEAD_GAIN_MIN,
  HEAD_LOST_FACE_MS,
  HEAD_MIN_FACE_WIDTH,
  HEAD_POSE_HALF_RANGE,
  HEAD_RING_STEPS_REDUCED,
  HEAD_TARGETS_MAX_AGE_MS,
  HEAD_VIDEO_HEIGHT,
  HEAD_VIDEO_WIDTH,
  MAGNET_HYSTERESIS_PX,
  ONE_EURO_D_CUTOFF_HZ,
} from '../../config/thresholds';
