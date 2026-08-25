/**
 * B3's resume code — the credential a person carries, `docs/CLAIM.md`.
 *
 * ❗**Most of this file is about transcription, because that is the failure being designed against.**
 * The code exists to be written on a slip, put in a pocket, and typed in on a different machine days
 * later by a thirteen-year-old. Every way that goes wrong — case, spaces, hyphens, a one that looked
 * like an ell — is a pupil losing their work, so each is a test rather than a hope.
 *
 * ❗**And the ones that must *not* be forgiven are here too**, because the dangerous half of a
 * forgiving parser is the part that accepts a mistyped code and derives a confident identity for
 * somebody else.
 */
import { describe, expect, it } from 'vitest';
import { RESUME_PATTERN, fromCode, heldResume, keepResume, newResumeSecret, toCode } from './resume.ts';

/** `localStorage`, as a map — the same double the other storage tests here use. */
function store(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
    key: (i: number) => [...map.keys()][i] ?? null,
    get length() {
      return map.size;
    },
  };
}

const ORIGIN = 'https://relay.example';

describe('the two spellings of one credential', () => {
  it('a minted secret is the shape the server checks for', () => {
    // Must agree with `actor.ts`'s `RESUME_SECRET`. `claim.test.ts` on the server pins the pair.
    for (let i = 0; i < 50; i++) expect(newResumeSecret()).toMatch(RESUME_PATTERN);
  });

  it('is sixteen characters in four groups, which is what makes it typable', () => {
    const code = toCode(newResumeSecret())!;
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/);
    expect(code.replace(/-/g, '')).toHaveLength(16);
  });

  it('round-trips, which is the only property the whole feature rests on', () => {
    // ❗Fifty, not one: the encoder shifts five bits at a time out of an eighty-bit integer, and the
    // arithmetic that goes wrong there goes wrong on *some* values — a leading zero group, a top
    // nibble that carries. One example proves the happy path and nothing else.
    for (let i = 0; i < 50; i++) {
      const secret = newResumeSecret();
      expect(fromCode(toCode(secret)!)).toBe(secret);
    }
  });

  it('the smallest and largest codes survive the trip', () => {
    // The two values a bignum codec loses: all zeroes (leading-zero truncation) and all ones (an
    // off-by-one in the width). Padding is what makes the first one work and it has no other test.
    expect(toCode('cr1.0000000000000000000000000000')).toBeNull(); // wrong width, refused first
    expect(toCode('cr1.00000000000000000000')).toBe('0000-0000-0000-0000');
    expect(fromCode('0000-0000-0000-0000')).toBe('cr1.00000000000000000000');
    expect(toCode('cr1.ffffffffffffffffffff')).toBe('ZZZZ-ZZZZ-ZZZZ-ZZZZ');
    expect(fromCode('ZZZZ-ZZZZ-ZZZZ-ZZZZ')).toBe('cr1.ffffffffffffffffffff');
  });

  it('refuses to encode anything that is not a resume secret', () => {
    for (const junk of ['', 'cr1.', 'cr1.0123456789abcdef012', 'cs1.0123456789abcdef0123456789abcdef']) {
      expect(toCode(junk)).toBeNull();
    }
  });
});

describe('what a person does when copying from paper', () => {
  const SECRET = 'cr1.7f3a91c40b28de56a1f2';
  const CODE = toCode(SECRET)!;

  it('lower case is the same code', () => {
    expect(fromCode(CODE.toLowerCase())).toBe(SECRET);
  });

  it('so are missing hyphens, extra spaces, and a dash typed as an em dash', () => {
    expect(fromCode(CODE.replace(/-/g, ''))).toBe(SECRET);
    expect(fromCode(`  ${CODE.replace(/-/g, ' ')}  `)).toBe(SECRET);
    expect(fromCode(CODE.replace(/-/g, '—'))).toBe(SECRET);
  });

  it('🛑 I and L read as one, and O reads as zero — the three that actually happen', () => {
    // ❗**Corrected rather than refused, and that is the whole reason for Crockford's alphabet.**
    // None of these four letters can appear in a real code, so reading one is unambiguous evidence
    // of a transcription slip and there is exactly one thing it could have been. Refusing here would
    // mean a lost song because a one was written with a serif.
    const bare = CODE.replace(/-/g, '');
    const mangled = bare.replace(/1/g, 'I').replace(/0/g, 'O');
    expect(fromCode(mangled)).toBe(SECRET);
    expect(fromCode(bare.replace(/1/g, 'l'))).toBe(SECRET);
  });

  it('but a wrong length or a letter outside the alphabet is refused', () => {
    // 🛑 The dangerous half. A parser that guessed here would hand somebody a confident identity
    // that is not theirs — silently, since every derived id is a perfectly well-formed actor.
    const bare = CODE.replace(/-/g, '');
    for (const bad of [bare.slice(1), `${bare}Z`, bare.replace(/^./, 'U'), '', null, 7, {}]) {
      expect(fromCode(bad)).toBeNull();
    }
  });

  it('a different code is a different secret', () => {
    // The control: the forgiveness above must not be so wide that two codes collapse into one.
    const other = toCode('cr1.7f3a91c40b28de56a1f3')!;
    expect(other).not.toBe(CODE);
    expect(fromCode(other)).not.toBe(SECRET);
  });
});

describe('holding one for a sitting', () => {
  it('is remembered and read back', () => {
    const s = store();
    const secret = newResumeSecret();
    expect(keepResume(ORIGIN, secret, s)).toBe(true);
    expect(heldResume(ORIGIN, s)).toBe(secret);
  });

  it('is keyed by origin, so a code is only offered to the server it belongs to', () => {
    const s = store();
    keepResume(ORIGIN, newResumeSecret(), s);
    expect(heldResume('https://other.example', s)).toBeNull();
  });

  it('null forgets it', () => {
    const s = store();
    keepResume(ORIGIN, newResumeSecret(), s);
    keepResume(ORIGIN, null, s);
    expect(heldResume(ORIGIN, s)).toBeNull();
  });

  it('refuses to store something that is not a resume secret, and says so', () => {
    // The caller needs the `false` to answer "that is not a code" rather than appearing to work.
    const s = store();
    expect(keepResume(ORIGIN, 'nonsense', s)).toBe(false);
    expect(heldResume(ORIGIN, s)).toBeNull();
  });

  it('a stored value of the wrong shape reads as absent rather than being offered', () => {
    // ❗Storage is writable by anything on this origin and outlives deployments. Offering junk to the
    // server fails all three credential shapes and refuses the whole handshake — so the browser would
    // be unable to connect at all, on account of a string it did not write.
    const s = store();
    s.setItem(`cimbaloop.resume.${ORIGIN}`, 'cs1.0123456789abcdef0123456789abcdef');
    expect(heldResume(ORIGIN, s)).toBeNull();
  });

  it('a refusing storage costs the sitting, not the connection', () => {
    const hostile: Storage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {
        throw new Error('blocked');
      },
      clear: () => undefined,
      key: () => null,
      length: 0,
    };
    expect(heldResume(ORIGIN, hostile)).toBeNull();
    expect(keepResume(ORIGIN, newResumeSecret(), hostile)).toBe(true);
  });
});
