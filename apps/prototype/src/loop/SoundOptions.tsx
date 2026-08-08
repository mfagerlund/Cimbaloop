/**
 * The contents of a sound `<select>`, in one place because the row picker and the step picker have
 * to agree — including on the hover text, which is the only place the long name appears.
 *
 * The `<optgroup>` labels stay in words ("kick", "hat") because a group header names a *category*,
 * not a sample: `bd`, `808bd` and `clubkick` are all kicks and none of them is called "kick". The
 * options themselves are short names only.
 */
import type { JSX } from 'react';
import { SOUND_GROUPS, soundHint } from '@cimbaloop/sequencer-model/samples';

export function SoundOptions(): JSX.Element {
  return (
    <>
      {SOUND_GROUPS.map((g) => (
        <optgroup key={g.label} label={g.label}>
          {g.sounds.map((s) => (
            <option key={s} value={s} title={soundHint(s)}>
              {s}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}
