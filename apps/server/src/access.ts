/**
 * Who may do what — `ROADMAP.md` R4's first signoff box, which asks for a permission matrix
 * "tested as rules, not as hidden buttons".
 *
 * ❗**That phrasing is the whole design brief, and it is a warning about where authorisation goes
 * wrong.** A UI that hides the delete button implements nothing: the route is still there, the
 * socket still takes the command, and the rule exists only as an absence somebody can restore with
 * a devtools console. So the rule lives here, as a **pure function with no database, no request and
 * no socket in it**, and both doors call it. `access.test.ts` enumerates the entire matrix — every
 * role against every action — so an added action fails loudly rather than defaulting to allowed.
 *
 * ## The two gates, in order, and why they are not one
 *
 *  1. **The perimeter** — `CIMBALOOP_TOKEN`. It answers *may you talk to this server at all*, and
 *     failing it is `unauthenticated`. Nothing below runs.
 *  2. **The matrix** — this file. Past the perimeter, a request is somebody (or nobody in
 *     particular) asking something of one project.
 *
 * Collapsing them would make "I do not know who you are" and "I know who you are and you may not"
 * the same answer, which is exactly the distinction that decides between a `401` and a `404` — see
 * `stranger` below, where the choice is a security property rather than a nicety.
 *
 * ## What a project's access actually is
 *
 * ❗**Visibility decides whether holding the id is enough**, and `'link'` is the default because it
 * is what R4 already shipped and what R3's countersign is waiting on. A project id is 64 bits from
 * `getRandomValues`, so a link project has the posture of an unlisted URL: anyone you send it to can
 * open and edit it, which is the collaboration story working today and must not break underneath it.
 * `'private'` is the opt-in that makes the id insufficient.
 *
 * ❗**An owner is set at creation and never claimed afterwards.** The tempting alternative — the
 * first identified writer claims it — is a way for anyone holding a link to lock out everyone else
 * who holds the same link, and it buys nothing they did not already have (an id-holder can already
 * edit and delete).
 *
 * 🛑 **And only a *named* creator claims it, which was learned from a live defect rather than
 * reasoned out.** Ownership was originally given to any identified writer, and an anonymous
 * `sessionStorage` secret derives a perfectly good identity — so ordinary browsers claimed their own
 * songs and then closed the tab. `ownerId !== null` meant `custodian` no longer applied and everyone
 * became a `visitor`: **the song was undeletable and ungrantable by every human alive**, which is
 * exactly the outcome the `custodian` row below exists to prevent, arriving through the one door
 * that row does not cover. The rule is now that ownership belongs to a credential that can come
 * back; `http.ts` asks `isNamedActor`, and `db.ts` frees the projects already locked.
 *
 * The consequence is worth stating plainly because it is a *product* decision and not a mechanism:
 * **private and grant require signing in.** Offering an anonymous user a control that outlives their
 * credential by nothing would be the second-class treatment, not the reverse.
 */

/**
 * The five roles R4's signoff names, plus one it does not.
 *
 * ❗**`stranger` is the sixth and it is not a synonym for `unauthenticated`.** One has presented no
 * credential; the other has presented a good one and simply has no business with *this* project.
 * They differ in the answer they earn: an unauthenticated caller is told to present something
 * (`401`), where a stranger asking about a private project must be told **the same thing a caller
 * asking about a project that does not exist is told** — otherwise the API confirms which of 2⁶⁴ ids
 * are real to anybody willing to ask. Naming them apart is what keeps that decision visible.
 */
export type Role = 'owner' | 'custodian' | 'editor' | 'viewer' | 'visitor' | 'stranger' | 'unauthenticated';

/**
 * Every distinct thing anybody may want to do to one project.
 *
 * ❗**Coarse on purpose.** `rename` is not here: renaming is `song.update`, which is an edit like any
 * other, and a matrix with a row per command kind is a matrix that drifts from the 36-variant union
 * it is supposed to govern. The split that matters is by *door and consequence* — reading, changing,
 * replacing wholesale, destroying, and changing who may do those.
 */
export type Action =
  /** Fetch the document, join the room, read the log. */
  | 'read'
  /** Send a command. */
  | 'edit'
  /** `PUT` a whole document over it — a different door from `edit`, and a bigger hammer. */
  | 'write'
  /** `DELETE` it. */
  | 'delete'
  /** Change visibility or grants. */
  | 'grant'
  /** Appear on somebody's shelf when they ask for a list. */
  | 'list';

export type Grant = 'editor' | 'viewer';

export interface ProjectAccess {
  /** `null` for a project created before ownership existed, and it stays null. */
  ownerId: string | null;
  visibility: 'link' | 'private';
  /** Actor id → role. Empty for almost every project. */
  grants: Readonly<Record<string, Grant>>;
  /**
   * Whether anybody has ever edited this project — any event, or a checkpoint past zero.
   *
   * ❗**A fact about the project, in the type the decision is made from**, because the alternative
   * is a second delete rule somewhere downstream and this file exists so there is exactly one.
   * Only `custodian.delete` reads it; see the row for why.
   */
  edited: boolean;
}

/** What a project written today by an unidentified caller gets. Today's behaviour, spelled out. */
export const OPEN_ACCESS: ProjectAccess = { ownerId: null, visibility: 'link', grants: {}, edited: false };

/**
 * ❗**The matrix, and it is a literal table because the signoff asks for one.** Written as data
 * rather than as a chain of `if`s so that reading it and testing it are the same act — a reviewer
 * checking "may a viewer delete" looks at one cell, and `access.test.ts` walks **every** one.
 *
 * ❗That sentence used to say "all thirty-six", and it was wrong from the day `stranger` was added:
 * 7 roles × 6 actions is **42**. The test never counted — it iterates `ROLES × ACTIONS` — so nothing
 * failed, and the stale number was then copied into a design document as a measured fact. A count
 * written in prose beside a table that grows is a claim with no guard on it; the table is the
 * authority, which is why this no longer names a number at all.
 *
 * Three cells are worth arguing about, and all three are answered by what R4 already shipped rather
 * than by taste:
 *
 *  - **`visitor.edit` is true.** Holding a link means editing; that is the model in production and
 *    the one R3's countersign is waiting on, and making a link read-only would break the working
 *    two-browser flow in the name of a matrix. `private` is how you say no.
 *  - **`visitor.list` is true, and the tempting alternative was measured and rejected.** "An
 *    unlisted link is unlisted, so it should not appear on your shelf" is a coherent rule and a
 *    worse product: it means a song somebody sent you is reachable only from the URL they sent, so
 *    closing the tab loses it and the shelf is silently incomplete. Every project on this server is
 *    already behind the shared token, and `private` is the control for the case where that is not
 *    enough. Turning it off is one line and eight failing tests, which is the right amount of
 *    friction for a change that empties everybody's shelf.
 *  - **`editor.delete` is false, and `editor.write` is true.** Replacing a document is destructive
 *    and reversible through the log; removing the project is neither, so it stays with the owner.
 */
const MATRIX: Readonly<Record<Role, Readonly<Record<Action, boolean>>>> = {
  owner: { read: true, edit: true, write: true, delete: true, grant: true, list: true },
  /**
   * ❗**Nobody owns this project, so everybody does — and this row is what stops the matrix breaking
   * a running deployment.** Every song written before ownership existed has `ownerId: null`, and so
   * does every song created by anybody who is not signed in — which, until S3 ships, is everybody.
   * That makes this the **normal** row rather than the legacy one it was written as. Giving those the `visitor`
   * row would make them permanently undeletable, which is the shelf filling up with songs nobody can
   * remove; giving `visitor` the delete instead would mean anybody you sent a link to could destroy
   * a song you own. The two cases are genuinely different and this is the difference.
   *
   * `grant` is the one thing withheld, and it is what keeps this from being a hole: a custodian
   * cannot make the project private (which would lock everyone out of something they do not own) and
   * cannot hand out roles on it. Everything they *can* do, an id-holder could already do before R4's
   * matrix existed — so this row is the status quo written down rather than a privilege granted.
   */
  custodian: { read: true, edit: true, write: true, delete: true, grant: false, list: true },
  editor: { read: true, edit: true, write: true, delete: false, grant: false, list: true },
  viewer: { read: true, edit: false, write: false, delete: false, grant: false, list: true },
  visitor: { read: true, edit: true, write: true, delete: false, grant: false, list: true },
  stranger: { read: false, edit: false, write: false, delete: false, grant: false, list: false },
  unauthenticated: { read: false, edit: false, write: false, delete: false, grant: false, list: false },
};

export const ROLES = Object.keys(MATRIX) as readonly Role[];
export const ACTIONS = Object.keys(MATRIX.owner) as readonly Action[];

/**
 * Which role an actor holds over one project.
 *
 * `actorId` is `null` for a caller past the perimeter that presented no identity — which the HTTP
 * API permits, because the token is the perimeter and reading an unlisted link needs nothing more.
 * Such a caller can be a `visitor` and can never be anything better, since every role above visitor
 * is granted *to an id*.
 *
 * ❗**A grant is checked before visibility, so a viewer on a link project is still a viewer.** The
 * other order — link first, therefore visitor, therefore may edit — would make every grant on a link
 * project a no-op that reads as if it worked, which is the worst kind of permission bug: one that is
 * configured, displayed and inert.
 */
export function roleOf(actorId: string | null, access: ProjectAccess): Role {
  if (actorId !== null) {
    if (access.ownerId !== null && actorId === access.ownerId) return 'owner';
    const granted = access.grants[actorId];
    if (granted !== undefined) return granted;
  }
  // ❗**Unowned and link-visible is the commons** — see `custodian`. Checked after grants so an
  // explicit role still wins, and before visibility so it is not silently a `visitor`.
  if (access.ownerId === null && access.visibility === 'link') return 'custodian';
  // ❗An unowned *private* project is unreachable by anybody, for ever. `http.ts` refuses to create
  // that state and this is what it would mean if a row were edited by hand: not a mistake to
  // paper over, since the safe reading of "private with no owner" is nobody, not everybody.
  return access.visibility === 'link' ? 'visitor' : 'stranger';
}

/**
 * The matrix, read — plus the one narrowing that is not a function of the role alone.
 *
 * ❗**`access` is required rather than optional, and that is the entire safety of this change.** An
 * optional parameter would let every existing call site keep compiling and keep returning the
 * un-narrowed answer, which is the "guard that is not on the path traffic takes" this repo has been
 * bitten by. Required, the compiler enumerates the sites for us — including `http.ts:406`, which
 * builds the `can` map the client's `Access.tsx` enables its controls from. If that map disagreed
 * with the door, the panel would offer a delete that fails, which is worse than not offering it.
 */
export const may = (role: Role, action: Action, access: ProjectAccess): boolean => {
  if (!MATRIX[role][action]) return false;
  /**
   * ❗**A custodian may delete the litter and nothing else.**
   *
   * The `custodian` row exists because an unowned song must not be undeletable — commit `7239d8e`,
   * *"A song nobody could delete, because the tab that owned it closed"*, measured on the dev
   * database. But it made every unowned song deletable **by any stranger holding the link**, and on
   * `cimbaloop.com` every song is unowned until somebody signs in. So the row protected against one
   * real failure by opening another.
   *
   * The naive narrowing — "only the browser that made it" — cannot be built: `identity.ts` keeps the
   * anonymous secret in `sessionStorage`, per tab, deliberately, so the maker is gone once the tab
   * closes. That *is* `7239d8e`. The restriction is therefore on the **song**, not the actor: an
   * unowned project may be deleted while nobody has ever edited it, which is the boot litter of task
   * #11 and nothing anybody made.
   *
   * ❗**The cost, stated rather than discovered:** an edited unowned song is now undeletable by
   * everyone, for ever. That is `7239d8e` narrowed to songs somebody actually worked on, and it is
   * the deliberate trade — undeletable is a better failure than a stranger destroying work. Signing
   * in before creating remains the way to get a song you can delete (`SONG-MANAGEMENT.md` §7.4).
   *
   * ❗**Known gap:** `edited` is "has events or a checkpoint past zero", so a project created with
   * content through the whole-document `write` door and never touched again reads as unedited. That
   * door is `PUT` on a project that does not exist yet — a create — and a create is genuinely not an
   * edit; the gap is a *replacement* that lands with no events, which `store.put` now advances the
   * head sequence for. It is written down here because a permission hole that is known is a bug and
   * a permission hole that is unwritten is a surprise.
   */
  if (action === 'delete' && role === 'custodian' && access.edited) return false;
  return true;
};

/**
 * The whole decision in one call — what both doors use.
 *
 * ❗**`unauthenticated` is passed in rather than derived**, because whether the perimeter was crossed
 * is not a fact about the project and this file must not learn about tokens.
 */
export function allows(
  actorId: string | null,
  access: ProjectAccess,
  action: Action,
  authenticated = true,
): boolean {
  return may(authenticated ? roleOf(actorId, access) : 'unauthenticated', action, access);
}

/**
 * Whether a caller should be told a private project exists.
 *
 * ❗**They should not**, and this is the one place the answer to a refusal is a *lie by omission*
 * rather than a `403`. A `403` on `/api/projects/<id>` is an oracle: ask it about 2⁶⁴ ids and the
 * ones that answer differently are the real ones. Nothing else in this codebase makes an existence
 * check cheaper than guessing the id, and this would.
 *
 * A caller who may not `read` but *is* a `visitor` cannot happen (visitors may read), so this only
 * ever fires for `stranger` and `unauthenticated` — one of which should be told to authenticate
 * instead. `http.ts` orders the two accordingly.
 */
export const hidden = (role: Role, access: ProjectAccess): boolean => !may(role, 'read', access);
