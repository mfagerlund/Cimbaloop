/**
 * The entry point.
 *
 * ❗**An unset `CIMBALOOP_TOKEN` is a running server with no authorisation at all**, and it says so
 * on every boot rather than defaulting to a secret nobody chose. A generated default would be worse
 * than either alternative: the operator would not know it existed, so it would be neither shared
 * with the client nor rotated, and the first thing anyone did about the resulting 401s would be to
 * turn it off.
 *
 * The other half of the authorisation model is that **a project id is a capability**. `newId('g')`
 * is 64 bits from `getRandomValues`, so a project is reachable by anyone holding its id and by
 * nobody else — the same posture as an unlisted link. That is a deliberate PoC choice and not an
 * account system; it is why the token exists at the perimeter.
 */
import { DatabaseBusy, createCimbaloop } from './app.ts';
import { teacherList } from './actor.ts';
import { MINTS_DEFAULT, readMintsPerHour } from './mint.ts';

const port = Number(process.env['PORT'] ?? 8787);
const database = process.env['CIMBALOOP_DB'] ?? 'cimbaloop.sqlite';
const token = process.env['CIMBALOOP_TOKEN'] ?? null;
const originsEnv = process.env['CIMBALOOP_ORIGINS'] ?? '';
const origins = originsEnv.trim() === '' ? '*' : originsEnv.split(',').map((s) => s.trim());
const host = process.env['HOST'] ?? '0.0.0.0';

/**
 * ❗**The same value the client ships, and it is public by design** — `DEPLOY.md` §7.4. It is here
 * because the server is the only thing that can check a token's `aud`, which is the check that stops
 * a validly-signed token minted for somebody else's Google app from signing its bearer in here.
 *
 * ❗**Unset means no sign-in, announced at boot**, in the same spirit as the token warning below: a
 * server where nobody can own anything is a legitimate configuration (`DEPLOY.md` §8's S9, the
 * classroom switch) and an accident that looks identical, so it is stated rather than inferred.
 */
const googleClientId = process.env['CIMBALOOP_GOOGLE_CLIENT_ID'] ?? null;
/**
 * S9's classroom switch — `DEPLOY.md` §8. **Set it and this deployment has no accounts, on purpose.**
 *
 * ❗**The absence above cannot say who chose it, which is the whole reason this exists.** `null` there
 * already switches sign-in off and every layer reports it honestly, so the accident — a relay
 * restarted from a bare shell, `docs/lessons/server-collab.md` — is byte-identical to the classroom
 * deployment it imitates. Declaring the mode is what makes the *undeclared* case sayable, and the
 * banner below is where it gets said.
 */
const anonymousOnly = process.env['CIMBALOOP_ANONYMOUS_ONLY'] === '1';
/**
 * How many **new** songs one source may create per hour, and whether `x-forwarded-for` is believed —
 * `mint.ts`, `UI-PLAN.md` §10 Q6. The default is deliberately generous: a classroom of thirty
 * arriving at once through one proxy is the case this must not break, and the case it must stop is a
 * `/new` link posted somewhere public.
 */
const mintsSaid = process.env['CIMBALOOP_MINTS_PER_HOUR'];
/**
 * 🛑 **A typo here used to switch the flood stop OFF, silently.** `Number('abc')` is `NaN`, and
 * `held.used >= NaN` is `false` for every value of `used` — so `CIMBALOOP_MINTS_PER_HOUR=abc`
 * admitted every creation for ever, which is the one thing this setting exists to prevent. The
 * banner said the limit was on, because the limit *was* on; the number it compared against was not a
 * number. Same family as `x-forwarded-for` and as `CIMBALOOP_LINK` below: **a broken configuration
 * and a supported one looked identical.**
 *
 * ❗**Fallback and a warning rather than a refused boot**, which is this file's rule for every other
 * malformed setting — a classroom relay that will not start because somebody fat-fingered a rate
 * limit takes the lesson out on the pupils.
 *
 * ❗**The rule itself lives in `mint.ts`** as a pure function, because this file starts a server at
 * import and therefore cannot be asked what it made of a setting. A rule written here is a rule
 * nothing can test.
 */
const { perWindow: mintsPerHour, readable: mintsReadable } = readMintsPerHour(mintsSaid);
const trustProxy = process.env['CIMBALOOP_TRUST_PROXY'] === '1';

/**
 * **B4's teacher — `docs/TEACHER.md`.** Comma-separated actor ids this relay honours as teachers.
 *
 * ❗**Ids, not codes, and the relay stores neither.** The teacher writes their own B3 resume slip
 * like everybody else and reads the derived `r…` off the app; the operator puts that here. D27's
 * "no table and no mint route" is untouched — declaring an id is not remembering a credential.
 *
 * ❗**A malformed entry is dropped and said out loud**, rather than refusing the boot. That follows
 * S9's precedent above: the deployment that gets this wrong is a classroom copy, and refusing to
 * start takes the lesson out on the pupils. What it must not do is fail *silently* — a teacher whose
 * id was rejected has no power and no way to find out, which is this repo's "configured, displayed
 * and inert". So the accepted ids are printed at boot, where the operator can compare them against
 * the slip. They are not secrets: an actor id is already on screen in the history panel.
 */
const { teachers, rejected: teachersRejected } = teacherList(process.env['CIMBALOOP_TEACHER'] ?? '');

/**
 * **The lesson is over — `TEACHER.md` §5.3.** Read-only for everybody on this relay, the teacher
 * included; reading, listing and exporting are untouched.
 *
 * ❗**An environment variable and a restart, deliberately, rather than a control somebody presses.**
 * The alternative costs a stored flag, a column, an eviction path and a control that has to render
 * correctly for the pupil whose song went read-only mid-gesture. This costs a line and has no state
 * to disagree with itself.
 */
const frozen = process.env['CIMBALOOP_FROZEN'] === '1';

/**
 * **What a link buys here — `SCHOOL.md` §3.1's first answer, and `TEACHER.md` §2's finding closed.**
 *
 * `edit` (the default) is R4's model: holding a song's id is enough to change it. `listen` narrows
 * that to opening and playing, so a pupil who has taken a resume slip owns a song their classmates
 * can hear and cannot alter, and working together is an invitation the owner mints.
 *
 * ❗**A word rather than a `=1`, because both states are real and the reader is an operator.**
 * `CIMBALOOP_FROZEN=1` can be a flag: unset means the ordinary thing. Here the unset state is a
 * *policy* — "anybody with the link may edit" — that a school would not choose, so the variable is
 * written to be read back: `CIMBALOOP_LINK=listen` says what the relay does.
 *
 * ❗**An unrecognised value warns and falls back to `edit`, and the fallback is the loose one.**
 * That is uncomfortable and it is still right: the alternative — a typo silently making a relay
 * read-only — would take `cimbaloop.com` down in a way that reads as a broken app. So the typo is
 * *loud* instead, and the banner below prints the mode it actually ran with. Silence is the failure
 * this repo has paid for (`server-collab.md`: a supported mode and a lost configuration look
 * identical), never the fallback itself.
 */
const linkSaid = (process.env['CIMBALOOP_LINK'] ?? '').trim().toLowerCase();
const linkEdits = linkSaid !== 'listen';
const linkUnreadable = linkSaid !== '' && linkSaid !== 'listen' && linkSaid !== 'edit';

/**
 * ❗**A refused boot is one sentence and exit 3, not a stack trace.** The cause is almost always an
 * operator's — a second `npm start`, a deploy that overlapped, a `CIMBALOOP_DB` pointing at the live
 * file — so the message has to be readable by the person who can fix it. A distinct exit code
 * because a supervisor restarting on this failure will simply be refused again.
 */
function boot() {
  try {
    return createCimbaloop({
      database,
      token,
      origins,
      googleClientId,
      anonymousOnly,
      mintsPerHour,
      trustProxy,
      teachers,
      frozen,
      linkEdits,
      // ❗**Exit, rather than carry on read-only.** Losing the lock means another process is issuing
      // sequences for these projects; this one is holding rooms that have stopped being true and
      // sockets whose clients believe they are talking to the authority. Stopping lets them
      // reconnect somewhere real, which is the only outcome that ends with people's edits landing.
      onFenced: (reason) => {
        console.error(`⚠ ${reason}`);
        console.error('  stopping — this server is no longer the writer for its database');
        void server.close().then(() => process.exit(4));
      },
    });
  } catch (e) {
    if (e instanceof DatabaseBusy) {
      console.error(`✗ ${e.message}`);
      process.exit(3);
    }
    throw e;
  }
}

const server = boot();

const bound = await server.listen(port, host);
console.log(`cimbaloop server on http://${host}:${bound}`);
console.log(`  database  ${database}`);
console.log(`  origins   ${origins === '*' ? '* (any)' : origins.join(', ')}`);
if (token === null) {
  console.warn('  ⚠ CIMBALOOP_TOKEN is unset — every song on this server is readable and writable');
} else {
  console.log('  token     set');
}
/**
 * ❗**Three states, and the middle one is the point.** The two that were here said the same sentence
 * for a deployment somebody designed and for a relay that had lost its configuration, so the boot
 * that needed attention was the one that read as settled.
 *
 *  - declared anonymous → a mode, stated as one;
 *  - off and **not** declared → a warning, with the fix in it;
 *  - configured → the client id, so it can be compared against the Cloud Console.
 */
if (anonymousOnly) {
  console.log('  sign-in   off — CIMBALOOP_ANONYMOUS_ONLY=1, declared: nobody here has an account');
  if (googleClientId !== null) {
    // ❗Not a refused boot: the deploy that sets both is a classroom copy inheriting a shared
    // environment, and refusing would take the lesson out on the pupils. But it must be said, once,
    // where the operator is already looking — a silently ignored client id is the next hours-long
    // afternoon, in the other direction.
    console.warn('  ⚠ CIMBALOOP_GOOGLE_CLIENT_ID is also set and is being IGNORED — the switch wins');
  }
} else if (googleClientId === null) {
  console.warn('  ⚠ sign-in off, and nobody said so — CIMBALOOP_GOOGLE_CLIENT_ID is unset.');
  console.warn('    If that is deliberate, set CIMBALOOP_ANONYMOUS_ONLY=1 and this becomes a mode.');
  console.warn('    If it is not, this relay has lost its configuration and the app will say so.');
} else {
  console.log(`  sign-in   ${googleClientId}`);
}

/**
 * B4's two lines, and they follow S9's three-state discipline above: a declared thing is stated, an
 * absence is nothing, and a *partly* declared thing is a warning with the fix in it.
 */
if (teachers.length > 0) {
  console.log(`  teacher   ${teachers.join(', ')}`);
}
for (const bad of teachersRejected) {
  console.warn(`  ⚠ CIMBALOOP_TEACHER lists ${JSON.stringify(bad)}, which is not an actor id — IGNORED.`);
  console.warn('    An actor id is a letter and sixteen hex digits; a resume CODE is not one.');
}
if (frozen) {
  console.log('  frozen    CIMBALOOP_FROZEN=1 — read-only: nothing on this relay may be changed');
}
if (!linkEdits) {
  console.log('  link      CIMBALOOP_LINK=listen — a link to a song somebody owns opens and plays it');
  console.log('            and does not change it. Editing together is an invitation the owner mints;');
  console.log('            a song nobody owns is still everybody’s, because nobody is there to own it.');
}
if (!mintsReadable) {
  console.warn(`  ⚠ CIMBALOOP_MINTS_PER_HOUR is ${JSON.stringify(mintsSaid)}, which is not a whole number of songs.`);
  console.warn(`    Running at the default of ${MINTS_DEFAULT}/hour. A value that is not a number does not mean`);
  console.warn('    "no limit" — it used to mean no limit, silently, and an EMPTY value does not mean 0,');
  console.warn('    which used to refuse every new song. Write the number, or unset it.');
}
if (linkUnreadable) {
  console.warn(`  ⚠ CIMBALOOP_LINK is ${JSON.stringify(linkSaid)}, which is neither "edit" nor "listen".`);
  console.warn('    Running as "edit": anybody holding a song’s link may change it. Set CIMBALOOP_LINK=listen');
  console.warn('    if this is a classroom.');
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void server.close().then(() => process.exit(0));
  });
}
