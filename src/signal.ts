export type Signal = {
  t: "offer" | "answer";
  sdp: string;
};

export function encodeSignal(signal: Signal): string {
  const bytes = new TextEncoder().encode(JSON.stringify(signal));
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return "MOON1." + btoa(binary);
}

export function decodeSignal(code: string): Signal {
  const trimmed = code.trim().replace(/\s+/g, "");
  if (!trimmed.startsWith("MOON1.")) {
    throw new Error("That code is not a Moon Call code.");
  }
  let binary = "";
  try {
    binary = atob(trimmed.slice("MOON1.".length));
  } catch {
    throw new Error("That code could not be read.");
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i) & 0xff;
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    throw new Error("That code could not be read.");
  }
  if (!parsed || typeof parsed !== "object") {
    throw new Error("That code could not be read.");
  }
  const record = parsed as { t?: unknown; sdp?: unknown };
  if ((record.t !== "offer" && record.t !== "answer") || typeof record.sdp !== "string") {
    throw new Error("That code could not be read.");
  }
  if (!record.sdp.includes("v=0")) {
    throw new Error("That code could not be read.");
  }
  return { t: record.t, sdp: record.sdp };
}
