/** Unambiguous alphabet: no 0/O, 1/I/L — codes get read aloud across a table. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 4;

export function randomRoomCode(): string {
  let code = '';
  const bytes = new Uint8Array(CODE_LENGTH);
  crypto.getRandomValues(bytes);
  for (const byte of bytes) code += ALPHABET[byte % ALPHABET.length];
  return code;
}

export function normalizeRoomCode(input: string): string {
  return input.trim().toUpperCase().replace(/[^A-Z2-9]/g, '');
}

/** Retries until the code is not in `taken` (active games only, so codes recycle). */
export function newRoomCode(taken: (code: string) => boolean): string {
  for (let i = 0; i < 1000; i++) {
    const code = randomRoomCode();
    if (!taken(code)) return code;
  }
  throw new Error('Could not allocate a room code — too many active games?');
}
