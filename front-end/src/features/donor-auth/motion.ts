import type { Transition } from "motion/react";

/**
 * The one spring behind the sign-in screen's Staff / Donor switch: the two halves of the page
 * trading places, the form turning over, the tab pill sliding. A little overshoot, no wobble.
 * `visualDuration` is how long it looks like it takes; the spring settles just after.
 */
export const FLIP_SPRING: Transition = { type: "spring", visualDuration: 0.62, bounce: 0.22 };

/** For people who asked their system for less motion: the same change, without the travel. */
export const NO_MOTION: Transition = { duration: 0 };
