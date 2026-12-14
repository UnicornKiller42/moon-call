import { sampleFromStats, type LinkSample } from "./quality.ts";
import { decodeSignal, encodeSignal, type Signal } from "./signal.ts";

const ICE: RTCConfiguration = {
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
};

export class MoonLink {
  private pc: RTCPeerConnection | null = null;
  private role: "idle" | "offerer" | "answerer" = "idle";
  private outbound: MediaStreamTrack[] = [];
  muted = false;
  onRemote: (stream: MediaStream | null) => void = () => {};
  onState: (state: RTCPeerConnectionState) => void = () => {};

  constructor(private readonly mic: () => Promise<MediaStream | null>) {}

  isOpen(): boolean {
    return this.pc !== null;
  }

  hasOutbound(): boolean {
    return this.outbound.length > 0;
  }

  async linkSample(): Promise<LinkSample | null> {
    const pc = this.pc;
    if (!pc || pc.connectionState !== "connected") return null;
    return sampleFromStats(await pc.getStats());
  }

  async createOffer(): Promise<string> {
    this.resetPc();
    const pc = this.makePc();
    await this.attachMic(pc);
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await waitForIce(pc);
    this.role = "offerer";
    return encodeSignal({ t: "offer", sdp: localSdp(pc) });
  }

  async apply(code: string): Promise<string | null> {
    const signal = decodeSignal(code);
    if (signal.t === "offer") return this.answer(signal);
    await this.accept(signal);
    return null;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    for (const track of this.outbound) track.enabled = !muted;
  }

  hangup(): void {
    this.muted = false;
    this.resetPc();
    this.onState("closed");
  }

  private async answer(signal: Signal): Promise<string> {
    this.resetPc();
    const pc = this.makePc();
    await this.attachMic(pc);
    await pc.setRemoteDescription({ type: "offer", sdp: signal.sdp });
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await waitForIce(pc);
    this.role = "answerer";
    return encodeSignal({ t: "answer", sdp: localSdp(pc) });
  }

  private async accept(signal: Signal): Promise<void> {
    if (!this.pc || this.role !== "offerer") {
      throw new Error("Create an offer before applying a reply.");
    }
    await this.pc.setRemoteDescription({ type: "answer", sdp: signal.sdp });
  }

  private async attachMic(pc: RTCPeerConnection): Promise<void> {
    this.stopOutbound();
    const stream = await this.mic();
    if (!stream) {
      pc.addTransceiver("audio", { direction: "recvonly" });
      return;
    }
    for (const track of stream.getAudioTracks()) {
      const clone = track.clone();
      clone.enabled = !this.muted;
      this.outbound.push(clone);
      pc.addTrack(clone, new MediaStream([clone]));
    }
  }

  private makePc(): RTCPeerConnection {
    const pc = new RTCPeerConnection(ICE);
    this.pc = pc;
    pc.ontrack = (event) => {
      const [first] = event.streams;
      this.onRemote(first ?? new MediaStream([event.track]));
    };
    pc.onconnectionstatechange = () => {
      if (this.pc !== pc) return;
      this.onState(pc.connectionState);
    };
    return pc;
  }

  private stopOutbound(): void {
    for (const track of this.outbound) track.stop();
    this.outbound = [];
  }

  private resetPc(): void {
    this.stopOutbound();
    if (this.pc) {
      this.pc.ontrack = null;
      this.pc.close();
      this.pc = null;
    }
    this.role = "idle";
    this.onRemote(null);
  }
}

function localSdp(pc: RTCPeerConnection): string {
  const sdp = pc.localDescription?.sdp;
  if (!sdp) throw new Error("The session description was empty.");
  return sdp;
}

function waitForIce(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const timer = window.setTimeout(finish, 2500);
    function finish(): void {
      window.clearTimeout(timer);
      pc.removeEventListener("icegatheringstatechange", onChange);
      resolve();
    }
    function onChange(): void {
      if (pc.iceGatheringState === "complete") finish();
    }
    pc.addEventListener("icegatheringstatechange", onChange);
  });
}
