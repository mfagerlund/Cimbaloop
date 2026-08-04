import { describe, expect, test } from 'vitest';
import { checkDeterminism, findDeniedNames, isDeniedName } from './signals.ts';

describe('the fast filter (security.md §8)', () => {
  test('catches every family in the table', () => {
    for (const n of [
      'mouseX', 'mousex', 'mouseY', 'mousey',
      'keyDown', 'whenKey', 'ref', 'timeline',
      'slider', 'sliderWithID', 'midin', 'gamepad', 'gamepad2', 'enableMotion',
      'accelerationX', 'accZ', 'gravityZ', 'gravX', 'orientationAlpha', 'oriG',
      'absOriB', 'absoluteOrientationZ', 'rotationX', 'rotG',
    ]) {
      expect(isDeniedName(n), n).toBe(true);
    }
  });

  test('the motion list is the package\'s real exports, so near-misses are NOT denied', () => {
    // `absOriBeta` reads plausible and does not exist; `@strudel/motion` spells it `absOriB`.
    // Under the old prefix stems both were denied, which is how the list hid its own guesswork.
    for (const n of ['absOriBeta', 'accelerate', 'gravity', 'orient']) {
      expect(isDeniedName(n), n).toBe(false);
    }
  });

  test('does NOT catch the stochastic operators — a different list, a different reason', () => {
    for (const n of ['rand', 'perlin', 'irand', 'degradeBy', 'sometimesBy', 'shuffle', 'scramble']) {
      expect(isDeniedName(n), n).toBe(false);
    }
  });

  test('the prefix families do not swallow legitimate names', () => {
    // ❗`rotate` is the one the corpus actually caught: hydra's *visual* rotation, denied by the
    // old `rot` stem (`learn/hydra.mdx#L14`). The others were the hazards that stem was already
    // known to threaten.
    for (const n of ['rotate', 'rotL', 'rotR', 'room', 'roomsize', 'root', 'orbit', 'octave', 'rolled']) {
      expect(isDeniedName(n), n).toBe(false);
    }
  });

  test('findDeniedNames reports the offenders, sorted and deduplicated', () => {
    expect(findDeniedNames(['s', 'mouseX', 'gain', 'ref', 'mouseX'])).toEqual(['mouseX', 'ref']);
    expect(findDeniedNames(['s', 'note', 'gain'])).toEqual([]);
  });

  test('and the filter is defeated in one line, which is why it is not the gate', () => {
    // `ref` is caught by name — but the pattern below never mentions it after transpilation of
    // a `slider()`, and an Opaque node can build the same thing under any local alias.
    const aliased = ['myLiveThing']; // const myLiveThing = ref(() => window.x)
    expect(findDeniedNames(aliased)).toEqual([]);
  });
});

describe('the behavioural gate', () => {
  test('a deterministic probe passes', async () => {
    const r = await checkDeterminism(() => 'same', { delayMs: 1 });
    expect(r.deterministic).toBe(true);
  });

  test('a live-state probe fails, and reports what differed', async () => {
    let mouse = 0;
    const r = await checkDeterminism(() => `x=${mouse++}`, { delayMs: 1 });
    expect(r.deterministic).toBe(false);
    expect(r.diff).toEqual({ first: 'x=0', second: 'x=1' });
  });

  test('a stochastic-but-deterministic probe PASSES — the P8 distinction', async () => {
    // Seeded randomness is a pure function of (t, seed): same State, same haps. It passes this
    // gate and it should. It is barred from removable layers by P8/O9, not by this test.
    const seeded = (t: number) => Math.sin(t * 12.9898) * 43758.5453 % 1;
    const r = await checkDeterminism(() => String(seeded(0.5)), { delayMs: 1 });
    expect(r.deterministic).toBe(true);
  });

  test('more probes cost more wall clock but catch slower state', async () => {
    let calls = 0;
    const r = await checkDeterminism(() => (++calls < 3 ? 'a' : 'b'), { delayMs: 1, probes: 4 });
    expect(r.deterministic).toBe(false);
    expect(calls).toBe(3);
  });
});
