import { oneWaySeconds, roundTripSeconds } from "./physics.ts";

export function levelOf(analyser: AnalyserNode): number {
  const buf = new Uint8Array(analyser.fftSize);
  analyser.getByteTimeDomainData(buf);
  let sum = 0;
  for (let i = 0; i < buf.length; i++) {
    const sample = (buf[i] - 128) / 128;
    sum += sample * sample;
  }
  return Math.sqrt(sum / buf.length);
}

function tone(
  ctx: AudioContext,
  dest: AudioNode,
  start: number,
  end: number,
  frequency: number | ((osc: OscillatorNode) => void),
  peak: number,
  type: OscillatorType,
): void {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  if (typeof frequency === "number") osc.frequency.setValueAtTime(frequency, start);
  else frequency(osc);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(peak, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, end);
  osc.connect(gain);
  gain.connect(dest);
  osc.start(start);
  osc.stop(end + 0.02);
}

export class Radio {
  readonly ctx: AudioContext;
  readonly hear: AnalyserNode;
  readonly localAnalyser: AnalyserNode;
  readonly remoteSpawn: AnalyserNode;
  readonly downlink: AnalyserNode;

  private readonly master: GainNode;
  private readonly soloDelay: DelayNode;
  private readonly callDelay: DelayNode;
  private readonly soloOut: GainNode;
  private readonly micGate: GainNode;
  private readonly dry: GainNode;
  private readonly wet: GainNode;
  private readonly band: BiquadFilterNode;
  private readonly noiseGain: GainNode;
  private readonly remoteGate: GainNode;
  private micSource: MediaStreamAudioSourceNode | null = null;
  private remoteSource: MediaStreamAudioSourceNode | null = null;
  private distanceKm: number;
  private filterOn = false;
  private soloOn = false;

  constructor(distanceKm: number) {
    this.distanceKm = distanceKm;
    this.ctx = new AudioContext();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.9;
    this.hear = this.ctx.createAnalyser();
    this.hear.fftSize = 1024;
    this.master.connect(this.hear);
    this.hear.connect(this.ctx.destination);

    this.soloDelay = this.ctx.createDelay(8);
    this.callDelay = this.ctx.createDelay(8);
    this.soloOut = this.ctx.createGain();
    this.soloOut.gain.value = 0;
    this.soloDelay.connect(this.soloOut);
    this.soloOut.connect(this.master);

    this.micGate = this.ctx.createGain();
    this.dry = this.ctx.createGain();
    this.wet = this.ctx.createGain();
    this.wet.gain.value = 0;
    this.band = this.ctx.createBiquadFilter();
    this.band.type = "bandpass";
    this.band.frequency.value = 1400;
    this.band.Q.value = 0.7;
    this.localAnalyser = this.ctx.createAnalyser();
    this.localAnalyser.fftSize = 1024;
    this.micGate.connect(this.localAnalyser);
    this.micGate.connect(this.dry);
    this.micGate.connect(this.band);
    this.dry.connect(this.soloDelay);
    this.band.connect(this.wet);
    this.wet.connect(this.soloDelay);

    const noise = this.ctx.createBufferSource();
    noise.buffer = this.makeNoise();
    noise.loop = true;
    const noiseBand = this.ctx.createBiquadFilter();
    noiseBand.type = "bandpass";
    noiseBand.frequency.value = 1800;
    noiseBand.Q.value = 0.55;
    this.noiseGain = this.ctx.createGain();
    this.noiseGain.gain.value = 0;
    noise.connect(noiseBand);
    noiseBand.connect(this.noiseGain);
    this.noiseGain.connect(this.soloDelay);
    noise.start();

    this.remoteSpawn = this.ctx.createAnalyser();
    this.remoteSpawn.fftSize = 1024;
    this.downlink = this.ctx.createAnalyser();
    this.downlink.fftSize = 1024;
    this.remoteGate = this.ctx.createGain();
    this.remoteGate.gain.value = 0;
    this.callDelay.connect(this.remoteGate);
    this.remoteGate.connect(this.downlink);
    this.downlink.connect(this.master);

    this.applyDistance();
  }

  async resume(): Promise<void> {
    if (this.ctx.state === "suspended") await this.ctx.resume();
  }

  setDistance(km: number): void {
    if (!Number.isFinite(km) || km <= 0) return;
    this.distanceKm = km;
    this.applyDistance();
  }

  setFilter(on: boolean): void {
    this.filterOn = on;
    this.syncGains();
  }

  setSolo(on: boolean): void {
    this.soloOn = on;
    this.syncGains();
  }

  setMicMuted(muted: boolean): void {
    this.micGate.gain.value = muted ? 0 : 1;
  }

  connectMic(stream: MediaStream): void {
    this.detachMic();
    this.micSource = this.ctx.createMediaStreamSource(stream);
    this.micSource.connect(this.micGate);
  }

  detachMic(): void {
    this.micSource?.disconnect();
    this.micSource = null;
  }

  connectRemote(stream: MediaStream): void {
    this.disconnectRemote();
    this.remoteSource = this.ctx.createMediaStreamSource(stream);
    this.remoteSource.connect(this.remoteSpawn);
    this.remoteSource.connect(this.callDelay);
    this.remoteGate.gain.value = 1;
  }

  disconnectRemote(): void {
    this.remoteSource?.disconnect();
    this.remoteSource = null;
    this.remoteGate.gain.value = 0;
  }

  playBeep(roundTrip: number): void {
    const delaySeconds = Math.max(0, Math.min(7.5, roundTrip));
    const now = this.ctx.currentTime;
    const side = this.ctx.createGain();
    side.gain.value = 0.85;
    side.connect(this.master);

    const echoDelay = this.ctx.createDelay(8);
    echoDelay.delayTime.value = delaySeconds;
    const echoGain = this.ctx.createGain();
    echoGain.gain.value = 1;
    echoDelay.connect(echoGain);
    echoGain.connect(this.master);

    this.chirp(side, now);
    this.chirp(echoDelay, now);

    window.setTimeout(() => {
      side.disconnect();
      echoDelay.disconnect();
      echoGain.disconnect();
    }, (delaySeconds + 2) * 1000);
  }

  private applyDistance(): void {
    this.soloDelay.delayTime.value = roundTripSeconds(this.distanceKm);
    this.callDelay.delayTime.value = oneWaySeconds(this.distanceKm);
  }

  private syncGains(): void {
    this.dry.gain.value = this.filterOn ? 0 : 1;
    this.wet.gain.value = this.filterOn ? 1 : 0;
    this.noiseGain.gain.value = this.filterOn && this.soloOn ? 0.02 : 0;
    this.soloOut.gain.value = this.soloOn ? 0.95 : 0;
  }

  private chirp(dest: AudioNode, when: number): void {
    tone(this.ctx, dest, when, when + 0.08, 880, 0.32, "sine");
    tone(this.ctx, dest, when + 0.12, when + 0.2, 880, 0.32, "sine");
    tone(this.ctx, dest, when + 0.24, when + 0.4, 660, 0.32, "sine");
    tone(this.ctx, dest, when + 0.46, when + 0.7, (osc) => {
      osc.frequency.setValueAtTime(480, when + 0.46);
      osc.frequency.exponentialRampToValueAtTime(2200, when + 0.68);
    }, 0.18, "sawtooth");
    tone(this.ctx, dest, when + 0.74, when + 0.9, 2525, 0.24, "sine");
  }

  private makeNoise(): AudioBuffer {
    const length = this.ctx.sampleRate * 2;
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) data[i] = Math.random() * 2 - 1;
    return buffer;
  }
}
