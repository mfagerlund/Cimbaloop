# Deploying Cimbaloop on your own domain

Getting `cimbaloop.com` onto a VPS, with TLS, and a Google project behind a sign-in button.

`apps/server/README.md` covers what the relay *is* and how to configure it. This covers the one
deployment we are actually doing, in the order you have to do it, and names the decisions that are
hard to reverse afterwards.

---

## Second deploy — 12 August 2026, and it broke

`0701fdd` is live: U0–U7, the revised privacy page, S4's invitations, and the fix for the songs
nobody made. §5's five checks pass and the neighbours are unchanged at `200 / 404 / 200 / 200 / 404`.
The page says **v1.2**, which is what the deploy counter is for.

🛑 **The relay would not boot, and the site looked fine.** `openDb` prepares every statement on the
way in and one of them names `account.picture`; `migrate` had been deferred behind the writer lock,
so on the only database in the world lacking that column `prepare` threw `no such column: picture`.
systemd restarted it five times in a second and gave up. Caddy kept serving the static build, so
`/` and `/privacy` answered 200 throughout — **the API was down for about eight minutes and nothing
on the front page said so**. Recovery was to run `migrate` through the real code path against the
stopped service, then start it. The ordering is fixed in `db.ts` and `migrate.test.ts` builds a
pre-migration database on purpose, since no test could previously reach that path — the argument is
in `docs/lessons/server-collab.md`.

Two things this says about the script rather than about the bug. `deploy.sh` **had not been run
before**, because it was added in the same commit it deployed; it was copied to the box and run from
`/root` against `CIMBALOOP_APP`, which is exactly why every path in it is overridable. And its
`die` on a dead service **exits without rolling back** — the rollback only guards the verify step, so
a service that fails to start leaves the new build up and the relay down. That is a real gap and it
is written here rather than fixed in a hurry.

---

## As deployed — 8 August 2026

**<https://cimbaloop.com> is live.** Done in this order, all of §5 verified externally.

| | |
|---|---|
| Host | Hetzner CX23, `89.167.123.78`, Ubuntu 24.04, `ssh root@…` (full details in `~/.claude/commands/machines.md`) |
| Checkout | `/srv/cimbaloop/app`, owned by the `cimbaloop` system user, cloned over a **read-only deploy key** generated on the box |
| Database | `/var/lib/cimbaloop/cimbaloop.sqlite` |
| Service | `cimbaloop.service` — enabled, `RestartPreventExitStatus=3` |
| Relay | `127.0.0.1:8787`, confirmed **not** reachable from outside |
| Front | Caddy, `/etc/caddy/cimbaloop.caddy`, pulled in by one `import` line |
| Backups | `/etc/cron.daily/cimbaloop-backup` → `/var/backups/cimbaloop/`, 30-day retention |

🛑 **This box is not ours alone.** It already served five production sites —
`tremoriq.com`, `api.tremoriq.com`, `yoshimi.se`, `provprepp.se`, `edgar.filingalarm.com` — and
ports 8080, 3001, 3100 and 8090 were taken before we arrived. Two rules follow, and they are the
reason nothing broke:

- **Never rewrite `/etc/caddy/Caddyfile`.** Our config is its own file reached by a single appended
  `import`, so the four other sites' blocks are bytes nobody has touched. Back it up, `caddy
  validate`, then `systemctl reload` — never `restart`.
- **Record the other sites' status codes before touching anything and compare after.** The baseline
  was `200 / 404 / 200 / 200 / 404` — two of those are *healthy* roots, so "did I break it" is not
  answerable by looking for 200s. It was identical after the reload.

What was proved rather than assumed, since a page that loads proves very little here:

- The **WebSocket upgrade** survives Caddy and TLS — a real `socket.io-client` connected with
  `transport = websocket` and got a `join` ack. `curl` cannot see this, and it is the failure that
  leaves the shelf working and the room silently empty.
- The **token is inlined in the production bundle**, re-confirmed against the real deployed build
  and not only the marker build in §9.1.
- The **backup runs and the lock does not travel** — the copy has zero `server_lock` rows while the
  source stayed active.

---

## 0 · The one architectural decision, made first

**Serve the editor and the relay from the same origin.** `https://cimbaloop.com/` is the built
client; `/api/*` and `/socket.io/*` are reverse-proxied to the relay on `127.0.0.1:8787`.

The alternative — the page on `cimbaloop.com` and the relay on `api.cimbaloop.com` — works, and
costs three things:

- **CORS becomes load-bearing again.** A cross-origin request carrying `x-cimbaloop-actor` is
  preflighted, and this project has already shipped one allow-list defect that *no server test could
  see*, because Node's `fetch` does not implement CORS. Same-origin requests are not preflighted at
  all. That entire failure class goes away.
- **Google OAuth origins are exact strings.** One origin is one string to keep correct.
- **Two TLS certificates, two DNS records, two things to get wrong.**

Same-origin costs nothing we want. Everything below assumes it.

Consequence worth knowing before you start: `www.cimbaloop.com` **redirects** to the apex rather than
serving in parallel. Two hostnames serving the same app are two OAuth origins and two sets of
`sessionStorage`, and someone who signs in on one is a stranger on the other.

---

## 1 · The domain

Buy `cimbaloop.com` wherever you like. At the registrar's DNS panel, point it at the VPS:

| Type | Name | Value |
|---|---|---|
| `A` | `@` | your VPS IPv4 |
| `AAAA` | `@` | your VPS IPv6, if it has one |
| `CNAME` | `www` | `cimbaloop.com.` |

Then wait, and **check before moving on** — TLS provisioning in §4 fails confusingly if DNS has not
propagated, and the failure reads like a Caddy problem:

```bash
dig +short cimbaloop.com
dig +short www.cimbaloop.com
```

Both must answer with your VPS address before you touch step 4.

Nothing else at the registrar matters. Do **not** turn on any proxying/CDN feature (Cloudflare's
orange cloud and friends) yet — it terminates TLS itself, which changes both the WebSocket path and
the certificate story, and neither problem announces itself.

---

## 2 · The box

Assumes Debian 12 or Ubuntu 24.04 and a user with `sudo`. Adjust the package manager if not.

### 2.1 Node 22.20+

`node:sqlite` needs 22.20, and the relay runs TypeScript directly on Node's own type stripping — no
build step, no bundler, no `tsc` in production. Distro repos ship something older:

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs git
node -v        # must be >= v22.20
```

### 2.2 A user that owns nothing else

```bash
sudo adduser --system --group --home /srv/cimbaloop cimbaloop
sudo mkdir -p /var/lib/cimbaloop /var/backups/cimbaloop
sudo chown cimbaloop:cimbaloop /var/lib/cimbaloop /var/backups/cimbaloop
```

### 2.3 A deploy key, because the repo is private

`mfagerlund/Cimbaloop` is private and that is deliberate. Generate a key **on the VPS**, so the
private half never travels:

```bash
sudo -u cimbaloop ssh-keygen -t ed25519 -C 'cimbaloop vps' -f /srv/cimbaloop/.ssh/id_ed25519 -N ''
sudo cat /srv/cimbaloop/.ssh/id_ed25519.pub
```

Paste that public key into **GitHub → the repo → Settings → Deploy keys → Add**, read-only. Then:

```bash
sudo -u cimbaloop git clone git@github.com:mfagerlund/Cimbaloop.git /srv/cimbaloop/app
cd /srv/cimbaloop/app
sudo -u cimbaloop npm ci
```

`npm ci` at the root, not `--omit=dev`: the client is built here in §4 and that needs Vite.

### 2.4 Firewall

```bash
sudo ufw allow 80,443/tcp
sudo ufw enable
```

**8787 is never exposed.** The relay binds `127.0.0.1` and is reachable only through the proxy. If
you can hit `http://<vps-ip>:8787/api/health` from your laptop, `HOST` is wrong — fix it before
going further, because that port answers without TLS.

---

## 3 · The relay

### 3.1 The secret

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

```bash
sudo install -m 600 -o cimbaloop -g cimbaloop /dev/null /etc/cimbaloop.env
sudoedit /etc/cimbaloop.env
```

```ini
CIMBALOOP_TOKEN=<the hex you just generated>
```

🛑 **Read §9.1 before you decide what this token is for.** It ships inside the client bundle, so on
a public site it is not a secret from anyone who loads the page. That is survivable and it is not
what you would assume from the name.

### 3.2 The unit

```ini
# /etc/systemd/system/cimbaloop.service
[Unit]
Description=Cimbaloop relay
After=network.target

[Service]
Type=simple
User=cimbaloop
WorkingDirectory=/srv/cimbaloop/app
Environment=HOST=127.0.0.1
Environment=PORT=8787
Environment=CIMBALOOP_DB=/var/lib/cimbaloop/cimbaloop.sqlite
Environment=CIMBALOOP_ORIGINS=https://cimbaloop.com
# ❗U5's `/new` mints a song with no login. `mint.ts` limits *creations* per source per hour; saving
# an existing song is never limited. `TRUST_PROXY=1` is what makes the limit per visitor rather than
# per Caddy — correct **only** because 8787 is bound to 127.0.0.1 above, so nothing but the proxy can
# reach it. Bind it publicly and this line becomes a rate limit that limits nobody.
# 🛑 This used to add "and nothing can set its own `x-forwarded-for`", which was false and was
# the argument holding up the limit. A client cannot *connect* to 8787, and it can still *send the
# header*: Caddy appends its observation rather than replacing what arrived, so the relay saw
# `<whatever they wrote>, <their real address>`. `mint.ts` therefore reads the **last** entry — the
# only one the proxy vouches for — and that is what assumes exactly one proxy in front.
Environment=CIMBALOOP_MINTS_PER_HOUR=120
Environment=CIMBALOOP_TRUST_PROXY=1
EnvironmentFile=/etc/cimbaloop.env
ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning apps/server/src/main.ts
Restart=on-failure
RestartPreventExitStatus=3

[Install]
WantedBy=multi-user.target
```

❗**`RestartPreventExitStatus=3` is not decoration.** Exit 3 is *another server already holds this
database* — the writer lock refusing a second process. A supervisor that retries it will simply be
refused again, for ever, at one attempt per five seconds. Exit **4** is the opposite case (this
process *lost* the lock and stopped) and a restart there is correct, which is why it is not listed.

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now cimbaloop
sudo systemctl status cimbaloop
journalctl -u cimbaloop -n 30
```

The boot banner must say `token     set`. If it says `⚠ CIMBALOOP_TOKEN is unset`, the
`EnvironmentFile` is not being read and **every song on the server is world-writable**.

---

## 4 · The web front

### 4.1 Build the client on the box

Two build-time variables, and both are substituted into the bundle as literal text:

```bash
cd /srv/cimbaloop/app
sudo -u cimbaloop env \
  VITE_CIMBALOOP_SERVER=https://cimbaloop.com \
  VITE_CIMBALOOP_TOKEN=$(sudo grep -oP '(?<=^CIMBALOOP_TOKEN=).*' /etc/cimbaloop.env) \
  npm run build
```

Output lands in `apps/prototype/dist/`.

`VITE_CIMBALOOP_SERVER` is required even though it is the same origin — with nothing configured the
editor is deliberately offline-only and opens no socket at all. `acceptableServer` reduces it to an
origin, so the trailing slash does not matter.

❗**Rebuild after every `git pull`.** The relay reads its source at start, the client does not; a
deploy that restarts the service and forgets the build leaves people running yesterday's editor
against today's server. The about page prints the build id for exactly this reason — `git rev-parse`
plus the *build* date, since a stale bundle served from a cache is the case only the build time
distinguishes.

### 4.2 Caddy

Caddy over nginx, for one reason that has bitten this project's whole class of problem: **it proxies
the WebSocket upgrade without being told to.** nginx needs `Upgrade` and `Connection` set by hand,
and the client is configured `transports: ['websocket']` with no polling fallback — so getting it
wrong yields a page that loads, a shelf that works over HTTP, and a room that silently never joins.
That is precisely the half-alive failure shape this codebase has already hit once from the CORS side.

```bash
sudo apt-get install -y debian-keyring debian-archive-keyring apt-transport-https curl
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
  | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
  | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt-get update && sudo apt-get install -y caddy
```

```caddyfile
# /etc/caddy/Caddyfile

www.cimbaloop.com {
	redir https://cimbaloop.com{uri} permanent
}

cimbaloop.com {
	encode zstd gzip

	handle /api/* {
		reverse_proxy 127.0.0.1:8787
	}
	handle /socket.io/* {
		reverse_proxy 127.0.0.1:8787
	}

	# ❗The app's own paths — see `route.ts`. These fall back to the bundle; nothing else does.
	# `/privacy` is deliberately absent: it is a real file and the block below serves it.
	# ❗`/new` is U5's mailable link and must be listed **exactly**, never as `/new*` — a wildcard
	#   there would swallow any future `/news`, the same trap `/s*` would spring on `/songs`.
	#   `/s/:id/copy` needs no entry: `/s/*` already reaches it.
	# ❗`/i/*` is U7's invitation link and **is** a prefix, because the code is the path segment. It is
	#   the one address here that a stranger opens *before* they can reach anything else, so a missing
	#   entry is an invitation that 404s for exactly the person it was sent to.
	# ❗`/roster` is B4's printable sheet of resume codes (`docs/TEACHER.md` §6). Exactly, not
	#   `/roster*`, for `/new`'s reason one line up.
	@app path /s/* /songs /about /how /new /i/* /roster
	handle @app {
		root * /srv/cimbaloop/app/apps/prototype/dist
		try_files {path} /index.html
		file_server
	}

	handle {
		root * /srv/cimbaloop/app/apps/prototype/dist
		try_files {path} {path}.html
		file_server
	}
}
```

Verify each one answers 200 after a reload, `/new` included — a route the SPA fallback does not
serve is a mailed link that 404s for everybody but the person who clicked it from inside the app:

```bash
for p in /songs /about /how /new /roster /s/gtest0/copy /i/0123456789abcdef0123456789abcdef; do
  printf '%s %s
' "$p" "$(curl -s -o /dev/null -w '%{http_code}' https://cimbaloop.com$p)"
done
```

`try_files {path} {path}.html` is what makes `/privacy` serve `privacy.html` — Google wants a clean
URL for the policy and will be given one in §7.

❗**`/songs` is in the list and `/s*` is not, and the difference is one character.** `UI-PLAN.md`
§3.2 promoted the collection to its own address, so it needs the fallback exactly as `/s/*` does —
but written as a prefix, `/s*` swallows `/songs` into the song branch, and every other path starting
with `s` with it. Caddy's `path` matcher is exact unless the pattern ends in `*`, so `/songs` listed
plainly matches `/songs` and nothing else. The erosion of the no-fallback rule is now two prefixes
and two exact paths, and as of U7 **three** prefixes: `/new` landed with U5 and `/i/*` with S4, each
recorded here rather than absorbed. ❗`/i/*` is the one an outsider opens *first* — before they have
any access to anything — so it is the entry whose absence is invisible from inside the app and total
from outside it.

❗**The SPA fallback is scoped, and the scope is the whole point.** This section used to say
there is deliberately *no* fallback, because the editor routed with query strings and a
rewrite-everything-to-index rule turns a typo into a silently blank editor instead of a 404. That
reasoning is still right; only its conclusion changed. `/s/<id>` is now a real address — the thing you
send somebody — so exactly that prefix has to reach the app on a cold load, and **every other path
keeps 404ing**. A fallback in the outer `handle` would have quietly restored the failure the original
rule was written to prevent, and it would have done it invisibly: `/privcy` would render the editor.

Two things to verify after reloading, and the second is the one that is easy to skip:

```bash
curl -o /dev/null -w '%{http_code}\n' https://cimbaloop.com/s/gc7f47309184732e9   # 200 — the app
curl -o /dev/null -w '%{http_code}\n' https://cimbaloop.com/songs                 # 200 — the app
curl -o /dev/null -w '%{http_code}\n' https://cimbaloop.com/about                 # 200 — the app
curl -sI https://cimbaloop.com/privacy | head -1                                  # 200 — the FILE
curl -o /dev/null -w '%{http_code}\n' https://cimbaloop.com/privcy                # 404 — still
```

The last two are the negative controls, and they fail in opposite directions. `/privcy` catches a
fallback that got widened to everything — without it the first check passes under a rule that serves
the editor for every typo. `/privacy` catches the reverse: if it ever starts returning the bundle,
the policy has been swallowed by the app, and the one page that has to render on a day the build is
broken now depends on the build. Confirm it is the policy, not a 200:

```bash
curl -s https://cimbaloop.com/privacy | grep -c 'main.tsx'   # 0 — no bundle on this page
```

🛑 **`/source` and `/source.tar.gz` are the same shape and are a licence obligation, not a link.**
Cimbaloop is AGPL-3.0-or-later (D26, `docs/LICENCE.md`) because the bundle contains Strudel, so every
person served this site is owed the source of what they were served. **No Caddyfile change was
needed** — the outer `handle` block already serves `source.html` at `/source` via
`try_files {path} {path}.html`, and the tarball as itself:

```bash
curl -sI https://cimbaloop.com/source        | head -1   # 200 — the FILE, like /privacy
curl -sI https://cimbaloop.com/source.tar.gz | head -1   # 200 — written by deploy.sh's build()
```

Both are in `deploy.sh`'s `verify()`, and they are checked **separately** because they fail
separately: the page is a build input and dies when `vite.config.ts` changes, the archive is a deploy
artefact and dies when something else rebuilds `dist/`. Either one alone still reads as fine from the
other's check.

```bash
sudo systemctl reload caddy
journalctl -u caddy -n 30
```

Caddy obtains the certificate on first request. If it does not, the cause is nearly always §1 —
check `dig` again.

❗**One header is deliberately absent, and the console says so on every sign-in.** Google's
`gsi/client` logs *"Cross-Origin-Opener-Policy policy would block the window.postMessage call"*
during the popup flow. **We set no COOP header anywhere** — grepped across `apps/`, `scripts/`, the
Vite config and this file — so the warning is about the browser's *default*, not about something we
chose wrongly. Google's documented recommendation for a page hosting GIS is an explicit
`header Cross-Origin-Opener-Policy same-origin-allow-popups` in the site block above, which silences
it. It is not set, because **sign-in demonstrably works without it** and adding a cross-origin
isolation header to the one page whose failure mode is *"signed in, and the app does not know"* is a
change that has to be watched rather than assumed. Recorded here rather than in `BACKLOG.md` because
it is a decision about this file, not a defect anybody can fix in the app: if the warning is met
again, this paragraph is the answer.

---

## 5 · Prove it, in this order

Each of these fails differently, and the order isolates which layer broke.

```bash
# 1. TLS and the static build
curl -I https://cimbaloop.com/

# 2. the proxy reaches the relay, and the token is really set
curl -s https://cimbaloop.com/api/health
#    → {"ok":true,"protectedApi":true}
#    "protectedApi":false means §3.1 did not take. Stop and fix it.

# 3. the perimeter actually refuses
curl -s -o /dev/null -w '%{http_code}\n' https://cimbaloop.com/api/projects
#    → 401

# 4. the redirect
curl -sI https://www.cimbaloop.com/ | head -1
#    → HTTP/2 301
```

Then the one no `curl` can answer — **open it in two different browsers**, not two tabs. Two tabs of
one profile share `localStorage`, boot the same `projectId`, and therefore join the same room whether
or not anything works; that cheap version of this test has already passed while the feature was
broken. Firefox and Chrome, paste the `?song=` URL from one into the other, edit on both.

---

## 6 · Backups, before anyone puts work on it

```bash
sudo -u cimbaloop tee /etc/cron.daily/cimbaloop-backup >/dev/null <<'EOF'
#!/bin/sh
cd /srv/cimbaloop/app && npm run backup -w @cimbaloop/server -- \
  /var/lib/cimbaloop/cimbaloop.sqlite \
  /var/backups/cimbaloop/cimbaloop-$(date +%F).sqlite
find /var/backups/cimbaloop -name 'cimbaloop-*.sqlite' -mtime +30 -delete
EOF
sudo chmod +x /etc/cron.daily/cimbaloop-backup
```

Never `cp` the `.sqlite` file — it is in WAL mode, so the committed state is spread across the main
file and `-wal` and a plain copy catches one of them mid-write. `npm run backup` uses `VACUUM INTO`,
which is consistent against a running writer, opens the source read-only, and refuses an existing
destination.

**Run the restore once, by hand, now** — not the day you need it. Copy a backup to a scratch
directory, start a server against it on another port, open a song. `restore.test.ts` runs this on
every `npm test`, and running it for real is what found that `GET /api/projects/:id` served a stale
document on a cold server.

---

## 7 · The Google project

**The client id exists — received 2026-08-08:**

```
782654775927-j075u8v25i2mgk8j8n2dr9279h8m1dss.apps.googleusercontent.com
```

It is public and ships in the bundle by design (§7.4). ❗**It goes in as `CIMBALOOP_GOOGLE_CLIENT_ID`
on the *server*, and there is no client variable** — this line used to say `VITE_GOOGLE_CLIENT_ID`,
which was written before S3 was built and would send you to set something nothing reads. §7.6 is the
reason: the id the browser offers a token under and the id the server checks `aud` against have to be
the same value, and two variables is how they stop being. The page asks the server.
**Verified on the live box 2026-08-11: `GET /api/me` answers `signIn: null`, so sign-in is currently
OFF on `cimbaloop.com`** — the supported unset mode, not a fault.

✅ **And the client itself is real, checked from outside the console on 2026-08-11.** Handing that id
to `accounts.google.com/o/oauth2/v2/auth` comes back **`redirect_uri_mismatch`**, which is what a
*live* OAuth client says when offered a redirect URI it does not have registered — and none is
registered, deliberately (§7.0: leave redirect URIs empty; GIS authorises by **origin**). A client
that did not exist would answer `invalid_client` / "The OAuth client was not found" instead, so this
error is the good one. **The console work in §7.2–§7.4 is done.** What a probe cannot see from here
is the Branding/Audience state — whether the app is *published* and whether
`https://cimbaloop.com` is in **Authorized JavaScript origins** — and neither is worth guessing at,
because both fail loudly and immediately in the browser the first time the button is pressed.
**The client secret was never sent and has never been read** — this flow has no use for
one, so the downloaded `client_secret_….json` should be deleted rather than filed. If an
implementation appears to need it, the design has drifted into the authorization-code flow.

❗**The console path below is out of date and the fields have moved.** *APIs & Services → OAuth
consent screen* was folded into **Google Auth Platform** (`/auth/overview`), split across
**Overview** (the one-time wizard: app name, support email, External/Internal, contact), **Branding**
(home page, privacy policy, terms, authorized domains, logo), **Audience** (publishing status and
**Publish app**), **Data access** (scopes) and **Clients** (the OAuth client id). One ordering trap
the old table hides: **authorized domains must be added before any URL on the Branding page**, and
Google only accepts a domain a project owner or editor has verified in Search Console.

Everything this section used to be blocked on is done. The site is live, the privacy policy is a
real page at a real URL, and the decision about what an account stores is settled. What is left is
console work, which needs a browser and your Google account and nothing else — no checkout, no
terminal, no VPS access. It can be done from any machine.

**Not scriptable, and the CLI route is a trap.** `gcloud iap oauth-brands` / `oauth-clients` creates
**Internal** brands only and its clients are locked to IAP usage, so it cannot produce an External
web client; and Branding, Data access and **Publish app** have no API at all. `gcloud projects
create` covers §7.2 and nothing further.

### 7.0 Everything you need, in one place

Copy these; they are the only values the console asks for that are not simply your own name.

| Console field | Value |
|---|---|
| Application home page | `https://cimbaloop.com` |
| Privacy policy link | `https://cimbaloop.com/privacy` |
| Terms of service link | *leave blank* |
| Authorized domain | `cimbaloop.com` |
| Authorized JavaScript origins | `https://cimbaloop.com` **and** `http://localhost:5173` |
| Authorized redirect URIs | *leave empty* |
| Scopes | **add none** — leave `openid`, `email`, `profile` |

Three things that decide whether this is ten minutes or a review process, all expanded below:
**add no scopes** (§7.3), **no redirect URIs** (§7.4), and **skip the app logo** (§7.3).

**Send back:** the **client ID** (`…apps.googleusercontent.com`). It is public and ships in the
bundle by design. **Do not send the client secret** — this flow has no use for one, and if the
implementation ever appears to need it, the design has drifted into the authorization-code flow and
that is a conversation, not a paste.

**`privacy@cimbaloop.com` receives mail — done 2026-08-08**, as a Loopia forward to
`mattias.fagerlund@carretera.se`, tested end to end. **Delivery was very slow on the first test** —
slow enough to read as broken and send us looking at DNS, which was correct throughout — so a test
that fails shortly after saving the forward is not yet evidence of anything. It is also a property of
the running system, not just of setup: somebody writing to the published address may wait.

❗**It is the arrangement Loopia's own panel warns against, and the failure mode is silent.**
`carretera.se` is on Google Workspace (`ASPMX.L.GOOGLE.COM`), and forwarding preserves the original
sender — so Google sees Loopia relaying mail on a third party's behalf, which fails SPF and is junked
or dropped outright for any sender publishing a strict DMARC policy. Nothing reports this: not
Loopia, not the sender, not us. Since the address is published on a live policy page, the thing that
would go unnoticed is **a person who wrote and got no reply**. Re-test it occasionally with a sender
outside `carretera.se`, and if it ever needs to be robust, a real mailbox at Loopia beats a forward.

### 7.1 What an account stores — settled, and not a step

Nothing to do here. Recorded because it is the reasoning behind the fields above, and because how it
was settled is worth not repeating.

**Settled 2026-08-08: an account stores a derived account identifier, the display name, and the
email address.**

🛑 **Amended 2026-08-11 by the owner: a fourth field, the URL of the Google profile picture.** Asked
for directly — *"that's not MY icon. MY icon is available on google"* — after a build that drew
initials instead. I had chosen initials on my own judgement and that was the wrong call to make
silently: the avatar exists to say *this is me*, and a generated monogram is precisely not that.

What it costs, stated rather than buried, because this is a personal field and the section it amends
exists to make such fields deliberate:

- **A stored URL, not a stored image.** The picture stays on Google's host. `account.picture`,
  `TEXT`, added by `migrate()`; existing rows stay `null` until their owner signs in again, which is
  correct — the value comes from a token and no token has been presented since.
- **A request to `lh3.googleusercontent.com` whenever a header is drawn**, which tells Google that
  this person loaded a page. `referrerPolicy="no-referrer"` on the `<img>` is what stops it also
  telling Google *which* page. The privacy policy says both of these in plain words.
- **The policy sentence "no profile picture" was true and is now false.** It has been rewritten, and
  `privacy.test.ts` is what forced the order: the column made the suite red, the page was rewritten,
  and only then was `account.picture` added to the allow-list. That gate is the reason this is an
  amendment with an argument rather than a column somebody added.
- **Initials remain**, as the fallback for an account with no picture, a URL that has expired, and a
  relay too old to send the field. `SignIn.tsx` and `signin.test.ts`.

❗The `picture` claim is validated as an `https:` URL in `google.ts` before it is stored, because the
value ends up in a `src`. Google signs these tokens, so that is not today's threat — it is what stops
a later caller of `verifyGoogleToken` from creating one.

❗**This reverses what this section said when it was written, and the reversal is the point.** The
first version recommended hashing the Google `sub` and discarding the name and email — and then that
recommendation was published to `cimbaloop.com/privacy` as settled design, having been explicitly
labelled here as needing the owner's decision. Flagging something as somebody else's call and then
making it is a worse failure than recommending badly, because what ends up on a public page is a
commitment nobody agreed to.

The substance of why it was wrong is narrower than it looks, and worth keeping straight:

- **A hash is a perfectly good durable key.** Owning your songs across sessions and devices, the
  private/link/public toggle, a licence field, forking — *none* of those needed an email. It was
  never ownership that hash-only blocked.
- **What it blocked was attribution and invitation.** "By Mattias" on a published song needs a
  display name; inviting somebody by addressing it to them needs an address. Those are most of what
  distinguishes a publishing platform from a scratchpad, so the cheap-looking choice quietly removed
  the product.
- **The distortion came from letting the classroom case set the foundation.** R4 chose anonymous-first
  to avoid the under-13 data-protection question, which was right *then* and hardened into an
  unexamined constraint on everything after it. A school is a **deployment mode** — a copy with
  sign-in switched off at the server, where nothing personal exists rather than existing under a
  promise — and not the shape the product has to take for everyone.

Anonymous stays fully supported and is still the default for a signed-out visitor. What you give up
by staying anonymous is durability and attribution, which is a real trade rather than a punishment.

❗**The scopes in §7.3 do not change.** `openid`, `email` and `profile` are exactly what this needs
and are exactly the three non-sensitive defaults — so storing a name and an email costs nothing at
the console and still triggers no verification review. If that ever stops being true, a sensitive
scope has crept in.

### 7.2 The project

1. <https://console.cloud.google.com> → **Select a project** → **New project** → name `Cimbaloop`.
   No organisation, no billing account. Sign-in needs neither.

### 7.3 The consent screen

**APIs & Services → OAuth consent screen.**

| Field | Value |
|---|---|
| User type | **External** |
| App name | `Cimbaloop` |
| User support email | your address |
| App logo | skip it — but see the note below; skipping it does *not* avoid brand verification |
| Application home page | `https://cimbaloop.com` |
| Privacy policy link | `https://cimbaloop.com/privacy` |
| Terms of service link | leave blank unless you want one |
| Authorized domain | `cimbaloop.com` |
| Developer contact | your address |

**Scopes: add none.** Leave `openid`, `email` and `profile` — the non-sensitive defaults — and add
nothing else. This is the load-bearing field on the page: those three need no verification review,
and *anything* else on the list turns publishing into a Google review with a demo video. If the
console starts asking you to justify a scope, one crept in.

Then **Publish app** → *In production*. While it sits in *Testing*, only email addresses you list as
test users can sign in, capped at 100 — fine for the countersign sessions, wrong for a real site.

❗**Publishing makes Branding report "your branding needs to be verified", and skipping the logo does
not prevent it.** This was written as though the logo were the trigger; it is not. Verification fires
on **External + published** *and* wanting an app **name or** logo on the consent screen, so it is
unavoidable for any real site and appeared here with no logo set. **It blocks nothing** — with only
the three non-sensitive scopes there is no review to pass and no user cap, and the sole consequence
is that the consent screen may show the domain instead of `Cimbaloop` until it clears. Nothing to
submit. The reason for still skipping the logo is narrower than the original claim: it is one more
asset to get reviewed for a name that reads fine on its own.

### 7.4 The client id

**APIs & Services → Credentials → Create credentials → OAuth client ID → Web application.**

| Field | Value |
|---|---|
| Name | `Cimbaloop web` |
| Authorized JavaScript origins | `https://cimbaloop.com` and `http://localhost:5173` |
| Authorized redirect URIs | **leave empty** |

Two things about that table:

- **`http://localhost:5173` is deliberate and safe.** Google permits `http` on `localhost` precisely
  so development works, and without it sign-in is untestable anywhere but production.
- **No redirect URIs**, because we use Google Identity Services' ID-token mode: the library hands the
  page a signed JWT in a callback and no browser navigation happens. Redirect URIs belong to the
  authorization-code flow, which needs a client *secret* and a server-side exchange. 🛑 **If the
  implementation ever seems to need the client secret, the design has drifted into the code flow** —
  stop and say so rather than pasting a secret into an env file.

Copy the **client ID** (`…apps.googleusercontent.com`). It is public — it ships in the bundle by
design. Send it to me and it goes in as `VITE_GOOGLE_CLIENT_ID`. **Do not send the client secret**;
we will not have a use for one, and if I have never seen it it cannot leak through me.

### 7.5 What the server will do with a token, so you can sanity-check it later

The browser gets a JWT. The server verifies it — signature against Google's published keys, `aud`
equal to our client id, `iss` equal to `accounts.google.com`, and unexpired — and only then derives
the actor id from `sub`. All four checks matter; the first three are the ones that are easy to leave
out and impossible to notice missing, since a forged token and a real one look the same to everything
downstream.

### 7.6 What was built, and the one thing you have to set

**Built 2026-08-08.** `POST /api/signin` takes the token, verifies it, and hands back a **session
secret of ours** — because a Google ID token lives about an hour, and presented as the credential it
would be a hard sign-out mid-session on a socket that then reconnects into a refusal loop. That
exchange is the only asynchronous step; everything after it is a synchronous lookup, which is what
keeps the socket handshake off the network.

Set **`CIMBALOOP_GOOGLE_CLIENT_ID`** on the server to the client id from §7.4. That is the whole
configuration — there is deliberately no second variable on the client, because the id the browser
offers a token under and the id the server checks `aud` against have to be the same value, and two
places is how they stop being. The page asks the server.

❗**Unset means no sign-in, and that is a supported mode rather than a broken one** — §8's S9, the
classroom switch. The boot banner says which it is, so an accident does not look like a choice.

❗**The privacy policy changed with it and is not yet deployed.** `apps/prototype/privacy.html` now
describes the account row *and* the per-device session row; `cimbaloop.com/privacy` still serves the
older text, which stays accurate only while nobody can sign in. **Deploy the page before setting the
client id**, not after — the order is the whole point, since setting it first is a live sign-in
button over a policy that does not describe it.

---

## 8 · What I build, in order, once §1–§7 are done

| | | Needs from you |
|---|---|---|
| ~~**S0.5**~~ | ~~Stop anonymous actors claiming ownership; migration frees the orphans~~ | ✅ done — freed 5 on production |
| ~~**P**~~ | ~~`privacy.html`, a build input, linked from the about modal~~ | ✅ done — live at `/privacy` |
| ~~**S3**~~ | ~~Google sign-in~~ | ✅ **built 2026-08-08** — `account` table, `session` table, named derivation, JWT verification, the exchange route, the credential slot on both doors, and the button. Needs `CIMBALOOP_GOOGLE_CLIENT_ID` set and the privacy page deployed (§7.6). ✅ **Exercised against real Google 2026-08-15**, locally on `localhost:5190` and on production — the suite signs its own tokens, so this is the only thing that could confirm the Cloud Console origins, the published-key fetch and the `aud` check against a token nobody in this repo minted |
| **S1** | The access panel — private/link toggle, grant list | S3 |
| **S2b** | The sharing axis — private / link-edit / link-view / public+fork | S1 |
| **S8** | Licence on a song, attribution on a published one | S3 |
| **S4** | Invitations — mint, redeem, revoke | S3 |
| ~~**M**~~ | ~~Host the sample pack and set `VITE_CIMBALOOP_SAMPLES` on the box~~ | ✅ **SETTLED 2026-08-26 — `docs/SAMPLES.md`, D29: we do NOT host it.** Tidal's maintainer has said in public that *"the provenance of the contents of Dirt-Samples is largely unknown"*, so mirroring it would make us the redistributor of unlicensed audio, to a school, from our own domain — and **linking is not that act**. What §9.4's argument actually owed is a check: **`npm run preflight`** fetches the manifest, the canary and the first variant of all 42 offered sounds and times each against `COLD_LEAD`. Run it on a school machine, on their wifi, **before** a class sits down. `VITE_CIMBALOOP_SAMPLES` stays, and the preflight takes a pack address as its argument, so it is also the acceptance test for a mirror if one is ever built (§4.2) |
| **X** | 🛑 **A classroom gets its OWN relay** — own process, own SQLite file, own `CIMBALOOP_TOKEN`, `CIMBALOOP_ANONYMOUS_ONLY=1`. **D28, 2026-08-26, `docs/PERIMETER.md`.** Not a scaling decision: `/api/shelf` is a property of the relay and takes **no scoping parameter**, so a class sharing a relay with the public site shares a shelf with it — pupils get whatever strangers left on `cimbaloop.com`, strangers get the class's work with `visitor.edit` and `visitor.write` true. Costs a second unit and a second address and no code | a second box, when a pilot is booked |
| ~~**S9**~~ | ~~`CIMBALOOP_ANONYMOUS_ONLY` — the classroom switch~~ | ✅ **built 2026-08-25**. Set it and this deployment has no accounts *on purpose*: the client id is collapsed to `null` at the top of `httpApi`, so `/api/signin` refuses 501 even with `CIMBALOOP_GOOGLE_CLIENT_ID` also set, and `/api/me` carries `anonymous: true`. ❗**The point is the third state**, `off and undeclared` — sign-in was already switchable off by *losing* the client id, which every layer reported correctly and which therefore made a broken relay look like a finished one. Boot now warns on that case with the remedy in it, and the header says *"sign-in not configured"* rather than *"no sign-in here"*. `classroom.test.ts`, negative control first |

❗**S3 moved to the front, and S0.5 is why.** Ownership now requires a credential that can come back,
and nothing mints one — so **private, grants, licence and attribution are all unreachable in
production**, not merely un-built. Owner-only routes are dead code until sign-in ships, which is also
why `access.test.ts` has to seed ownership through `db` and says so. Everything else waits on S3
because everything else is a thing an owner does.

---

## 9 · Three things that are true and unwelcome

### 9.1 🛑 The perimeter token ships inside the client bundle

`VITE_CIMBALOOP_TOKEN` is substituted by Vite into the JavaScript as a **string literal**. Anyone who
loads `https://cimbaloop.com` can read it out of the bundle in about fifteen seconds.

Measured rather than assumed, because `config.ts` reads it through an optional chain
(`import.meta.env?.VITE_CIMBALOOP_TOKEN`) rather than the exact member expression Vite's textual
substitution documents — so the reasonable guess was that it might *not* be inlined. Building with a
marker settles it:

```
$ VITE_CIMBALOOP_TOKEN=MARKER_TOKEN_9f2c1a08b7 npm run build
$ grep -roh '.\{60\}MARKER_TOKEN_9f2c1a08b7' apps/prototype/dist
turn e===`VITE_CIMBALOOP_SERVER`?`https://example.invalid`:`MARKER_TOKEN_9f2c1a08b7`}catch{return}
```

❗The `https://example.invalid` in that captured output is the server value the run happened to have.
Since 2026-08-09 `apps/prototype/.env.production` carries `https://cimbaloop.com`, so a repeat of this
command prints that instead. **The marker is what the test is about**; the neighbouring literal is
scenery, and only its *presence* matters — it is the proof that both values are inlined the same way.

Vite replaces `import.meta.env` wholesale with an object literal, so the optional chain makes no
difference. One occurrence, in `assets/loop-*.js`, in clear.

So on a public site the token is not an access control on people — it is a filter against crawlers,
scanners and anything that never executes the page. That is a real and useful thing, and it is not
what "shared secret" sounds like.

What this means concretely: **once the site is public, the entire weight of access control falls on
the project id being a 64-bit capability and on `access.ts`'s matrix.** For `link` projects that is
exactly the posture that was designed and it holds up. For `private` it does not — a private project
is only private from someone who does not hold the id, and today an owner is a tab that will close.

This is not a reason to delay; it is the argument for the order in §8. **Private does not mean much
until S3 lands**, and after S3 it means what it says. Do not put anything on this server before then
that would be a problem to lose or a problem to leak.

✅ **Followed up 2026-08-26, `docs/PERIMETER.md` — D28.** S3 landed 2026-08-15 and D27 on 2026-08-25,
so the caveat in the paragraph above is discharged and the answer to *does the bundled token matter
at school scale* is **no**: extracting it grants nothing that loading the page grants, and every
pupil holds it legitimately. ❗What that pass found instead is that **`/api/shelf` is a property of
the relay** — no class, no room, no scoping parameter — so the mitigation a school needs is a
**second relay**, not a better token. The classroom deployment's token should still be its own, so
that a leak from either is not a leak of both.

### 9.2 A public site is not a public repo, but it is still public

The scope guardrail says not to show the studio to the Strudel community during the PoC, and the
reason is specific: outside *contributions* would create a set of copyright holders whose unanimous
consent relicensing would then need. A website creates no contributors and the repo stays private, so
the guardrail is not breached by deploying.

❗**That sentence turned out to be the whole of B1's answer**, 2026-08-25. Because the guardrail is
about *contributions* rather than about visibility, complying with the AGPL — which requires
accepting none — does not breach it either. D26 and `docs/LICENCE.md` are where that argument lives;
this paragraph is where it was already written down and nobody had read it that way.

What a public address does create is attention. The proportionate answer is the same posture the app
already takes toward songs — **reachable by address, not advertised**:

- ✅ a `robots.txt` disallowing everything — `apps/prototype/public/robots.txt`, live and served.
  It is a request honoured by well-behaved crawlers and by nothing else, so it is not access control
  and is not doing the work of any
- ❗**`/privacy` is the one carve-out, added 2026-08-21** — `Allow: /privacy`, above the disallow.
  It is the page Google's consent screen points at (§7), and somebody deciding whether to trust this
  thing has to be able to find the promise made to them without already being inside the app. The
  studio stays unadvertised; the policy does not. `Allow` is a prefix, so it covers `/privacy` and
  `/privacy.html` both — `try_files {path} {path}.html` serves the same file at each, and naming only
  the clean URL would leave the other blocked. `privacy.test.ts` pins the pair **and** the control
  that nothing else is carved out, because a blanket disallow is what a tidy-up would restore
- ❗**`/source` is deliberately *not* a second carve-out**, added 2026-08-25 with the licence (D26).
  It is the AGPL's offer of Corresponding Source, and §13 names *users interacting with the program*
  — which is who reaches it, from the About panel, having already been served the code. A crawler is
  not a recipient and is owed nothing, so the disallow stands and `privacy.test.ts`'s control that
  `Allow: /privacy` is the only exception stays green. **Complying with the licence and advertising
  the studio are separate acts**, and this is the line between them
- don't link it from anywhere, don't post it
- ✅ **`board.html` and `soak.html` are no longer build inputs, 2026-08-28.** Neither was harmful
  — one is the abandoned game board, one is the R0 soak harness — but they are internal, and this
  sentence had said *"I will drop them from the production build unless you want them reachable"*
  since 2026-08-12 while every deploy went on publishing them. `vite.config.ts` now names the three
  public pages and nothing else, so the build emits three html files and no board or soak chunk at
  all. ❗**The dev server is untouched and that is the point** — it serves every html file in `root`
  whatever `input` says, so `npm run soak` and `npm run prototype` still reach both, measured on
  5190 rather than assumed. ❗**The removal needed a guard of its own**, because a page missing from
  the build is invisible in dev and shows up only as a 404 on the deployed site: `pages.test.ts`
  requires every html file on disk to be either an input or a **named** internal page, so the next
  public page cannot be silently unshipped and a deleted internal one cannot leave a stale
  exemption. Both negative controls run red — re-adding `board` to `input`, and an unclassified
  `gallery.html`

None of this is security. It is not pretending to be.

### 9.3 The box is holding songs nobody made, and the next deploy stops it happening again

Counted on production 2026-08-09: **43 rows nobody created on purpose** — unowned, zero events, all
named `first beat`, visibility `link`. Recounted 2026-08-11: **64, and every single song on the box
is one of them.** Nothing was wrong on screen; they were found by looking at the database.

✅ **Stopped 2026-08-12 at 75 rows**, by the deploy at the top of this file. The paragraph below is
kept in the present tense because it is the diagnosis, and because the count is the measure of how
long a defect nobody could see stayed unfixed: 43 → 64 → 75 is three weeks of arrivals turned into
authors. The rows themselves are still there; removing them is the next paragraph.

🛑 **This was still happening, and would have kept happening until a deploy.** The bundle serving
`cimbaloop.com` is `Last-Modified: 2026-08-09 07:55` — it predates U1, so it is still the build where
`App` *is* the editor. Checked rather than assumed: the deployed JavaScript contains no
`Nothing here yet` (U2's empty shelf), no `Making you a song` (U5's `/new`) and no `Somebody sent you`
(U5's copy card). **Every visit to the live site mints one**, including the owner's own visits to look
at the problem — the newest row when this was written was minutes old.

❗**It is not the tests, and that was worth establishing rather than assuming.** No test in this repo
names a live host; the browser gates run against a throwaway relay on `127.0.0.1` with `CIMBALOOP_DB`
pointed at a scratch file, and the repo-root `cimbaloop.sqlite` holds zero rows. A harness that wrote
to production would be a much worse defect than this one, so the question deserved a check.

**The cause was a page load.** `App` was the editor, so every boot mounted one, and an editor joins
the room named by the document it holds — which on a first-ever visit is `starterSong()`, a
`projectId` that has never been written. The join answered `fault: 'missing'`, and the adopt effect
created the project, exactly as it is supposed to when a browser is holding its own unpublished song.
Every step correct; the chain just started somewhere nobody chose.

**Fixed as of the U1/U2 build**, where `/` became a real page and stopped mounting an editor. Because
that was a side effect rather than the point, it is now held down deliberately:
`route.test.ts` asserts the editor is mounted by exactly one route branch and that it is the one
naming a song, and `scripts/firstboot.mjs` boots a never-used browser profile against a throwaway
relay and reads the **server's** count — with pressing `+ New song` as its control, since "0 songs"
is also what a harness asking the wrong URL says. Ten checks, all green 2026-08-11.

✅ **Deleted 2026-08-12 on the owner's go-ahead. 75 → 0**, and a fresh headless browser has since
loaded `https://cimbaloop.com` and left nothing behind — with the shelf's own *"Nothing here yet"*
read out of the rendered page as the control, since zero rows is also what a browser that never
loaded produces. Backup `before-purge-2026-08-12-081217.sqlite`, plus the two `pre-deploy-*` copies
either side. The service was stopped for the delete rather than written under: SQLite would have
serialised it, but "one process, one file" is a bound this project enforces rather than assumes.

❗**"Byte-identical to a starter song" is not a test that can pass, and finding that out was the
whole job.** `starterSong()` mints an id for every track, part, section and occurrence, so 75 copies
of one song are 75 distinct documents — and `project_head.document` differs again in `savedAt`. Two
cheaper comparisons both gave *wrong* answers before the right one: normalising ids with a regex left
20 groups, which is just the order `Object.values(parts)` came out in; and diffing the two JSON texts
element-by-element reported dozens of `"on": true` vs `"on": false`, which is what a **misaligned**
text diff always reports. Either would have supported "these have been edited — do not delete", and
one of them nearly did.

What actually settles it is rebuilding each song **keyed by content instead of by id**: join tracks to
parts through the section, drop every minted id, sort. That gives **1 distinct song across all 75** —
`x...x...` / `..x...x.` / `xxxxxxxx` / a held bass, note for note, nobody's edit anywhere. Three
controls say the comparison can tell songs apart at all: flip one cell, change one gain, change the
name — each reads as a different song. `updated_at` moves on every row, which looks like an edit until
you notice the gap is 0.3–6 seconds: that is the adopt-then-save at boot, not a person.

The rule for next time: **match on emptiness, not on sameness.** Zero events, no owner, `sequence = 0`,
no grants, no invitations, and created before the deploy that fixed it — every one of those is a fact
about the row rather than a claim about the bytes, and none of them needed a normaliser to be right.
Not the name, either: `first beat` is what the real button makes too.

---

### 9.4 🛑 Every sound in this app is a file on `raw.githubusercontent.com`

`audio.ts` registers `github:tidalcycles/dirt-samples/main` — 218 names, 2 038 files, measured
2026-08-04. **`samples()` registers URLs; it does not fetch audio.** The buffer is fetched by the
*first trigger* of each sample, which means a network problem does not surface at boot where the
canary would catch it. It surfaces one row at a time, minutes later, as `took too long` in the
console and silence in the room — this subsystem's signature failure, arriving through the network
instead of through a name.

Two deployments where the default cannot be relied on, and they are the same deployment:

- **A school network that filters or throttles GitHub.** Nothing in the app says *"GitHub is
  blocked"*, because nothing in the app knows; a pupil sees an editor that works and makes no sound.
- **Twenty-five machines with cold caches inside the same minute.** Every one of them fetches every
  sample it plays, from a host with no relationship to us and no commitment to us.

✅ **Answered 2026-08-26 — `docs/SAMPLES.md`, D29 — and not the way this section assumed.** The mirror
is not built and will not be: `Dirt-Samples` carries no licence and its own maintainer says the
provenance is unknown, so hosting it is a stronger act than the one D26 settled. **Run
`npm run preflight` on a school machine instead**, on their wifi, before a class sits down — it
fetches the manifest, the canary and the first variant of all 42 offered sounds and times each
against `COLD_LEAD`, which is the number that decides whether a cold hit plays at all.

`VITE_CIMBALOOP_SAMPLES` is the answer if a mirror is ever built: set it to a self-hosted
`strudel.json` and nothing leaves the building. Unset it is the vendored default, which is the shipping configuration and is tested as such
(`audio.test.ts`, the control first). A blank value falls back rather than through — `VITE_X=` is far
easier to produce from a deploy template than an unset variable, and passing `''` to superdough
requests the current page, which resolves and registers nothing.

❗**A wrong address is caught by the canary and the message names it**, because a deployment that
overrode the pack needs to be told which pack failed — the default is the one address it did not use.

❗**This is not the same problem as pinning.** The default is a moving branch, and `extract-samples.mjs
--check` is what notices upstream drift; §9.4 is about reachability. A mirror fixes both, which is
the argument for taking it before a classroom pilot rather than after one.

---

## 10 · `scripts/deploy.sh` — the second and every later deploy

The first deploy was §1–§7 by hand, and that was right: a checklist you have executed once is the
only kind you can automate honestly. From here it is one command, run **on the box**:

```bash
ssh root@89.167.123.78 'bash /srv/cimbaloop/app/scripts/deploy.sh'
```

It is §4.1 and §5 written down, plus the two things a hand-run deploy skips when it is going well:
the neighbour baseline, and the rollback.

| Step | Why it is in the script rather than in your head |
|---|---|
| Read `CIMBALOOP_TOKEN` from `/etc/cimbaloop.env` | A build without it ships a client that cannot talk to the relay, and the page still loads |
| `VACUUM INTO` a pre-deploy backup | `cp` on a WAL database catches the main file and the `-wal` at different instants. Not a substitute for §6's daily job — insurance against *this* deploy |
| `git fetch` + `reset --hard origin/main` | Records the previous commit first; that is what the rollback is |
| `npm ci` + `npm run build` | ❗The relay reads its source at start, the client does not. A restart without a build leaves people on yesterday's editor against today's server |
| `systemctl restart cimbaloop.service` | `migrate()` runs here — additively, idempotently |
| `git archive` the deployed commit into `dist/source.tar.gz` | 🛑 The AGPL's offer of Corresponding Source (D26). From the **commit**, not the tree, and inside `build()` because `emptyOutDir` wipes `dist/` — the prefix names the commit, which is what a recipient pairs against the sha the About panel prints |
| §5's checks, plus `/privacy`, `/source`, `/source.tar.gz` and `/s/<id>` | `/privacy` is outside the SPA fallback, so it answers when the bundle is broken; the two `/source` checks are separate because the page and the archive fail separately; `/s/<id>` is the fallback itself, which is what a Caddy that has not learned the routes gets wrong |
| Compare the other five sites against their baseline | 🛑 This box is not ours alone |

**It never deploys the database.** The schema is `migrate()`'s to change; nothing in the script
copies, restores, moves or deletes `/var/lib/cimbaloop/cimbaloop.sqlite`. A deploy that shipped a
`.sqlite` would overwrite everything anyone had made since that file was built, and the daily backup
would faithfully record the overwrite.

**It never touches `/etc/caddy/Caddyfile`.** It only reads Caddy, by asking the neighbours whether
they still answer as they did. A Caddy change stays a deliberate, backed-up, `caddy validate`d,
`systemctl reload`ed act.

### 10.1 The rollback, and why there is a drill

If any check fails, the script resets to the previous commit, **rebuilds**, restarts and re-verifies,
then exits non-zero saying which of the two happened: rolled back to something that works, or rolled
back and that failed too.

❗**That branch only runs when the site is already broken**, which is not a state anyone will
manufacture on production to find out whether the recovery works — so it would be the one path that
ships untested. `scripts/deploy-drill.sh` runs it: two real git repositories in a temporary
directory, stub `systemctl`/`npm`/`curl` on `PATH`, and a `curl` **whose answer depends on which
commit is checked out**, so a bad commit fails its checks and the same checks pass again once the
script has put the good one back. Three cases and their controls — a good commit, a bad one, and a
neighbour that moved while ours all passed.

```bash
bash scripts/deploy-drill.sh     # 16 assertions, touches nothing real
```

It has already earned it twice. It caught `grep -oP` — the spelling §4.1 gives by hand — refusing to
run under a non-UTF-8 locale, which is exactly the environment a cron entry or a bare ssh session
hands you; the script uses `sed` now. And the first version of the drill flipped a neighbour's status
code after `sleep 1`, a race it can lose in *both* directions, so the flip is keyed to which probe is
running rather than to when it happened.

Checks can also be run alone, against any origin, which is how you find out they can go red:

```bash
bash scripts/deploy.sh verify                                   # production
CIMBALOOP_ORIGIN=https://tremoriq.com bash scripts/deploy.sh verify   # must fail
```

### 10.2 Why not GitHub Actions

The repo is private, the box already has a read-only deploy key, and the build must happen **on the
box** because `VITE_CIMBALOOP_TOKEN` comes out of `/etc/cimbaloop.env` — a runner would need that
secret copied into GitHub, which is a second place for it to live and a second place to leak from.
An Action would also have to reach the box to restart the service, which means either a deploy
credential in GitHub or a webhook listener. Both are more moving parts than one ssh command, for a
project with one deployer. Revisit it when there are two.
