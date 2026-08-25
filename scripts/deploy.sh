#!/usr/bin/env bash
#
# Deploy Cimbaloop on the box. Run as root, ON the box:
#
#     ssh root@89.167.123.78 'bash /srv/cimbaloop/app/scripts/deploy.sh'
#
# It is the written form of what `docs/DEPLOY.md` §4.1 and §5 say to do by hand, plus the two
# things a hand-run deploy is most likely to skip: the neighbour baseline and the rollback.
#
# ❗**It never touches the database.** The schema is `migrate()`'s to change, and `migrate()` runs
# when the service starts — additively and idempotently. Nothing here copies, moves, restores or
# deletes `/var/lib/cimbaloop/cimbaloop.sqlite`; a deploy that shipped a `.sqlite` would overwrite
# whatever anybody had made since the file was last built, which is the one loss no backup schedule
# shortens, because the backup would faithfully record the overwrite.
#
# ❗**It never touches `/etc/caddy/Caddyfile`.** This box serves five other production sites and
# their blocks are bytes nobody has edited. If a deploy needs a Caddy change, that is a separate,
# deliberate, backed-up act — `caddy validate` then `systemctl reload`, never `restart`. The script
# only *reads* Caddy, to prove the neighbours still answer as they did before.
#
# ❗**The build is not optional.** The relay reads its source at start; the client does not. A
# deploy that restarts the service and forgets `npm run build` leaves people running yesterday's
# editor against today's server — the failure that looks like nothing happened.
set -euo pipefail

# ❗**Every path is overridable, and that is what makes the rollback testable.** The path this
# script must not get wrong is the one that only runs when a deploy has already failed — and on the
# real box there is no way to reach it without breaking the site first. `scripts/deploy-drill.sh`
# points these at a scratch directory with stub commands and drives both outcomes, which is the only
# reason anyone has ever seen the rollback branch execute.
APP=${CIMBALOOP_APP:-/srv/cimbaloop/app}
USER_NAME=${CIMBALOOP_USER:-cimbaloop}
SERVICE=${CIMBALOOP_SERVICE:-cimbaloop.service}
ENV_FILE=${CIMBALOOP_ENV_FILE:-/etc/cimbaloop.env}
ORIGIN=${CIMBALOOP_ORIGIN:-https://cimbaloop.com}
DB=${CIMBALOOP_DB_FILE:-/var/lib/cimbaloop/cimbaloop.sqlite}
BACKUPS=${CIMBALOOP_BACKUPS:-/var/backups/cimbaloop}

# The other tenants. Their codes are recorded before anything moves and compared after — and note
# that two of these are *healthy* 404s, so "did I break it" is not answerable by counting 200s.
NEIGHBOURS=(https://tremoriq.com https://api.tremoriq.com https://yoshimi.se https://provprepp.se https://edgar.filingalarm.com)

say() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
die() { printf '\n\033[31mFAILED: %s\033[0m\n' "$*" >&2; exit 1; }

code() { curl -s -o /dev/null -w '%{http_code}' --max-time 15 "$1" || echo 000; }

probe_neighbours() {
  local out=()
  for host in "${NEIGHBOURS[@]}"; do out+=("$host=$(code "$host")"); done
  echo "${out[*]}"
}

verify() {
  # §5, in the order that isolates which layer broke.
  local tls health api privacy route source_page source_tar
  tls=$(code "$ORIGIN/")
  [ "$tls" = 200 ] || { echo "TLS/static: $tls"; return 1; }

  health=$(curl -s --max-time 15 "$ORIGIN/api/health" || true)
  case "$health" in
    *'"ok":true'*) ;;
    # Truncated: when this fails it is usually because something served an HTML page here, and
    # printing the whole document buries the one line saying which check failed.
    *) echo "health: ${health:0:200}"; return 1 ;;
  esac
  # `protectedApi:false` means the token did not take, which is a *silent* opening of the perimeter:
  # every page still works, and so does everybody else's.
  case "$health" in
    *'"protectedApi":true'*) ;;
    *) echo "the API is UNPROTECTED: $health"; return 1 ;;
  esac

  api=$(code "$ORIGIN/api/projects")
  [ "$api" = 401 ] || { echo "unauthenticated /api/projects: $api, want 401"; return 1; }

  # /privacy is deliberately outside the SPA fallback, so it renders even when the build is broken —
  # which makes it the one check that says something the others cannot.
  privacy=$(code "$ORIGIN/privacy")
  [ "$privacy" = 200 ] || { echo "/privacy: $privacy"; return 1; }

  # 🛑 **The source offer, and both halves of it.** This app is AGPL-3.0-or-later because the bundle
  # contains Strudel, so the archive is not a nice-to-have link — it is the obligation the licence
  # attaches to serving the page at all (`docs/LICENCE.md`). The page and the file are checked
  # separately because they fail separately: the page is a build input and goes missing when
  # `vite.config.ts` changes, the archive is written by `build()` and goes missing when `dist/` is
  # rebuilt by something that is not this script. Either one alone reads as fine.
  source_page=$(code "$ORIGIN/source")
  [ "$source_page" = 200 ] || { echo "/source: $source_page — the licence offer is not being served"; return 1; }
  source_tar=$(code "$ORIGIN/source.tar.gz")
  [ "$source_tar" = 200 ] || { echo "/source.tar.gz: $source_tar — the offer points at nothing"; return 1; }

  # A real route through the fallback. `/s/<id>` must be the app, not a 404: it is the whole of
  # what the Caddy `@app` matcher exists for, and it is the check that fails when a build lands
  # against a front that has not learned the routes.
  route=$(code "$ORIGIN/s/deploy-probe")
  [ "$route" = 200 ] || { echo "/s/<id>: $route, want the app"; return 1; }

  return 0
}

# `deploy.sh verify` runs §5 and the neighbour probe against $CIMBALOOP_ORIGIN and nothing else —
# no root, no checkout, no build. It exists so the checks can be exercised (including against a
# deliberately wrong origin, which is how you find out they can fail) without a deploy to hang them
# on. A check nobody has ever seen go red is a check nobody has tested.
if [ "${1:-}" = verify ]; then
  say "Verify $ORIGIN"
  verify || die "checks failed against $ORIGIN"
  echo "→ every check passes"
  say "Neighbours"
  probe_neighbours
  exit 0
fi

[ "$(id -u)" = 0 ] || die "run as root — this needs systemctl and sudo -u $USER_NAME"
[ -d "$APP/.git" ] || die "$APP is not a checkout"
[ -r "$ENV_FILE" ] || die "$ENV_FILE is missing; §3.1 has not been done"

# ❗`sed`, not `grep -oP`. The PCRE look-behind that `DEPLOY.md` §4.1 spells by hand is a GNU
# extension that refuses to run under a non-UTF-8 locale — `grep: -P supports only unibyte and
# UTF-8 locales` — and a deploy script is exactly the thing that gets run from a cron entry or an
# ssh session with a different environment from the shell it was written in. It fails safe here (no
# token, no build) but it fails for a reason that has nothing to do with the deploy.
TOKEN=$(sed -n 's/^CIMBALOOP_TOKEN=//p' "$ENV_FILE" | head -1)
[ -n "$TOKEN" ] || die "no CIMBALOOP_TOKEN in $ENV_FILE — the build would ship a client that cannot talk to the relay"

say "Neighbour baseline"
BEFORE=$(probe_neighbours)
echo "$BEFORE"

say "Backup before anything moves"
# VACUUM INTO, not `cp`: the file is in WAL mode and a plain copy catches the main file and the
# `-wal` at different instants. This is insurance against the deploy, not the daily backup.
install -d -o "$USER_NAME" -g "$USER_NAME" "$BACKUPS"
STAMP=$(date +%F-%H%M%S)
if [ -f "$DB" ]; then
  sudo -u "$USER_NAME" env -C "$APP" npm run backup -w @cimbaloop/server -- \
    "$DB" "$BACKUPS/pre-deploy-$STAMP.sqlite" \
    || die "backup failed — refusing to deploy over a database I could not copy"
  echo "→ $BACKUPS/pre-deploy-$STAMP.sqlite"
else
  echo "no database yet; nothing to back up"
fi

cd "$APP"
# Every git call goes through the owning user. Run as root in a directory root does not own, git
# refuses with `detected dubious ownership` — and it refuses *some* commands and not others, so a
# script that mixes the two fails halfway rather than at the start.
git_() { sudo -u "$USER_NAME" git -C "$APP" "$@"; }

PREV=$(git_ rev-parse HEAD)
say "At $PREV"

say "Pull"
git_ fetch --prune origin
git_ reset --hard origin/main
NEXT=$(git_ rev-parse HEAD)
if [ "$PREV" = "$NEXT" ]; then
  echo "already at origin/main; rebuilding anyway, since a half-finished deploy leaves the same tree"
else
  echo "$PREV → $NEXT"
  # Caddy is a human decision, not something a deploy performs — but the deploy notes changing
  # between two commits usually means a step was added that this script does not know about.
  if ! git_ diff --quiet "$PREV" "$NEXT" -- docs/DEPLOY.md; then
    printf '\033[33mNote: docs/DEPLOY.md changed between these commits. Read the diff — a new\n'
    printf 'manual step will not appear in this script by itself.\033[0m\n'
  fi

  # 🛑 **The deploy counter is a ratchet, and this is the path traffic takes.**
  #
  # `version.json` carries two numbers: `build` moves on every commit (the pre-commit hook), `deploy`
  # moves only when somebody is about to ship. The page prints both, so "is what I am looking at what
  # we last shipped" is answerable at a glance — but only if the number is *true*, and a number
  # nobody is forced to move is a number that stops moving.
  #
  # Compared against the same file at the commit this box was already on, so there is no extra state
  # to keep and no way for the two to disagree. Refuses rather than ticking on your behalf: the
  # counter belongs in the commit, and a deploy that edits the tree it deployed is a tree nobody can
  # reproduce.
  read_deploy() { node -e 'const s=require("fs").readFileSync(0,"utf8");process.stdout.write(String(JSON.parse(s).deploy))' 2>/dev/null; }
  DEPLOY_PREV=$(git_ show "$PREV:version.json" 2>/dev/null | read_deploy || echo 0)
  DEPLOY_NEXT=$(git_ show "$NEXT:version.json" 2>/dev/null | read_deploy || echo 0)
  : "${DEPLOY_PREV:=0}" "${DEPLOY_NEXT:=0}"
  if [ "$DEPLOY_NEXT" -le "$DEPLOY_PREV" ]; then
    die "the deploy counter did not move ($DEPLOY_PREV → $DEPLOY_NEXT). On your machine:
    node scripts/tick.mjs deploy && git commit -am 'deploy N' && git push
  Then run this again. The number on the page is a claim about what is live; it has to be earned."
  fi
  echo "deploy $DEPLOY_PREV → $DEPLOY_NEXT"
fi

build() {
  local at="$1"
  say "Install and build at $at"
  sudo -u "$USER_NAME" npm ci
  sudo -u "$USER_NAME" env \
    VITE_CIMBALOOP_SERVER="$ORIGIN" \
    VITE_CIMBALOOP_TOKEN="$TOKEN" \
    npm run build
  [ -f apps/prototype/dist/index.html ] || die "build produced no dist/index.html"

  # 🛑 **The AGPL's offer of Corresponding Source, and it is part of the deploy rather than beside
  # it.** Cimbaloop is AGPL-3.0-or-later because the client bundle contains Strudel (see
  # `docs/LICENCE.md`), so every person served this site is owed the source of *what they were
  # served*. `/source` is the page that says so; this is the file it hands over.
  #
  # ❗**`git archive "$at"`, not a copy of the working tree.** It reads the commit, so the archive
  # cannot be a different version of the software from the one being built one line above — the two
  # take the same `$at`, which is why the rollback path produces the previous commit's source
  # without anybody remembering to. A `tar` of the checkout would be right almost always and wrong
  # exactly when somebody left an edit in the tree, which is the case a recipient cannot detect.
  #
  # ❗**The prefix names the commit**, and the About panel prints the same short sha for the running
  # build. That pairing is the recipient's own check that the source is the source they were served,
  # and it costs one flag.
  #
  # ❗**`corpus/` is excluded by `.gitattributes` (`export-ignore`), not by a flag here.** A rule
  # spelled in the script is a rule the next script does not have; spelled in the tree it travels
  # with the commit, and `source.test.ts` reads it from there.
  #
  # ❗Written after `vite build`, because `emptyOutDir` wipes `dist/` — the ordering is the whole
  # reason this lives inside `build()` rather than after it.
  local short
  short=$(sudo -u "$USER_NAME" git -C "$APP" rev-parse --short "$at")
  sudo -u "$USER_NAME" git -C "$APP" archive \
    --format=tar.gz \
    --prefix="cimbaloop-$short/" \
    -o apps/prototype/dist/source.tar.gz \
    "$at" \
    || die "could not build the source archive — /source would 404 and that is a licence obligation, not a broken link"
  [ -s apps/prototype/dist/source.tar.gz ] || die "the source archive is empty"
  echo "→ source offer: dist/source.tar.gz (cimbaloop-$short, $(du -h apps/prototype/dist/source.tar.gz | cut -f1))"
}

build "$NEXT"

say "Restart the relay"
# `restart`, not `reload` — this is our unit, not Caddy's. `migrate()` runs here.
systemctl restart "$SERVICE"
sleep 2
systemctl is-active --quiet "$SERVICE" || die "$SERVICE did not come up — journalctl -u $SERVICE -n 50"

say "Verify"
if verify; then
  echo "→ every check passes"
else
  say "ROLLING BACK to $PREV"
  git_ reset --hard "$PREV"
  build "$PREV"
  systemctl restart "$SERVICE"
  sleep 2
  if verify; then
    die "the new commit failed its checks; rolled back to $PREV, which passes"
  fi
  die "the new commit failed its checks AND the rollback to $PREV also failed — this is a manual recovery, start with: journalctl -u $SERVICE -n 100"
fi

say "Neighbours, after"
AFTER=$(probe_neighbours)
echo "$AFTER"
if [ "$BEFORE" != "$AFTER" ]; then
  printf '\033[31mThe other sites on this box changed:\n  before %s\n  after  %s\033[0m\n' "$BEFORE" "$AFTER" >&2
  die "a Cimbaloop deploy must be invisible to them"
fi

say "Deployed $NEXT"
git_ --no-pager log -1 --format='%h %s (%ci)'
