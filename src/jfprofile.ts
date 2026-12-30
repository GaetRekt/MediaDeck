// The device profile MediaDeck gives Jellyfin's PlaybackInfo (apart from jellyfin.ts so that Node runs it as it is
// in the tests: nothing here imports Steam or Decky; codecs.ts reads only the browser's MediaSource).
import { jellyfinVideo } from './codecs';

// What this player takes, always through HLS: when « direct » is on (settings: jf_direct), the video codecs this
// console decodes (codecs.ts: H.264, HEVC, AV1, VP9) in fMP4 segments, so that the server passes the video as it is and
// only remuxes it — no conversion, no loss, no load on the server; audio it can play (AAC, MP3, Opus, FLAC, up to 5.1),
// else AAC. When it is off, H.264 and AAC in MPEG-TS. Text subtitles (SRT, ASS, SSA, VTT…) come apart, as
// WebVTT the player shows itself (subs.ts), so the video is not converted for them; only pictures (PGS, DVD, DVB) are
// still burnt into the picture.
const SUBS = ['srt', 'subrip', 'ass', 'ssa', 'vtt', 'webvtt', 'pgs', 'pgssub', 'dvdsub', 'dvbsub', 'sub', 'smi', 'ttml', 'mov_text', 'microdvd'];
export const BITMAP_SUBS = ['pgs', 'pgssub', 'dvdsub', 'dvbsub', 'sub'];
const H264_TS = { Container: 'ts', Type: 'Video', AudioCodec: 'aac', VideoCodec: 'h264', Context: 'Streaming', Protocol: 'hls', MaxAudioChannels: '2', MinSegments: 1, BreakOnNonKeyFrames: true };
// The audio is asked
// with the channels of the console's real output (`channels`, Steam's own AudioContext: 2 here), so that the server
// downmixes a 5.1 track itself — with its own algorithm (Jellyfin › Lecture › « Downmix stéréo », Dave750 or
// NightmodeDialogue: an administration setting of the server) — instead of Chromium, whose downmix leaves the dialogues
// faint. The video is passed as it is only up to the output's height (`maxHeight`, screen.ts): nothing is decoded by the
// graphics chip here, a 4K film is converted by the server instead of decoded by the processor at four times the cost.
export function profile(bitrate: number, direct = true, video: string[] = jellyfinVideo(), channels = 2, maxHeight = 1080) {
  const codecs = direct ? video : [];
  const ch = String(Math.max(1, Math.min(8, Math.round(Number(channels) || 2))));
  return {
  MaxStreamingBitrate: bitrate, MaxStaticBitrate: bitrate, MusicStreamingTranscodingBitrate: 192000,
  DirectPlayProfiles: [], ResponseProfiles: [], ContainerProfiles: [],
  // Only SDR video passes as it is — HDR10, HLG or Dolby Vision would show washed out, green or purple here; the
  // server converts it (with its tone mapping when it has it)
  CodecProfiles: [...codecs.map((Codec) => ({ Type: 'Video', Codec, Conditions: [{ Condition: 'EqualsAny', Property: 'VideoRangeType', Value: 'SDR', IsRequired: false },
      { Condition: 'LessThanEqual', Property: 'Height', Value: String(maxHeight), IsRequired: false }] })),
    { Type: 'VideoAudio', Conditions: [{ Condition: 'LessThanEqual', Property: 'AudioChannels', Value: ch, IsRequired: false }] }],
  TranscodingProfiles: [
    ...(codecs.length ? [{ Container: 'mp4', Type: 'Video', AudioCodec: 'aac,mp3,opus,flac', VideoCodec: codecs.join(','), Context: 'Streaming', Protocol: 'hls',
      MaxAudioChannels: ch, MinSegments: 1, BreakOnNonKeyFrames: true }] : []),
    { ...H264_TS, MaxAudioChannels: ch },
    // cast: Jellyfin apps send music too (« Lire sur » announces Audio): AAC in HLS, read by hls.js like the rest
    { Container: 'ts', Type: 'Audio', AudioCodec: 'aac', Context: 'Streaming', Protocol: 'hls', MaxAudioChannels: '2', MinSegments: 1, BreakOnNonKeyFrames: true }],
  SubtitleProfiles: [{ Format: 'vtt', Method: 'External' }, ...SUBS.filter((f) => BITMAP_SUBS.includes(f)).map((Format) => ({ Format, Method: 'Encode' }))],
  };
}
