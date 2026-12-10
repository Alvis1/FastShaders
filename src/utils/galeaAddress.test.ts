/**
 * The Galea node's address rule. `parseGaleaAddress` must agree with Rust's
 * `parse_device_ip` (src-tauri/src/galea.rs) — both are run over the SAME
 * vector file (src-tauri/tests/galea-addrs.json, the llm-urls.json pattern),
 * so neither side can drift alone. Rust is the gate; this mirror only lets
 * the IP field say "not a private address" before a start is sent.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { isGaleaAddress, parseGaleaAddress } from './galeaAddress';
import { GALEA_DEVICE_PORT } from './desktopIpc';

interface AddressCase {
  input: string;
  ok: boolean;
  why: string;
}

const VECTORS = fileURLToPath(new URL('../../src-tauri/tests/galea-addrs.json', import.meta.url));
const raw = readFileSync(VECTORS);
const { cases } = JSON.parse(raw.toString('utf8')) as { cases: AddressCase[] };

describe('the shared device-address vectors', () => {
  it('are there, plain ASCII, and hold both verdicts', () => {
    expect(cases.length).toBeGreaterThanOrEqual(80);
    expect(raw.every((b) => b < 0x80)).toBe(true);
    expect(cases.filter((c) => c.ok).length).toBeGreaterThanOrEqual(12);
    expect(cases.filter((c) => !c.ok).length).toBeGreaterThanOrEqual(60);
    for (const c of cases) {
      expect(typeof c.input).toBe('string');
      expect(typeof c.ok).toBe('boolean');
      expect(c.why.length).toBeGreaterThan(0);
    }
    expect(new Set(cases.map((c) => c.input)).size).toBe(cases.length);
  });

  it('isGaleaAddress is Rust parse_device_ip, row for row', () => {
    for (const c of cases) expect(isGaleaAddress(c.input), `${JSON.stringify(c.input)} (${c.why})`).toBe(c.ok);
  });

  it('name every class the rule exists for', () => {
    // The file is the spec of the boundary: if a class goes missing, the
    // parser on either side could start taking it unnoticed.
    const refused = new Set(cases.filter((c) => !c.ok).map((c) => c.input));
    for (const input of [
      '', '127.0.0.1', '8.8.8.8', '0.0.0.0', '255.255.255.255', '239.255.255.250', '172.15.255.255', '172.32.0.0',
      '010.0.0.1', '10.1', '167772161', '0x0a.0.0.1', '192.168.1.20:2390', ' 192.168.1.20', '192.168.1.20 ',
      '192.168.1.20.', '192.168.1.256', '::1', 'localhost', 'galea.local',
    ]) {
      expect(refused.has(input), JSON.stringify(input)).toBe(true);
    }
    const accepted = new Set(cases.filter((c) => c.ok).map((c) => c.input));
    for (const input of ['10.0.0.0', '10.255.255.255', '172.16.0.0', '172.31.255.255', '192.168.0.0', '192.168.255.255', '169.254.0.0', '169.254.255.255']) {
      expect(accepted.has(input), input).toBe(true);
    }
  });
});

describe('parseGaleaAddress', () => {
  it('returns the four octets of an accepted address, as written', () => {
    expect(parseGaleaAddress('192.168.1.20')).toEqual([192, 168, 1, 20]);
    expect(parseGaleaAddress('10.0.0.255')).toEqual([10, 0, 0, 255]);
    for (const c of cases.filter((x) => x.ok)) {
      expect(parseGaleaAddress(c.input)?.join('.'), c.input).toBe(c.input);
    }
  });

  it('accepts exactly the four private ranges, over every first and second octet', () => {
    for (let a = 0; a <= 255; a++) {
      for (let b = 0; b <= 255; b++) {
        const expected =
          a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
        if (isGaleaAddress(`${a}.${b}.1.2`) !== expected) {
          throw new Error(`${a}.${b}.1.2 should be ${expected ? 'accepted' : 'refused'}`);
        }
      }
    }
  });

  it('never throws on what is not a string, and refuses it', () => {
    for (const v of [undefined, null, 0, 3232235777, true, {}, [], ['10.0.0.1'], [10, 0, 0, 1], { toString: () => '10.0.0.1' }, { toString: 1 }, Symbol('10.0.0.1')]) {
      expect(() => parseGaleaAddress(v)).not.toThrow();
      expect(parseGaleaAddress(v)).toBeNull();
    }
  });

  it('is bounded: a very long text is refused on its length, before any split', () => {
    expect(isGaleaAddress('1.'.repeat(1_000_000))).toBe(false);
    expect(isGaleaAddress(`10.0.0.${'1'.repeat(100000)}`)).toBe(false);
  });

  it('the port is no part of the text: it is one fixed number', () => {
    expect(GALEA_DEVICE_PORT).toBe(2390);
    expect(isGaleaAddress(`192.168.1.20:${GALEA_DEVICE_PORT}`)).toBe(false);
  });
});
