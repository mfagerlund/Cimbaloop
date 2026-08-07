/**
 * The two build-time variables `config.ts` reads, declared by hand.
 *
 * ❗**Narrower than `vite/client` on purpose.** Adding Vite's own reference would type `import.meta.env`
 * as an index signature returning `any`, so a typo in a variable name would compile and evaluate to
 * `undefined` — which `config.ts` treats as "no server configured", i.e. a deployment that silently
 * runs offline. Two named optional fields make a third name a type error.
 *
 * Optional because they genuinely are: a build with neither set is the local-first default, and that
 * is the shipping configuration until a server exists to point at.
 */
interface ImportMetaEnv {
  readonly VITE_CIMBALOOP_SERVER?: string;
  readonly VITE_CIMBALOOP_TOKEN?: string;
}

interface ImportMeta {
  /**
   * ❗Optional, because this file is compiled for **plain Node** as well as for the browser bundle —
   * `apps/server` imports the edit core directly and the protocol tests import `config.ts`'s
   * neighbours. Vite substitutes the whole member expression at build time; Node leaves it
   * `undefined`, which is why `config.ts` reaches it through `?.` and a `try`.
   */
  readonly env?: ImportMetaEnv;
}
