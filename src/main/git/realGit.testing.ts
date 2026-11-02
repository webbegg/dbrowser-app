// Test helper: the timeout for suites that run real git.
/**
 * The per-test timeout for suites that run real git. Each case spawns 10 to
 * 20 git processes; at about 90ms a spawn on macOS one case takes 2 to 3s
 * alone, so the 5s default times out under the full suite's parallel load.
 */
export const REAL_GIT_TIMEOUT_MS = 30_000
