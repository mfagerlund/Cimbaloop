/**
 * `emitMini` is the one place a `MiniTree` becomes text, and the text is what krill parses — so a
 * bracket it omits is a pattern nobody asked for, arriving with no error.
 *
 * The nesting cases are the whole point. A tree is unambiguous; the string is not, and the two
 * constructs with no delimiters of their own — a sequence and a `|` choice — merge into whatever
 * encloses them unless they are bracketed. `seq(a, seq(b, c), d)` emitted `a b c d` for months:
 * four slots where the tree says three, every onset after the nested pair displaced, and the only
 * reason it never surfaced is that nothing built a nested sequence until per-step microtiming did.
 */
import { describe, expect, test } from 'vitest';
import { alt, choice, elongate, mfast, mstack, num, poly, rest, seq, step } from './build.ts';
import { emitMini } from './eval.ts';

describe('nesting', () => {
  test('❗a sequence inside a sequence is one slot, not several', () => {
    expect(emitMini(seq(step('bd'), seq(step('sd'), step('hh')), step('cp')))).toBe('bd [sd hh] cp');
  });

  test('the microtiming shape that found it', () => {
    // "place this step's hit a quarter of the way into its own slot": rest for 1, sound for 3.
    const late = seq(elongate(rest(), 1), elongate(step('sd'), 3));
    expect(emitMini(seq(step('bd'), late, step('bd'), step('sd')))).toBe('bd [~@1 sd@3] bd sd');
  });

  test('a choice is infix, so it binds across an un-bracketed sequence', () => {
    expect(emitMini(seq(step('bd'), choice(step('sd'), step('cp'))))).toBe('bd [sd|cp]');
    expect(emitMini(choice(seq(step('bd'), step('sd')), step('cp')))).toBe('[bd sd]|cp');
  });

  test('an alternation takes sequences as its slots too', () => {
    expect(emitMini(alt(seq(step('bd'), step('sd')), step('cp')))).toBe('<[bd sd] cp>');
  });
});

describe('what already delimits itself is not bracketed again', () => {
  test('alt, stack and poly inside a sequence', () => {
    expect(emitMini(seq(step('bd'), alt(step('sd'), step('cp'))))).toBe('bd <sd cp>');
    expect(emitMini(seq(step('bd'), mstack(step('sd'), step('cp'))))).toBe('bd [sd, cp]');
    expect(emitMini(seq(step('bd'), poly([step('sd')], 4)))).toBe('bd {sd}%4');
  });

  test('a stack branch may be a bare sequence — the comma is the delimiter', () => {
    expect(emitMini(mstack(seq(step('bd'), step('sd')), step('hh')))).toBe('[bd sd, hh]');
    expect(emitMini(poly([seq(step('bd'), step('sd'))], 8))).toBe('{bd sd}%8');
  });

  test('a suffix operator groups its own child', () => {
    expect(emitMini(seq(mfast(step('bd'), num(3)), step('sd')))).toBe('bd*3 sd');
    expect(emitMini(seq(mfast(seq(step('bd'), step('sd')), num(2))))).toBe('[bd sd]*2');
    expect(emitMini(elongate(mfast(step('hh'), num(3)), 2))).toBe('[hh*3]@2');
  });
});
