/**
 * What the app says when a render throws.
 *
 * 🛑 **A crash left the console holding a component name and nothing else.** Running R4's gate, the
 * whole report of a failure was
 * *"An error occurred in the `<SongSession>` component. Consider adding an error boundary…"* — which
 * is React telling us, correctly, that this app had no boundary anywhere. Without one React unmounts
 * the entire tree, so the screen goes blank or freezes on the last painted frame, and the only
 * evidence of what actually happened is a `console.error` several lines above whatever anybody
 * thought to copy. Two people then spent an evening reasoning about a stack trace neither of them
 * had.
 *
 * ❗**This is a diagnostic, not a recovery.** It does not try to re-render, retry, or keep the
 * editor alive: a component that threw mid-render has left React's tree in a state this file has no
 * business guessing at, and P1 — the music never stops — is already lost by the time a render
 * throws. What it owes is that the failure be **legible and reportable**, which is exactly what was
 * missing: the message, the component stack, and a way to copy both.
 *
 * ❗**And it re-reports to the console under one grep-able prefix.** React logs the error itself, in
 * dev, several lines away from its own advice about boundaries, interleaved with Vite's client and
 * Google's. `[cimbaloop] crash` is one string somebody can be asked for over a chat window without
 * having to explain which of forty red lines matters.
 *
 * ❗**Below the chrome deliberately.** `Reload` and `Go to your songs` are the two things worth
 * doing next and the header carries both, so the boundary wraps the outlet rather than the app: a
 * crash in the editor must not also take away the way out of it.
 */
import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  error: Error | null;
  where: string | null;
}

export class Boundary extends Component<Props, State> {
  override state: State = { error: null, where: null };

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // ❗One prefix, one line, both halves. The component stack is the half that says *where*, and it
    // is the half React prints furthest from its own advice to add a boundary.
    console.error('[cimbaloop] crash', error?.message ?? error, '\n', info.componentStack ?? '');
    this.setState({ where: info.componentStack ?? null });
  }

  override render(): ReactNode {
    const { error, where } = this.state;
    if (error === null) return this.props.children;
    return (
      <div className="crash" role="alert">
        <h1 className="crash__title">Something in the editor threw.</h1>
        <p className="crash__said">
          This is a bug in Cimbaloop, not something you did. Reloading will get you back to your
          song; the text below is what to send if it happens again.
        </p>
        <pre className="crash__code">
          {error.message}
          {where === null ? '' : where}
        </pre>
        <p>
          <button type="button" className="btn" onClick={() => location.reload()}>
            Reload
          </button>
        </p>
      </div>
    );
  }
}
