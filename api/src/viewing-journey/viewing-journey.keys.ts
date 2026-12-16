/**
 * The two names the rest of the system knows the after-viewing journey by. A file with no imports, so the
 * follow-up ring can read them without pulling in the journey's rules.
 */

/** The switch on the Notification Center page (notification-gate/registry.ts). Starts Off. */
export const JOURNEY_SWITCH = 'viewing_journey';

/** `seller_follow_ups.origin_type` of a journey step's ring; its `origin_id` is the step's id. */
export const JOURNEY_ORIGIN = 'journey_step';
