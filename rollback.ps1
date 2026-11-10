# rollback.ps1 - move Agency Care production traffic BACK to an earlier revision.
#
# NOTE ON ENCODING: keep this file ASCII-only. Windows PowerShell 5.1 reads a .ps1
# without a BOM as ANSI, so non-ASCII characters (Thai text, arrows, long dashes)
# corrupt the parse and the script dies before running a single command.
#
# =====================================================================
#  Why this exists
#
#  On 2026-11-10 production was rolled back by accident. Nothing was wrong with
#  the build; the one-line gcloud command had been pasted into the terminal and
#  run, and production dropped a revision with nothing asking first and nothing
#  saying what was about to be lost.
#
#  So this script does the one thing that one-liner could not: it reads the live
#  state FIRST, shows what is serving now and what is about to serve instead,
#  including the commit of each, and refuses to move anything until the revision
#  name is typed out in full.
#
#  There is deliberately NO -Yes / -Force switch. A flag that skips the question
#  turns this back into the one-liner that caused the incident, and a copy of
#  `rollback.ps1 -Yes` sitting in somebody's scrollback is exactly as dangerous.
#  If you genuinely need it unattended, call gcloud directly and own that choice.
#
#  -DryRun does everything except ask and switch, so the logic can be exercised
#  without being able to change anything.
# =====================================================================
#
#  -To <revision>   roll back to this exact revision.
#                   Left out, the script proposes the most recent ready revision
#                   older than the one serving now - and says that is what it is.
#                   Cloud Run does not record "what was serving before", so that
#                   proposal is an inference. Read the commit before confirming.
#
param(
  [string]$To,
  [switch]$DryRun
)

$ErrorActionPreference = "Stop"

# ===== Constants (same service deploy.ps1 ships to) =====
$PROJECT = "gtg-crm-499607"
$REGION  = "asia-east2"
$SERVICE = "agency-care"
$HEALTH  = "https://agency.chaithanin.com/api/health"

function Write-Head($text) { Write-Host ""; Write-Host "==> $text" -ForegroundColor Cyan }

# gcloud writes progress to stderr, which $ErrorActionPreference="Stop" turns into a
# terminating error. Every READ goes through here so a noisy-but-successful call does
# not kill the script, and a genuinely failed one is reported as failed instead of
# silently becoming an empty string that later reads as "no revisions".
function Invoke-Gcloud([string[]]$GcloudArgs) {
  $eap = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  $out = & gcloud @GcloudArgs 2>$null
  $code = $LASTEXITCODE
  $ErrorActionPreference = $eap
  if ($code -ne 0) { return $null }
  return @($out | ForEach-Object { ($_ -replace "`r", "") } | Where-Object { $_ -ne "" })
}

# ===== What is serving right now =====
# --flatten gives ONE LINE PER TRAFFIC ENTRY. Without it gcloud prints a single line
# whose columns are semicolon-joined lists ("rev-a;rev-b" and "100;"), which parses to
# nothing - the same trap deploy.ps1 documents. A tag entry carries a name and no
# percent, so entries without a positive percent are dropped: only what actually
# serves traffic counts.
function Get-Serving {
  $raw = Invoke-Gcloud @(
    "run","services","describe",$SERVICE,"--project",$PROJECT,"--region",$REGION,
    "--flatten=status.traffic[]",
    "--format=csv[no-heading](status.traffic.revisionName,status.traffic.percent)"
  )
  if ($null -eq $raw) { return $null }
  $serving = @()
  foreach ($line in $raw) {
    $f = $line.Split(",")
    if ($f.Count -ge 2 -and $f[1] -match '^\d+$' -and [int]$f[1] -gt 0) {
      $serving += [pscustomobject]@{ Name = $f[0]; Percent = [int]$f[1] }
    }
  }
  return $serving
}

# The build stamp deploy.ps1 bakes in. Printed beside each revision name because the
# names are near-identical by design and the commit is the part a human can check.
function Get-Commit([string]$rev) {
  $raw = Invoke-Gcloud @(
    "run","revisions","describe",$rev,"--project",$PROJECT,"--region",$REGION,
    "--flatten=spec.containers[].env[]",
    "--format=csv[no-heading](spec.containers.env.name,spec.containers.env.value)"
  )
  if ($null -eq $raw) { return "(unknown)" }
  foreach ($line in $raw) {
    $f = $line.Split(",")
    if ($f.Count -ge 2 -and $f[0] -eq "COMMIT_SHA") { return $f[1] }
  }
  return "(not stamped)"
}

# Ready revisions, newest first.
function Get-Revisions {
  $raw = Invoke-Gcloud @(
    "run","revisions","list","--service",$SERVICE,"--project",$PROJECT,"--region",$REGION,
    "--sort-by=~metadata.creationTimestamp","--limit","25",
    "--format=csv[no-heading](metadata.name,status.conditions[0].status,metadata.creationTimestamp)"
  )
  if ($null -eq $raw) { return $null }
  $revs = @()
  foreach ($line in $raw) {
    $f = $line.Split(",")
    if ($f.Count -ge 3 -and $f[1] -eq "True") {
      $revs += [pscustomobject]@{ Name = $f[0]; Created = $f[2] }
    }
  }
  return $revs
}

Write-Head "reading the live traffic split ..."
$serving = Get-Serving
if ($null -eq $serving) {
  Write-Host "Could not read the traffic split. Nothing was changed." -ForegroundColor Red
  Write-Host "Check 'gcloud auth list' and that the project is reachable, then run this again."
  exit 1
}
if ($serving.Count -eq 0) {
  Write-Host "No revision is serving traffic. That is not a state this script should 'fix'." -ForegroundColor Red
  exit 1
}
# A split is not a thing to roll back blind: "back" has no single meaning while two
# revisions are both live, and guessing would move real users off a revision nobody
# named. Say so and stop.
if ($serving.Count -gt 1) {
  Write-Host "Traffic is SPLIT across more than one revision:" -ForegroundColor Yellow
  foreach ($s in $serving) { Write-Host ("    {0}  {1}%" -f $s.Name, $s.Percent) }
  Write-Host "Roll back by hand with an explicit --to-revisions - this script will not guess." -ForegroundColor Yellow
  exit 1
}

$current = $serving[0].Name
$currentCommit = Get-Commit $current

$revs = Get-Revisions
if ($null -eq $revs -or $revs.Count -lt 2) {
  Write-Host "Could not list at least two ready revisions. Nothing was changed." -ForegroundColor Red
  exit 1
}

# ===== Pick the target =====
$inferred = $false
if ($To) {
  $match = $revs | Where-Object { $_.Name -eq $To }
  if (-not $match) {
    Write-Host "'$To' is not a READY revision of $SERVICE. Nothing was changed." -ForegroundColor Red
    Write-Host "Ready revisions, newest first:"
    foreach ($r in $revs) { Write-Host ("    {0}   {1}" -f $r.Name, $r.Created) }
    exit 1
  }
  $target = $To
} else {
  # The most recent ready revision that is not the one serving now. Cloud Run does not
  # record what served before, so this is an inference and is labelled as one below.
  $older = $revs | Where-Object { $_.Name -ne $current } | Select-Object -First 1
  if (-not $older) {
    Write-Host "No other ready revision to roll back to. Nothing was changed." -ForegroundColor Red
    exit 1
  }
  $target = $older.Name
  $inferred = $true
}

if ($target -eq $current) {
  Write-Host "$target is already the revision serving 100% of traffic. Nothing to do." -ForegroundColor Green
  exit 0
}

$targetCommit = Get-Commit $target

# An independent read of what users are actually being served, straight off the public
# domain. If this disagrees with the traffic split above, believe neither and stop.
$liveSays = "(could not read $HEALTH)"
try {
  $h = Invoke-RestMethod -Uri $HEALTH -TimeoutSec 15
  $liveSays = "$($h.revision)  commit $($h.commit)"
} catch {
  # left as the message above on purpose - an unreachable health endpoint is worth
  # seeing before moving traffic, not worth stopping for
}

Write-Head "about to move PRODUCTION traffic"
Write-Host ""
Write-Host "    serving now :  $current" -ForegroundColor Green
Write-Host "                   commit $currentCommit"
Write-Host "    roll back to:  $target" -ForegroundColor Yellow
Write-Host "                   commit $targetCommit"
Write-Host ""
Write-Host "    $HEALTH currently answers:"
Write-Host "                   $liveSays" -ForegroundColor DarkGray
if ($inferred) {
  Write-Host ""
  Write-Host "    NOTE: no -To was given, so this is the most recent ready revision" -ForegroundColor Yellow
  Write-Host "          older than the one serving now. Cloud Run does not record what" -ForegroundColor Yellow
  Write-Host "          served before, so check the commit above is the one you want." -ForegroundColor Yellow
}
Write-Host ""
Write-Host "    Everything $current has and $target does not will stop being served." -ForegroundColor DarkGray
Write-Host "    This does NOT undo database changes. Migrations already applied stay applied." -ForegroundColor DarkGray

if ($DryRun) {
  Write-Host ""
  Write-Host "-DryRun: nothing was changed." -ForegroundColor Cyan
  Write-Host "Without -DryRun this would ask you to type '$target' and then switch traffic to it."
  exit 0
}

# ===== Confirm =====
# Typing the revision name, not "y". A stray Enter, a held-down key, or a terminal
# replaying a line cannot produce this string by accident - which is the entire point
# of the script.
Write-Host ""
Write-Host "Type the target revision name to confirm, or anything else to abort:" -ForegroundColor Yellow
Write-Host "    $target"
# Read-Host THROWS rather than returning empty when there is no interactive terminal
# (a CI job, a non-interactive shell, a tool running this unattended). Caught here so
# that reads as the refusal it is instead of a stack trace - and so the refusal is the
# documented behaviour rather than an accident of the error preference.
$answer = $null
try {
  $answer = Read-Host "confirm"
} catch {
  Write-Host ""
  Write-Host "No interactive terminal, so the confirmation cannot be asked for." -ForegroundColor Red
  Write-Host "Traffic is untouched, still 100% on $current." -ForegroundColor Green
  Write-Host "This script is interactive on purpose - see the header. Run it from a real terminal."
  exit 1
}
if ($answer -ne $target) {
  Write-Host ""
  Write-Host "Aborted. Traffic is untouched, still 100% on $current." -ForegroundColor Green
  exit 1
}

# ===== Switch =====
# Pinned to a named revision. Never --to-latest: that is what let a wrong build take
# production once already (see deploy.ps1).
Write-Head "switching traffic to $target ..."
$eap = $ErrorActionPreference
$ErrorActionPreference = "Continue"
& gcloud run services update-traffic $SERVICE --project $PROJECT --region $REGION --to-revisions "$target=100"
$code = $LASTEXITCODE
$ErrorActionPreference = $eap
if ($code -ne 0) {
  Write-Host ""
  Write-Host "update-traffic FAILED (exit $code). Check the split before doing anything else:" -ForegroundColor Red
  Write-Host "    gcloud run services describe $SERVICE --project $PROJECT --region $REGION --format=`"value(status.traffic)`""
  exit 1
}

# ===== Verify =====
# The switch returning 0 means Cloud Run accepted it, not that users are being served
# the new revision. Ask the public domain until it says so.
Write-Head "verifying on $HEALTH ..."
$ok = $false
for ($i = 1; $i -le 12; $i++) {
  Start-Sleep -Seconds 5
  try {
    $h = Invoke-RestMethod -Uri $HEALTH -TimeoutSec 15
    Write-Host ("    try {0,2}: {1}  commit {2}" -f $i, $h.revision, $h.commit)
    if ($h.revision -eq $target) { $ok = $true; break }
  } catch {
    Write-Host ("    try {0,2}: no answer yet" -f $i)
  }
}

Write-Host ""
if ($ok) {
  Write-Host "Done. $target is serving production (commit $targetCommit)." -ForegroundColor Green
} else {
  Write-Host "Traffic was switched, but $HEALTH has not reported $target yet." -ForegroundColor Yellow
  Write-Host "Caching or a slow cold start can do this. Check again in a minute:" -ForegroundColor Yellow
  Write-Host "    curl $HEALTH"
}

# The way back out, with the revision filled in - so undoing THIS does not mean
# hunting for a revision name under pressure.
Write-Host ""
Write-Host "To go forward again (back to what was serving before this script ran):" -ForegroundColor DarkGray
Write-Host "    .\rollback.ps1 -To $current"
