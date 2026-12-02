/**
 * IMAP "modified UTF-7" (RFC 3501 §5.1.3) for mailbox names.
 *
 * Servers that do not speak UTF8=ACCEPT send non-ASCII mailbox names encoded, e.g. "Köp" arrives as
 * "K&APY-p". The raw name must still be used in every IMAP command and API call; only what is shown
 * to the user is decoded, and names the user types (create/rename) are encoded before they are sent.
 */

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+,";

function decodeChunk(b64: string): string | null {
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of b64) {
    const idx = B64.indexOf(ch);
    if (idx < 0) return null;
    value = (value << 6) | idx;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >> bits) & 0xff);
    }
  }
  if (bytes.length % 2 !== 0) return null;
  const units: number[] = [];
  for (let i = 0; i < bytes.length; i += 2) units.push((bytes[i] << 8) | bytes[i + 1]);
  return String.fromCharCode(...units);
}

/** Decode a raw IMAP mailbox name for display. Invalid sequences are left as they are. */
export function decodeImapUtf7(name: string): string {
  if (!name.includes("&")) return name;
  return name.replace(/&([^-]*)-/g, (whole, chunk: string) => {
    if (chunk === "") return "&";
    return decodeChunk(chunk) ?? whole;
  });
}

function encodeChunk(text: string): string {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    bytes.push(unit >> 8, unit & 0xff);
  }
  let out = "";
  let bits = 0;
  let value = 0;
  for (const b of bytes) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 6) {
      bits -= 6;
      out += B64[(value >> bits) & 0x3f];
    }
  }
  if (bits > 0) out += B64[(value << (6 - bits)) & 0x3f];
  return out;
}

/** Encode a user-typed mailbox name (or one path segment) for IMAP. */
export function encodeImapUtf7(name: string): string {
  let out = "";
  let pending = "";
  const flush = () => {
    if (pending) {
      out += "&" + encodeChunk(pending) + "-";
      pending = "";
    }
  };
  for (const ch of name) {
    const code = ch.codePointAt(0)!;
    if (code >= 0x20 && code <= 0x7e) {
      flush();
      out += ch === "&" ? "&-" : ch;
    } else {
      pending += ch;
    }
  }
  flush();
  return out;
}
