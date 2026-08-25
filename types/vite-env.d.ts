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
  /**
   * Where the sample pack lives — `audio.ts`'s `samplePack`. Unset means
   * `github:tidalcycles/dirt-samples/main`, which is 2 038 files fetched from
   * `raw.githubusercontent.com` **at play time, per sample**.
   *
   * ❗**A deployment choice rather than a constant, because for one deployment the default cannot
   * work.** A school network that filters GitHub, or twenty-five cold machines arriving at once,
   * turns the one thing this app does into silence — and the failure is per-sample and late, so it
   * looks like a broken row rather than a blocked host. Set this to a self-hosted `strudel.json` and
   * nothing leaves the building.
   */
  readonly VITE_CIMBALOOP_SAMPLES?: string;
  /**
   * The build stamp — `About.tsx`. ❗**Not set by hand and not in any `.env` file**: `vite.config.ts`
   * assigns both onto `process.env` from git before the config is returned, which is how a
   * `VITE_`-prefixed value reaches `import.meta.env` in dev *and* in a build. A `define` was tried
   * first and is the wrong tool — see the config for what it did.
   */
  readonly VITE_CIMBALOOP_BUILD?: string;
  readonly VITE_CIMBALOOP_BUILT_AT?: string;
  /**
   * Vite's own flag, and the one exception to the two-named-variables rule above: it is not a
   * variable anybody sets, it is the build mode, and `debug.ts` gates every line it prints on it so
   * the production bundle carries neither the strings nor the calls. Optional for the same reason
   * the others are — under vitest there is no `import.meta.env` at all.
   */
  readonly DEV?: boolean;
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
