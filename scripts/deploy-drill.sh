#!/usr/bin/env bash
#
# The drill for `scripts/deploy.sh` — run it anywhere, it touches nothing real.
#
# ❗**It exists for the rollback branch.** Every other line of `deploy.sh` runs on an ordinary
# deploy and is therefore exercised by using it; the rollback runs only after the site is already
# broken, which is not a state anyone will manufacture on the box to find out whether the recovery
# works. So the recovery is driven here instead: two real git repositories, stub commands on `PATH`,
# and a `curl` whose answer depends on **which commit is checked out** — so a bad commit fails its
# checks and the same checks pass again once the script has put the good one back, exactly as they
# would in production.
#
# Three runs, and the last two are the controls:
#
#   1. a good commit           → deploys, no rollback
#   2. a bad commit            → deploys, fails verify, rolls back, and says so
#   3. a neighbour that moved  → refuses, even though our own checks all passed
#
# Run: bash scripts/deploy-drill.sh
set -euo pipefail

HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
DRILL=$(mktemp -d)
trap 'rm -rf "$DRILL"' EXIT

pass=0
fail=0
ok()  { printf '  \033[32mok\033[0m   %s\n' "$*"; pass=$((pass + 1)); }
no()  { printf '  \033[31mNO\033[0m   %s\n' "$*"; fail=$((fail + 1)); }

# ---------------------------------------------------------------- the fake world

mkdir -p "$DRILL/bin" "$DRILL/state"
export PATH="$DRILL/bin:$PATH"

cat > "$DRILL/bin/id" <<'EOF'
#!/usr/bin/env bash
[ "${1:-}" = -u ] && { echo 0; exit 0; }
exec /usr/bin/id "$@"
EOF

# `sudo -u NAME rest...` → just run rest. The drill is not testing privilege drop; it is testing
# control flow, and running as ourselves is what lets it run at all.
cat > "$DRILL/bin/sudo" <<'EOF'
#!/usr/bin/env bash
[ "${1:-}" = -u ] && shift 2
exec "$@"
EOF

cat > "$DRILL/bin/systemctl" <<'EOF'
#!/usr/bin/env bash
echo "systemctl $*" >> "$DRILL_STATE/systemctl.log"
exit 0
EOF

cat > "$DRILL/bin/install" <<'EOF'
#!/usr/bin/env bash
# Only the `-d -o u -g g DIR` form is used, and ownership is meaningless here.
mkdir -p "${!#}"
EOF

cat > "$DRILL/bin/sleep" <<'EOF'
#!/usr/bin/env bash
exit 0
EOF

cat > "$DRILL/bin/npm" <<'EOF'
#!/usr/bin/env bash
case "$1 ${2:-}" in
  "ci ")        echo "npm ci" >> "$DRILL_STATE/npm.log" ;;
  "run build")  echo "npm build $(git rev-parse --short HEAD 2>/dev/null)" >> "$DRILL_STATE/npm.log"
                mkdir -p apps/prototype/dist && echo '<!doctype html>' > apps/prototype/dist/index.html ;;
  "run backup") echo "npm backup" >> "$DRILL_STATE/npm.log"
                # `run backup -w @cimbaloop/server -- SRC DST`
                cp "$6" "$7" ;;
  *) echo "drill: unexpected npm $*" >&2; exit 99 ;;
esac
EOF

# ❗**The stub that makes this a real test.** It answers from the commit that is *checked out*, so
# "the site is broken" and "the site is fine" are consequences of the deploy rather than of a flag
# the drill flips at the right moment. A stub keyed to call-order would pass against a script that
# rolled back to the wrong commit.
cat > "$DRILL/bin/curl" <<'EOF'
#!/usr/bin/env bash
url=""
body=0
for a in "$@"; do case "$a" in http*) url=$a ;; esac; done
case " $* " in *" -o /dev/null "*) body=0 ;; *) body=1 ;; esac

sha=$(git -C "$DRILL_APP" rev-parse HEAD 2>/dev/null || echo none)
broken=$(cat "$DRILL_STATE/broken" 2>/dev/null || echo none)

# The neighbours answer from a file, so "somebody else's site moved" is drillable too.
#
# ❗**Counted, not timed.** The first version flipped the file from the drill after `sleep 1`, which
# is a race the drill can lose in both directions — with stub commands the whole deploy can finish
# inside the sleep, and then the "after" probe reads the *unflipped* file and the assertion fails
# for a reason that has nothing to do with the script under test. There are exactly five
# neighbours, so calls 1–5 are the baseline and 6–10 are the comparison, and the flip is a property
# of *which probe this is* rather than of when it happened to run.
case "$url" in
  *tremoriq.com*|*yoshimi.se*|*provprepp.se*|*filingalarm.com*)
    n=$(( $(cat "$DRILL_STATE/ncalls" 2>/dev/null || echo 0) + 1 ))
    echo "$n" > "$DRILL_STATE/ncalls"
    if [ -f "$DRILL_STATE/flip" ] && [ "$n" -gt 5 ] && [ "$url" = "https://yoshimi.se" ]; then
      echo 502
    else
      grep -F "$url=" "$DRILL_STATE/neighbours" | head -1 | sed 's/.*=//'
    fi
    exit 0 ;;
esac

if [ "$sha" = "$broken" ]; then
  # A broken deploy that still serves a page: the static front is fine and the relay is not, which
  # is the shape a bad commit actually takes here.
  case "$url" in
    */api/health) [ "$body" = 1 ] && echo '{"ok":false,"error":"boot failed"}' || echo 502 ;;
    *)            echo 200 ;;
  esac
else
  case "$url" in
    */api/health)   [ "$body" = 1 ] && echo '{"ok":true,"protectedApi":true}' || echo 200 ;;
    */api/projects) echo 401 ;;
    *)              echo 200 ;;
  esac
fi
EOF

chmod +x "$DRILL"/bin/*

# ---------------------------------------------------------------- the fake box

export DRILL_STATE="$DRILL/state"
export DRILL_APP="$DRILL/app"

printf 'CIMBALOOP_TOKEN=drill-token\n' > "$DRILL/cimbaloop.env"
cat > "$DRILL_STATE/neighbours" <<'EOF'
https://tremoriq.com=200
https://api.tremoriq.com=404
https://yoshimi.se=200
https://provprepp.se=200
https://edgar.filingalarm.com=404
EOF

git init -q --bare "$DRILL/origin.git"
git init -q "$DRILL/app"
git -C "$DRILL/app" config user.email drill@example.invalid
git -C "$DRILL/app" config user.name drill
git -C "$DRILL/app" remote add origin "$DRILL/origin.git"
mkdir -p "$DRILL/app/docs"
echo 'v1' > "$DRILL/app/VERSION"
echo '# deploy' > "$DRILL/app/docs/DEPLOY.md"
# 🛑 **The deploy counter, and the drill went red for four days without it.** `deploy.sh` refuses to
# ship unless `version.json`'s `deploy` moved between the two commits — a ratchet added after this
# file was written, so the fake repo had no such file, both reads fell back to `0`, and *every* run
# died at the ratchet before reaching anything it was drilling. Ten of sixteen checks failed for one
# reason that had nothing to do with the rollback.
#
# ❗**The generalisation, and it is the expensive one: a harness that fails for the wrong reason is
# not a red test, it is a blind one.** The rollback branch is the only thing that exercises it, and
# for those four days nothing did. Case 4 below is the control that would have said so.
printf '{"build":1,"deploy":1}\n' > "$DRILL/app/version.json"
git -C "$DRILL/app" add -A
git -C "$DRILL/app" commit -qm 'good one'
git -C "$DRILL/app" branch -M main
git -C "$DRILL/app" push -q origin main

GOOD=$(git -C "$DRILL/app" rev-parse HEAD)
echo 'v2' > "$DRILL/app/VERSION"
printf '{"build":2,"deploy":2}\n' > "$DRILL/app/version.json"
git -C "$DRILL/app" commit -qam 'the next one'
NEXT=$(git -C "$DRILL/app" rev-parse HEAD)
git -C "$DRILL/app" push -q origin main
git -C "$DRILL/app" reset -q --hard "$GOOD"

# A database to back up, so the backup step is exercised rather than skipped.
mkdir -p "$DRILL/var"
echo 'not really sqlite' > "$DRILL/var/cimbaloop.sqlite"

run_deploy() {
  env \
    CIMBALOOP_APP="$DRILL/app" \
    CIMBALOOP_USER="$(/usr/bin/id -un)" \
    CIMBALOOP_SERVICE=drill.service \
    CIMBALOOP_ENV_FILE="$DRILL/cimbaloop.env" \
    CIMBALOOP_ORIGIN=https://cimbaloop.invalid \
    CIMBALOOP_DB_FILE="$DRILL/var/cimbaloop.sqlite" \
    CIMBALOOP_BACKUPS="$DRILL/backups" \
    bash "$HERE/deploy.sh" > "$DRILL_STATE/out" 2>&1
}

# ---------------------------------------------------------------- 1 · a good commit

echo
echo "1 · a good commit deploys"
echo none > "$DRILL_STATE/broken"
: > "$DRILL_STATE/npm.log"; : > "$DRILL_STATE/systemctl.log"
if run_deploy; then ok "exit 0"; else no "exit $? — $(tail -3 "$DRILL_STATE/out")"; fi
[ "$(git -C "$DRILL/app" rev-parse HEAD)" = "$NEXT" ] && ok "left at the new commit" || no "not at the new commit"
grep -q 'ROLLING BACK' "$DRILL_STATE/out" && no "rolled back a good deploy" || ok "did not roll back"
ls "$DRILL/backups"/pre-deploy-*.sqlite >/dev/null 2>&1 && ok "took a backup first" || no "no backup taken"
[ -f "$DRILL/app/apps/prototype/dist/index.html" ] && ok "built the client" || no "no client build"
grep -q 'restart drill.service' "$DRILL_STATE/systemctl.log" && ok "restarted the relay" || no "no restart"
# 🛑 **The AGPL's offer of Corresponding Source.** `/source` is a page and `/source.tar.gz` is the
# file it points at, and the file is written here — by `git archive` inside `build()`, from the
# commit being deployed. A deploy that ships the page without the archive is a licence obligation
# turned into a broken link, so the archive is drilled like the build is.
[ -s "$DRILL/app/apps/prototype/dist/source.tar.gz" ] && ok "wrote the source offer" || no "no source archive"
# ❗**Named for the commit it came from**, which is the pairing a recipient checks against the sha
# the About panel prints. `git archive` reads the *commit*, so this also proves the archive is not a
# tar of whatever happened to be in the working tree.
if tar tzf "$DRILL/app/apps/prototype/dist/source.tar.gz" 2>/dev/null | head -1 | grep -q "^cimbaloop-$(git -C "$DRILL/app" rev-parse --short "$NEXT")/"; then
  ok "the archive names the deployed commit"
else
  no "the archive is not prefixed with the deployed commit"
fi

# ---------------------------------------------------------------- 2 · a bad commit

echo
echo "2 · a bad commit rolls back — the branch nobody sees in production"
git -C "$DRILL/app" reset -q --hard "$GOOD"
echo "$NEXT" > "$DRILL_STATE/broken"
: > "$DRILL_STATE/npm.log"; : > "$DRILL_STATE/systemctl.log"
if run_deploy; then no "exit 0 on a broken deploy"; else ok "exit non-zero"; fi
grep -q 'ROLLING BACK' "$DRILL_STATE/out" && ok "said it was rolling back" || no "silent about the rollback"
[ "$(git -C "$DRILL/app" rev-parse HEAD)" = "$GOOD" ] && ok "put the previous commit back" || no "left at $(git -C "$DRILL/app" rev-parse --short HEAD), wanted the previous commit"
# ❗The one that matters: a rollback that does not rebuild leaves the *old* server with the *new*
# bundle, which is the half-deployed state this whole script exists to avoid.
[ "$(grep -c 'npm build' "$DRILL_STATE/npm.log")" = 2 ] && ok "rebuilt after rolling back" || no "did not rebuild after rolling back"
[ "$(grep -c 'restart drill.service' "$DRILL_STATE/systemctl.log")" = 2 ] && ok "restarted after rolling back" || no "did not restart after rolling back"
grep -q 'which passes' "$DRILL_STATE/out" && ok "reported the rollback as verified" || no "did not verify the rollback"

# ---------------------------------------------------------------- 3 · a neighbour moved

echo
echo "3 · a neighbour that changed stops the deploy being called a success"
git -C "$DRILL/app" reset -q --hard "$GOOD"
echo none > "$DRILL_STATE/broken"
: > "$DRILL_STATE/npm.log"; : > "$DRILL_STATE/systemctl.log"
echo 0 > "$DRILL_STATE/ncalls"
touch "$DRILL_STATE/flip"
# Everything of ours passes; somebody else's site started answering differently.
if run_deploy; then no "exit 0 while a neighbour was down"; else ok "exit non-zero"; fi
if grep -q 'must be invisible to them' "$DRILL_STATE/out"; then
  ok "refused, naming the site that changed"
else
  no "did not notice a neighbour changing — $(tail -3 "$DRILL_STATE/out")"
fi
rm -f "$DRILL_STATE/flip"

# ❗The control for 3. Without it, "the deploy failed" is not evidence the *neighbour* check did
# anything — the same red would appear if the script simply failed whenever the flip file existed.
echo
echo "3b · the control: the same run, with nobody moving"
git -C "$DRILL/app" reset -q --hard "$GOOD"
echo 0 > "$DRILL_STATE/ncalls"
if run_deploy; then ok "exit 0 when the neighbours held still" ; else no "exit $? with nothing wrong — $(tail -3 "$DRILL_STATE/out")"; fi
grep -q 'must be invisible to them' "$DRILL_STATE/out" && no "blamed the neighbours anyway" || ok "did not blame the neighbours"

# ---------------------------------------------------------------- 4 · the deploy counter ratchet

# 🛑 **Last, because it leaves `origin/main` on a commit the earlier cases would not accept.**
#
# The ratchet is the check that silently broke this whole drill (see the fake repo above): it refuses
# a deploy whose `version.json` `deploy` number did not move, and with no `version.json` at all it
# refused *every* run. So it gets a case of its own, and cases 1 and 3b are its control — the same
# script, the same stubs, a counter that did move, exit 0.
echo
echo "4 · a build nobody ticked is refused, and named as the counter"
git -C "$DRILL/app" reset -q --hard "$GOOD"
printf '{"build":3,"deploy":1}\n' > "$DRILL/app/version.json"
git -C "$DRILL/app" commit -qam 'a build nobody ticked'
git -C "$DRILL/app" push -qf origin main
git -C "$DRILL/app" reset -q --hard "$GOOD"
echo none > "$DRILL_STATE/broken"
: > "$DRILL_STATE/npm.log"; : > "$DRILL_STATE/systemctl.log"
echo 0 > "$DRILL_STATE/ncalls"
if run_deploy; then no "deployed a build whose counter had not moved"; else ok "exit non-zero"; fi
grep -q 'the deploy counter did not move' "$DRILL_STATE/out" && ok "said which check refused" || no "refused for a reason it did not name"
# ❗The half that matters: it must refuse *before* touching anything, not after restarting into it.
grep -q 'restart drill.service' "$DRILL_STATE/systemctl.log" && no "restarted anyway" || ok "stopped before the restart"

echo
printf '%d passed, %d failed\n' "$pass" "$fail"
[ "$fail" = 0 ]
