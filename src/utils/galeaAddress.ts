/**
 * The address the Galea node's IP field may hold: the TypeScript mirror of
 * `parse_device_ip` in src-tauri/src/galea.rs. A LEAF.
 *
 * Rust is the gate: it parses the text again and refuses anything this file
 * would refuse, so nothing here is a security boundary. The mirror exists so
 * the field can say "not a private address" as the user types instead of after
 * a failed start. Both halves run the same vectors
 * (src-tauri/tests/galea-addrs.json), as the model-server URL parser does with
 * llm-urls.json.
 *
 * The rule, spelled once on each side:
 * - exactly four decimal fields separated by single dots, nothing else — no
 *   space, sign, port, scheme, hex, exponent or trailing dot;
 * - each field 1–3 ASCII digits, 0…255, with no leading zero ("01" is refused:
 *   some parsers read it as octal, so two readers could disagree);
 * - PRIVATE ranges only: 10/8, 172.16/12, 192.168/16 and link-local
 *   169.254/16. Never loopback, never a public or multicast address.
 *
 * The port is not part of the text: it is fixed at 2390 in Rust.
 */

/** Four octets, or null when the text is not a private dotted quad. */
export function parseGaleaAddress(text: unknown): readonly [number, number, number, number] | null {
  if (typeof text !== 'string') return null;
  // 7 = "1.1.1.1", 15 = "255.255.255.255": a length gate before any split.
  if (text.length < 7 || text.length > 15) return null;
  const fields = text.split('.');
  if (fields.length !== 4) return null;
  const octets: number[] = [];
  for (const field of fields) {
    if (field.length < 1 || field.length > 3) return null;
    let value = 0;
    for (let i = 0; i < field.length; i++) {
      const c = field.charCodeAt(i);
      // ASCII digits by code unit: `\d` and Number() both take other scripts'
      // digits or forms ("١٢", "0x10", "1e2") this parser must refuse.
      if (c < 48 || c > 57) return null;
      value = value * 10 + (c - 48);
    }
    if (field.length > 1 && field.charCodeAt(0) === 48) return null;
    if (value > 255) return null;
    octets.push(value);
  }
  const [a, b] = octets;
  const isPrivate =
    a === 10 ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 169 && b === 254);
  if (!isPrivate) return null;
  return [octets[0], octets[1], octets[2], octets[3]];
}

/** Is this text an address the desktop app would connect to? */
export function isGaleaAddress(text: unknown): boolean {
  return parseGaleaAddress(text) !== null;
}
