export type LinkSample = {
  roundTripSeconds: number | null;
  packetsReceived: number;
  packetsLost: number;
};

export type StatReport = {
  id?: string;
  type: string;
  kind?: string;
  mediaType?: string;
  state?: string;
  nominated?: boolean;
  selectedCandidatePairId?: string;
  currentRoundTripTime?: number;
  roundTripTime?: number;
  packetsReceived?: number;
  packetsLost?: number;
};

export function linkQualityLine(sample: LinkSample): string {
  return `${roundTripWords(sample.roundTripSeconds)} ${lossWords(sample.packetsReceived, sample.packetsLost)}`;
}

export function sampleFromStats(stats: { forEach(fn: (report: StatReport) => void): void }): LinkSample {
  const reports: StatReport[] = [];
  stats.forEach((report) => {
    if (report && typeof report.type === "string") reports.push(report);
  });

  let roundTripSeconds = selectedRoundTrip(reports);
  if (roundTripSeconds === null) roundTripSeconds = nominatedRoundTrip(reports);
  if (roundTripSeconds === null) roundTripSeconds = remoteAudioRoundTrip(reports);

  let packetsReceived = 0;
  let packetsLost = 0;
  for (const report of reports) {
    if (report.type !== "inbound-rtp" || !isAudio(report)) continue;
    packetsReceived += count(report.packetsReceived);
    packetsLost += count(report.packetsLost);
  }

  return { roundTripSeconds, packetsReceived, packetsLost };
}

function selectedRoundTrip(reports: StatReport[]): number | null {
  let selectedId = "";
  for (const report of reports) {
    if (report.type === "transport" && typeof report.selectedCandidatePairId === "string") {
      selectedId = report.selectedCandidatePairId;
    }
  }
  if (!selectedId) return null;
  for (const report of reports) {
    if (report.type === "candidate-pair" && report.id === selectedId) {
      return nonNegative(report.currentRoundTripTime);
    }
  }
  return null;
}

function nominatedRoundTrip(reports: StatReport[]): number | null {
  for (const report of reports) {
    if (report.type !== "candidate-pair" || report.state !== "succeeded" || report.nominated !== true) continue;
    const roundTrip = nonNegative(report.currentRoundTripTime);
    if (roundTrip !== null) return roundTrip;
  }
  return null;
}

function remoteAudioRoundTrip(reports: StatReport[]): number | null {
  for (const report of reports) {
    if (report.type !== "remote-inbound-rtp" || !isAudio(report)) continue;
    const roundTrip = nonNegative(report.roundTripTime);
    if (roundTrip !== null) return roundTrip;
  }
  return null;
}

function isAudio(report: StatReport): boolean {
  return report.kind === "audio" || report.mediaType === "audio";
}

function nonNegative(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
  return value;
}

function count(value: unknown): number {
  const number = nonNegative(value);
  if (number === null) return 0;
  return Math.floor(number);
}

function grouped(value: number): string {
  return String(Math.trunc(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function roundTripWords(seconds: number | null): string {
  const roundTrip = nonNegative(seconds);
  if (roundTrip === null) return "Round trip not measured yet.";
  const milliseconds = Math.round(roundTrip * 1000);
  if (milliseconds < 1000) {
    const unit = milliseconds === 1 ? "millisecond" : "milliseconds";
    return `Round trip ${grouped(milliseconds)} ${unit}.`;
  }
  return `Round trip ${(Math.round(roundTrip * 100) / 100).toFixed(2)} seconds.`;
}

function lossWords(received: number, lost: number): string {
  const got = count(received);
  const dropped = count(lost);
  const total = got + dropped;
  if (total === 0) return "No audio packets yet.";
  if (dropped === 0) return "No packets lost.";
  return `${grouped(dropped)} of ${grouped(total)} packets lost.`;
}
