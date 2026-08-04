/**
 * Spike A / 3 — the control table and the pitch key.
 *
 * `specs/equiv.md` §5.4/§5.5 rest on two unverified claims: that some controls write more than
 * one value key (so `equiv` must resolve aliases *before* hashing), and that `.scale()` writes
 * `note`. Both are answered here, and one of them is answered the other way.
 *
 * Regenerates `control-aliases.json`, which is the alias table `equiv.ts` will consume. It is
 * derived behaviourally — call each registered control with a probe value and read back which
 * key lands on the hap — because the registry itself does not expose the mapping.
 */
import { writeFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { core } from './harness.ts';
import '@strudel/tonal';

const firstValue = (p: any) => p.queryArc(0, 1)[0]?.value;

/** Names exported from controls.mjs that are machinery, not controls. */
const NOT_A_CONTROL = new Set([
  'registerControl',
  'registerMultiControl',
  'getControlName',
  'isControlName',
  'createParam',
  'createParams',
  'controls',
]);

function buildAliasTable() {
  const canonical: Record<string, string> = {};
  const multiKey: Record<string, string[]> = {};
  const needsString: string[] = [];

  for (const name of Object.keys(core.controls).sort()) {
    if (NOT_A_CONTROL.has(name)) continue;
    const fn = (core.controls as any)[name];
    if (typeof fn !== 'function') continue;
    let value: any;
    try {
      value = firstValue(fn(1));
    } catch {
      needsString.push(name); // multi-controls like adsr("0.1:0.2") reject a bare number
      continue;
    }
    if (!value || typeof value !== 'object') continue;
    const keys = Object.keys(value);
    if (keys.length > 1) multiKey[name] = keys;
    else if (keys[0] && keys[0] !== name) canonical[name] = keys[0];
  }
  return { canonical, multiKey, needsString };
}

describe('equiv.md §5.4 — control aliases', () => {
  const { canonical, multiKey, needsString } = buildAliasTable();

  test('no single control writes more than one value key', () => {
    // §5.5 was written against the possibility that `lpf(x)` writes cutoff+resonance+lpenv.
    // It does not. Alias resolution is therefore a flat rename, not a fan-out.
    expect(multiKey).toEqual({});
  });

  test('the aliases the corpus actually uses resolve as expected', () => {
    expect(canonical).toMatchObject({
      lpf: 'cutoff',
      lp: 'cutoff',
      ctf: 'cutoff',
      hpf: 'hcutoff',
      hp: 'hcutoff',
      bpf: 'bandf',
      lpq: 'resonance',
      sound: 's',
      size: 'roomsize',
      sz: 'roomsize',
      legato: 'clip',
      dur: 'duration',
      vel: 'velocity',
      oct: 'octave',
      dec: 'decay',
      rel: 'release',
      sus: 'sustain',
      att: 'attack',
      delayt: 'delaytime',
      delayfb: 'delayfeedback',
    });
  });

  test('multi-controls reject a bare number and unpack a colon-packed string', () => {
    expect(needsString.sort()).toEqual(['ad', 'adsr', 'ar', 'as', 'control', 'ds', 'scrub', 'sysex']);
    // They are also shaped differently: called standalone they return a *function*, not a
    // pattern, so they only work as chained operators. Alias resolution for these is an
    // unpack, not a rename — §5.4 must handle both shapes.
    expect(typeof (core.controls as any).ad('0.1:0.2')).toBe('function');
    expect(firstValue(core.s('bd').ad('0.1:0.2'))).toEqual({ s: 'bd', attack: 0.1, decay: 0.2 });
  });

  test('the table is written out for equiv.ts to consume', () => {
    const table = { canonical, multiKey, needsString, strudelVersion: '1.2.6' };
    writeFileSync(new URL('./control-aliases.json', import.meta.url), JSON.stringify(table, null, 2) + '\n');
    expect(Object.keys(canonical).length).toBeGreaterThan(140);
  });
});

describe('equiv.md §3.5 dec. 3 — mini-notation colon expansion', () => {
  test('s("bd:3") writes s AND n; s("bd:3:0.8") writes s, n AND gain', () => {
    expect(firstValue(core.s('bd:3'))).toEqual({ s: 'bd', n: 3 });
    expect(firstValue(core.s('bd:3:0.8'))).toEqual({ s: 'bd', n: 3, gain: 0.8 });
  });

  test('so V14 holds: s("bd:3") and s("bd").n(3) are the same event', () => {
    expect(firstValue(core.s('bd:3'))).toEqual(firstValue(core.s('bd').n(3)));
  });

  test('and V15 holds once aliases are resolved', () => {
    expect(firstValue(core.s('bd').lpf(800))).toEqual({ s: 'bd', cutoff: 800 });
    expect(firstValue(core.s('bd').cutoff(800))).toEqual({ s: 'bd', cutoff: 800 });
  });
});

describe('equiv.md §5.6 / V34 — the pitch key', () => {
  test('.scale() writes `note`, not `n`', () => {
    const v = core.n('0 2 4').scale('C:major').queryArc(0, 1).map((h: any) => h.value);
    expect(v.every((x: any) => 'note' in x)).toBe(true);
    expect(v.some((x: any) => 'n' in x)).toBe(false);
  });

  test('BUT note values are not numbers — they are note-name strings', () => {
    // This is the finding that changes the spec: two patterns that sound identical produce
    // different hashable keys unless the normaliser converts note names to MIDI numbers.
    expect(core.note('c e g').queryArc(0, 1).map((h: any) => h.value.note)).toEqual(['c', 'e', 'g']);
    expect(core.n('0 2 4').scale('C:major').queryArc(0, 1).map((h: any) => h.value.note)).toEqual(['C3', 'E3', 'G3']);
    expect(core.note(60).queryArc(0, 1)[0].value.note).toBe(60);
  });

  test('forcing arithmetic reveals the numbers, and they agree', () => {
    const toMidi = (p: any) => p.add(core.note(0)).queryArc(0, 1).map((h: any) => h.value.note);
    expect(toMidi(core.note('c e g'))).toEqual([48, 52, 55]);
    expect(toMidi(core.n('0 2 4').scale('C:major'))).toEqual([48, 52, 55]);
    // …so V34 passes only *after* note-name normalisation. Without it, "c" !== "C3".
    expect(toMidi(core.note('c e g'))).toEqual(toMidi(core.n('0 2 4').scale('C:major')));
  });

  test('the note-name grammar the normaliser must cover', () => {
    const midi = (s: string) => core.note(s).add(core.note(0)).queryArc(0, 1)[0].value.note;
    expect(midi('c')).toBe(48); // bare name defaults to octave 3
    expect(midi('c3')).toBe(48);
    expect(midi('C3')).toBe(48); // case-insensitive
    expect(midi('c4')).toBe(60);
    expect(midi('cs3')).toBe(49); // three spellings of one pitch
    expect(midi('c#3')).toBe(49);
    expect(midi('db3')).toBe(49);
  });
});
