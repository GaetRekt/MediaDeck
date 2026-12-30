// The two stream engines — hls.js (HLS: Piped's YouTube, Twitch, Kick, Jellyfin) and Shaka (Invidious's
// DASH) — built apart, into dist/players.js (rollup.config.js), and loaded by engines.ts at the first playback or preview.
// They were 1.15 MB of the 1.76 MB bundle, read by Steam at each of its starts even when no video is ever watched.
// @ts-ignore — the minified full build (alternate audio groups are needed by Piped's YouTube streams)
import HlsMin from 'hls.js/dist/hls.min.js';
// @ts-ignore — Shaka's DASH-only build, for Invidious (hls.js has no DASH)
import shakaDash from 'shaka-player/dist/shaka-player.dash-es2021.js';

export const Hls = HlsMin;
export const shaka = shakaDash;
