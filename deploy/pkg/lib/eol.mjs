// Deterministic EOL normalization for the node package payload.
//
// Text files are normalized to LF before size/sha256/payloadDigest are
// computed and before the ZIP is written, so a Windows checkout
// (core.autocrlf=true -> CRLF) and a Linux checkout (LF) produce identical
// package bytes. Binary files are preserved byte-for-byte.
//
// Detection is content-based, not extension-based: a file is treated as
// binary when it contains a NUL byte or is not valid UTF-8. This keeps the
// result independent of the platform and of checkout configuration.

const UTF8_DECODER = new TextDecoder('utf-8', { fatal: true });

/** True when the buffer must be treated as binary and left untouched. */
export function isBinaryBuffer(buffer) {
  if (buffer.includes(0)) return true;
  try {
    UTF8_DECODER.decode(buffer);
    return false;
  } catch {
    return true;
  }
}

/**
 * Normalize line endings (CRLF and lone CR -> LF) for UTF-8 text buffers.
 * Binary buffers are returned byte-identical.
 * @param {Buffer} buffer
 * @returns {{data: Buffer, kind: 'text'|'binary', changed: boolean, crlf: number, loneCr: number}}
 */
export function normalizePayloadBuffer(buffer) {
  if (isBinaryBuffer(buffer)) {
    return { data: buffer, kind: 'binary', changed: false, crlf: 0, loneCr: 0 };
  }
  let crlf = 0;
  let loneCr = 0;
  for (let i = 0; i < buffer.length; i += 1) {
    if (buffer[i] === 13) {
      if (i + 1 < buffer.length && buffer[i + 1] === 10) {
        crlf += 1;
        i += 1;
      } else {
        loneCr += 1;
      }
    }
  }
  if (crlf === 0 && loneCr === 0) {
    return { data: buffer, kind: 'text', changed: false, crlf: 0, loneCr: 0 };
  }
  const text = buffer.toString('utf8').replace(/\r\n?/g, '\n');
  const data = Buffer.from(text, 'utf8');
  return { data, kind: 'text', changed: !data.equals(buffer), crlf, loneCr };
}
