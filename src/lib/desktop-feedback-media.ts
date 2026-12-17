import { BlobSource, EncodedPacketSink, Input, MP4 } from 'mediabunny';
import sharp from 'sharp';

const extensions = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
} as const;

type MediaType = keyof typeof extensions;
const maxRecordingSeconds = 15;

export function mediaType(bytes: Buffer): MediaType | undefined {
  if (bytes.length >= 20 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
      bytes.subarray(-12).equals(Buffer.from('0000000049454e44ae426082', 'hex'))) return 'image/png';
  if (bytes.length >= 8 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 &&
      bytes.at(-2) === 255 && bytes.at(-1) === 217) return 'image/jpeg';
  if (bytes.length >= 14 && /^GIF8[79]a$/.test(bytes.toString('ascii', 0, 6)) &&
      bytes.at(-1) === 0x3b) return 'image/gif';
  if (bytes.length >= 16 && bytes.toString('ascii', 4, 8) === 'ftyp') return 'video/mp4';
}

async function inspectVideo(file: File, signal: AbortSignal, voiceConsent: boolean) {
  const input = new Input({ source: new BlobSource(file), formats: [MP4] });
  const abort = () => input.dispose();
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    const tracks = await input.getTracks();
    const track = tracks.find(track => track.isVideoTrack());
    if (!track || await track.getCodec() !== 'avc') return null;
    const audio = tracks.find(track => track.isAudioTrack());
    if (tracks.length !== (audio ? 2 : 1)) return null;
    if (audio) {
      if (!voiceConsent) return 'voice-consent';
      if (await audio.getCodecParameterString() !== 'mp4a.40.2' ||
          await audio.getSampleRate() !== 48_000 || await audio.getNumberOfChannels() !== 1) return null;
      const packet = await new EncodedPacketSink(audio).getFirstPacket();
      const duration = await audio.computeDuration({ skipLiveWait: true });
      if (!packet?.data.byteLength || !Number.isFinite(duration) || duration <= 0) return null;
      if (duration > maxRecordingSeconds + 0.000001) return 'limit';
    }

    const config = await track.getDecoderConfig();
    const packet = await new EncodedPacketSink(track).getFirstPacket({ verifyKeyPackets: true });
    const duration = await track.computeDuration({ skipLiveWait: true });
    if (!config?.description?.byteLength || !packet?.data.byteLength || packet.type !== 'key' ||
        !Number.isFinite(duration) || duration <= 0) return null;
    if (await track.getCodedWidth() > 1280 || await track.getCodedHeight() > 720 ||
        await track.getDisplayWidth() > 1280 || await track.getDisplayHeight() > 720 ||
        duration > maxRecordingSeconds + 0.000001) return 'limit';
    return audio ? { file } : file;
  } finally {
    signal.removeEventListener('abort', abort);
    input.dispose();
  }
}

export async function feedbackMedia(bytes: Buffer<ArrayBuffer>, type: MediaType, name: string, signal: AbortSignal,
  voiceConsent = false) {
  if (mediaType(bytes) !== type) return null;
  const file = new File([bytes], name + '.' + extensions[type], { type });
  try {
    if (type === 'video/mp4') return await inspectVideo(file, signal, voiceConsent);
    const image = sharp(bytes, { failOn: 'warning', limitInputPixels: 16_777_216 }).timeout({ seconds: 4 });
    const { format, pages, delay, width, height, pageHeight } = await image.metadata();
    if ('image/' + format !== type || !width || !height) return null;
    if (type === 'image/gif') {
      if (width > 480 || (pageHeight ?? height) > 270 ||
          (delay ?? []).reduce((total, ms) => total + ms, 0) > maxRecordingSeconds * 1000) {
        return 'limit';
      }
      if (!pages || pages < 2 || delay?.length !== pages) return null;
    } else {
      await image.stats();
    }
    return file;
  } catch {
    return null;
  }
}
