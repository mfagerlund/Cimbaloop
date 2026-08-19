<#
.SYNOPSIS
  Start the local relay the way it is meant to be started — with sign-in on.

.DESCRIPTION
  🛑 THIS SCRIPT EXISTS BECAUSE STARTING THE RELAY BY HAND SILENTLY LOSES SIGN-IN.

  `apps/server` reads its whole configuration from `process.env` and loads no `.env` file
  (`main.ts:17-41`). So `npm run dev` in a fresh shell starts a relay with
  `CIMBALOOP_GOOGLE_CLIENT_ID` unset — which is not an error. It is S9's classroom mode, a real
  supported configuration: the server boots happily, announces `sign-in off`, and the app draws
  "no sign-in here" because that is the truth about that server.

  The failure is therefore invisible unless you read the boot banner. On 2026-08-14 a relay was
  restarted from a bare shell and sign-in "disappeared" locally; nothing was broken, nothing had
  been deployed, and the configuration that had been living in one terminal's environment was gone
  with that terminal. Hours went into looking for a bug in code that was working correctly.

  Same shape as the lesson about a relay having no `--watch`: the state that matters lives outside
  the repo, so nothing in the repo can tell you it changed.

.NOTES
  The client id is PUBLIC by design — it ships in the page to every visitor, and Google's whole
  model assumes it is readable (`DEPLOY.md` §7.4). It is checked in here for the same reason it is
  checked into `DEPLOY.md`: it is configuration, not a credential. The client SECRET is never in
  this repo and is never needed — the app verifies ID tokens, it does not run an OAuth exchange.
#>
[CmdletBinding()]
param(
    # Turn sign-in off on purpose — S9's classroom mode. Use this to reproduce "no sign-in here".
    [switch]$NoSignIn,

    # Protect the API with a bearer token, as production does.
    [string]$Token,

    [int]$Port = 8787
)

$ErrorActionPreference = 'Stop'

# From `DEPLOY.md` §7 — "The client id exists — received 2026-08-08". One value, one place; if it
# ever changes, change it there and here, and the boot banner below will tell you which one is live.
$ClientId = '782654775927-j075u8v25i2mgk8j8n2dr9279h8m1dss.apps.googleusercontent.com'

# 🛑 The dev origin is http://localhost:5190 and it is PINNED (`apps/prototype/vite.config.ts`,
# `strictPort: true`). Google checks the *origin*, and an origin includes the port — every port this
# dev server has ever wandered onto is a separate line somebody has to add by hand in the Cloud
# Console, and sign-in fails `origin_mismatch` until they do. Never start the app on another port.

$server = Join-Path $PSScriptRoot '..\apps\server' | Resolve-Path

# One process per database (`db.ts` holds `server_lock`), so a relay left running from an earlier
# session does not fail loudly — it fails 15 seconds later, in a sentence about a heartbeat.
$held = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($held) {
    foreach ($c in $held) {
        Write-Host "port $Port is held by PID $($c.OwningProcess) — stopping it" -ForegroundColor Yellow
        Stop-Process -Id $c.OwningProcess -Force
    }
    # ❗Long enough for `server_lock`'s heartbeat to lapse. The lock is what makes `decide → persist
    # → broadcast` uninterruptible, and it outlives the process that took it by design — so starting
    # the replacement half a second later just fails, with a message about a heartbeat that reads
    # like a crash. 16s, one past the 15 in `db.ts`.
    Write-Host 'waiting 16s for its database lock to lapse (db.ts, one process per database)' -ForegroundColor Yellow
    Start-Sleep -Seconds 16
}

if ($NoSignIn) {
    Remove-Item Env:\CIMBALOOP_GOOGLE_CLIENT_ID -ErrorAction SilentlyContinue
    Write-Host 'sign-in DELIBERATELY off (-NoSignIn)' -ForegroundColor Yellow
} else {
    $env:CIMBALOOP_GOOGLE_CLIENT_ID = $ClientId
}

if ($Token) { $env:CIMBALOOP_TOKEN = $Token } else { Remove-Item Env:\CIMBALOOP_TOKEN -ErrorAction SilentlyContinue }
$env:PORT = $Port

Write-Host "relay  http://localhost:$Port" -ForegroundColor Cyan
Write-Host "app    http://localhost:5190   (pinned — never change this port)" -ForegroundColor Cyan
Write-Host ''
Write-Host '🛑 Read the two lines the server prints next. They say whether sign-in is on.' -ForegroundColor Cyan
Write-Host ''

Push-Location $server
try {
    # 🛑 `npm start`, NOT `npm run dev` — `--watch` is actively broken for this server, and the
    # reason is structural rather than a flake.
    #
    # `db.ts` enforces one process per database with `server_lock`, released on a 15-second
    # heartbeat. Node's `--watch` restarts by starting the replacement immediately, so the new
    # process asks for a lock the dying one still holds and exits with
    # `cimbaloop.sqlite is already open by another cimbaloop server`. Watched into that state the
    # relay does not come back at all: it sits in `Waiting for file changes before restarting`, and
    # from the outside that is indistinguishable from a relay that is simply down.
    #
    # Observed 2026-08-14, having recommended `--watch` an hour earlier as the fix for a *different*
    # afternoon lost to a stale relay. Both problems are real; this script is the answer to both,
    # because re-running it is the restart — it kills the port holder above and waits before
    # starting, which is exactly what `--watch` fails to do.
    npm start
} finally {
    Pop-Location
}
