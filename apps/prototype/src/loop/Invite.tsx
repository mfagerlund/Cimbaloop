/**
 * `/i/:code` — redeeming an invitation. `SONG-MANAGEMENT.md` §A1 and §10.1, U7.
 *
 * ## Why this is a page and not a click somewhere
 *
 * An invitation is a link somebody pastes into a chat, so the first thing that happens is a stranger's
 * browser arriving at an address that **names no song**. There is nothing to draw until the server has
 * been asked, and asking *is* the redemption — so unlike `/s/:id/copy`, this one cannot show you what
 * you are accepting before you accept it. What it can do is be honest about what just happened, which
 * is what the three outcomes below are.
 *
 * 🛑 **Redeeming spends a use, so it must happen once.** Same `minted` ref as `NewSong`, checked
 * *before* the await, and the navigation afterwards is a **`replace`**: `/i/<code>` left in the back
 * stack means the back button is a second redemption, which on a single-use invitation refuses a link
 * that worked thirty seconds ago. `route.ts` records the same reasoning at the type.
 *
 * 🛑 **The tier is said out loud, at the moment it is decided.** §10.1 settled that an anonymous
 * redeemer gets a **session-scoped** seat — `identity.ts` keeps the anonymous secret per tab
 * deliberately, so the grant is real and it dies with the tab — and that the flow must say which one
 * arrived. The one thing that must not be built is an anonymous grant that *looks* durable, and the
 * shape that would build it is silence.
 *
 * ❗**One refusal, and the page does not embellish it.** The server answers the same sentence for
 * invalid, revoked, expired, exhausted and deleted, because telling them apart tells a stranger which
 * codes are real. A client that guessed — *"this looks expired"* — would undo that at the only place
 * anybody reads it.
 */
import { type JSX, useEffect, useRef, useState } from 'react';
import { Modal } from './Info.tsx';
import { Link } from './Link.tsx';
import { HOME } from './Chrome.tsx';
import { goTo } from './route.ts';
import { type HttpStoreOptions, redeemInvite } from './httpStore.ts';

export interface InviteProps {
  code: string;
  /**
   * How to reach the relay, or `null` when there is none.
   *
   * ❗**An invitation without a server is not a slow invitation, it is a category error**: the code
   * names a grant in a database, and a browser with no relay has no database to be granted anything
   * in. Saying so is better than a spinner that never resolves.
   */
  server: HttpStoreOptions | null;
  /** Where to go once it is redeemed. `replace`, always — see the docblock. */
  onJoin: (projectId: string) => void;
  /**
   * What the redemption made you, told to the shell **before** the navigation so the editor mounts
   * with the sentence already in hand rather than growing a line one render after the song appears.
   */
  onSeat: (role: 'editor' | 'viewer', durable: boolean) => void;
}

type State =
  | { at: 'asking' }
  | { at: 'joined'; durable: boolean; role: 'editor' | 'viewer' }
  | { at: 'refused'; why: string };

export function Invite({ code, server, onJoin, onSeat }: InviteProps): JSX.Element {
  const [state, setState] = useState<State>({ at: 'asking' });
  const asked = useRef<string | null>(null);

  useEffect(() => {
    // 🛑 Before anything asynchronous, so a re-run cannot redeem a second time while the first is in
    // flight. A spent use is not recoverable by reloading.
    if (asked.current === code) return;
    asked.current = code;
    if (server === null) {
      setState({
        at: 'refused',
        why: 'This browser is not connected to a Cimbaloop server, so there is nothing for an invitation to let you into.',
      });
      return;
    }
    let live = true;
    void redeemInvite(server, code).then((out) => {
      if (!live) return;
      if (!out.ok) {
        setState({ at: 'refused', why: out.error });
        return;
      }
      setState({ at: 'joined', durable: out.value.durable, role: out.value.role });
      /**
       * ❗**Navigate immediately, and say the tier *in* the song rather than here.** A landing that
       * waited for a "continue" press would put a page between somebody and the song they were
       * invited to, for a sentence they can read once they are in it. The sentence is not lost —
       * `onSeat` carries it to the line the editor draws over the transport, beside the one a copy
       * gets. It is told **before** the navigation so it is there in the first frame of the song.
       */
      onSeat(out.value.role, out.value.durable);
      onJoin(out.value.projectId);
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code]);

  if (state.at === 'refused') {
    return (
      <Modal title="That invitation cannot be used" page onClose={() => goTo(HOME, 'replace')}>
        <p>{state.why}</p>
        {/* ❗**No guess about which of the reasons it was.** The server deliberately answers one
            sentence for all of them; a helpful *"it may have expired"* here would be the client
            re-introducing the oracle the server closed. What is offered instead is the thing that
            actually helps: ask the person who sent it for a new link. */}
        <p>
          Invitations run out and can be withdrawn. Ask whoever sent you this link for a new one —
          re-sending an invitation always means making a fresh link.
        </p>
        <p>
          <Link to={HOME}>Go to your songs</Link>
        </p>
      </Modal>
    );
  }

  return (
    <section className="page">
      <p className="page__wait">
        {state.at === 'joined' ? 'Opening the song…' : 'Checking that invitation…'}
      </p>
    </section>
  );
}
