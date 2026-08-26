/**
 * **A sheet of slips — B4's half of B3, `docs/TEACHER.md` §6.**
 *
 * ## What this is for
 *
 * `SCHOOL.md` says B3 gave a pupil a resume code and gave a teacher nothing: *"no listing slips, no
 * expiring one, no revoking a lost one."* The first of those three turns out not to need the relay
 * at all, and that is the whole reason this file is thirty lines of rendering rather than a feature.
 *
 * 🛑 **The list is the sheet of paper.** `newResumeSecret` and `toCode` are pure functions in this
 * tab — eighty bits from `getRandomValues`, rendered as sixteen Crockford base32 characters. A class
 * roster is thirty of them printed and cut up. **Nothing is sent anywhere**: the relay never learns
 * a code, which is D27 (*"no table and no mint route"*) surviving the feature that most obviously
 * wanted to overturn it.
 *
 * ## The two things it must not become
 *
 * ❗**Expiring and revoking are NOT here, and they are not oversights.** Both require the relay to
 * know a code exists, which is the table D27 declined to build. They are a *reversal* of that
 * decision rather than an addition to it, and neither belongs under a heading called "the teacher".
 * `TEACHER.md` §6 has the argument and what a lost slip actually costs.
 *
 * ❗**No names.** The sheet has a blank beside each code for a pupil to write their own name on, in
 * pencil, on paper. A name field here would be a name in a browser on a school machine, which is the
 * one thing S9's whole classroom mode exists to avoid — and it would arrive through the surface
 * built *for* the classroom, which is how these things happen.
 *
 * ❗**Codes are minted once per visit and never regenerated on a re-render.** A sheet whose codes
 * changed under a `print()` would hand out slips that do not match the ones on screen, and the
 * failure would be invisible until Monday.
 */
import { useMemo, useState } from 'react';
import { newResumeSecret, toCode } from './resume.ts';

/**
 * How many slips a sheet holds by default, and why it is a number rather than a class size.
 *
 * A form here is thirty-ish; the picker offers a range rather than a guess, and the default is the
 * one that fits a page. `MOST` is a bound rather than a policy — a person holding the +/- control
 * cannot make a browser mint ten thousand codes into one DOM.
 */
const SOME = 30;
const MOST = 120;

/** Sizes offered. Discrete, because "how many pupils" is not a slider. */
const SIZES = [10, 20, 30, 40, 60] as const;

export function Roster(): React.JSX.Element {
  const [count, setCount] = useState<number>(SOME);
  /**
   * ❗**Keyed on `count` and nothing else.** Changing the size mints a fresh sheet, which is the
   * honest behaviour: the codes on screen are the codes you are about to print, and a sheet that
   * kept the first twenty and added ten would make "print this twice for two classes" quietly hand
   * the same twenty credentials to both.
   */
  const codes = useMemo(
    () =>
      Array.from({ length: Math.min(count, MOST) }, () => toCode(newResumeSecret())).filter(
        (c): c is string => c !== null,
      ),
    [count],
  );

  return (
    <div className="roster">
      <div className="roster__head">
        <h2 className="roster__title">Codes for a class</h2>
        <p className="roster__lede">
          Print this, cut it up, and give one slip to each person <em>before</em> they start. A song
          belongs to whoever was here when it was made, so a code handed out afterwards does not
          reach the work already done.
        </p>
        <p className="roster__note">
          These were made in this browser and sent nowhere. There is no list of them anywhere else —
          this sheet is the list, so keep a copy. A code cannot be replaced or cancelled.
        </p>
        <div className="roster__acts">
          <label className="roster__size">
            how many
            <select
              className="roster__pick"
              value={count}
              onChange={(e) => setCount(Number(e.target.value))}
            >
              {SIZES.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          {/* ❗`window.print()` and not a PDF: the browser's own dialog is the one every teacher has
              already used, it can print to PDF anyway, and it needs nothing from us but a stylesheet
              that hides the app around it. See `@media print` in `loop.css`. */}
          <button type="button" className="roster__print" onClick={() => globalThis.print?.()}>
            print
          </button>
        </div>
      </div>

      <ul className="roster__slips">
        {codes.map((code) => (
          <li className="slip" key={code}>
            {/* The blank is the point: a name written in pencil on paper is not a name in a browser
                on a school machine. */}
            <span className="slip__name">name</span>
            <span className="slip__code">{code}</span>
            <span className="slip__how">Type this in under “keep my work” to come back to your songs.</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
