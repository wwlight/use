# Scoop PowerShell shell extensions (`scoop mirror` / `scoop services` / winsw).

$__scoop = "$env:SCOOP\shims\scoop.ps1"

function _scoop_config_dir {
  $xdg = [string]$env:XDG_CONFIG_HOME
  if (-not [string]::IsNullOrWhiteSpace($xdg)) {
    return (Join-Path $xdg.Trim() 'scoop')
  }
  $homeRoot = if ($env:USERPROFILE) { $env:USERPROFILE } else { $HOME }
  return (Join-Path $homeRoot '.config\scoop')
}

function winsw {
  if (-not $env:SCOOP) {
    $host.ui.WriteErrorLine('winsw: $env:SCOOP is not set')
    $global:LASTEXITCODE = 1
    return
  }
  if ($args.Count -ge 2) {
    $xml = "$env:SCOOP\persist\$($args[1])\$($args[1])-winsw-service.xml"
    if (Test-Path $xml) {
      $winswExe = "$env:SCOOP\apps\winsw-pre\current\WinSW.exe"
      if (-not (Test-Path $winswExe)) {
        $host.ui.WriteErrorLine("winsw: WinSW not found at $winswExe (run 'scoop install winsw-pre')")
        $global:LASTEXITCODE = 1
        return
      }
      $splat = @($args[0], $xml)
      if ($args.Count -gt 2) { $splat += $args[2..($args.Count - 1)] }
      & $winswExe @splat
      return
    }
    if ($args[0] -eq 'status') { return 'NonExistent' }
    if ($args[0] -eq 'stop') { & sc.exe stop $args[1]; return }
    if ($args[0] -eq 'uninstall') { & sc.exe delete $args[1]; return }
  }
  & "winsw.exe" $args
}

function _scoop_invoke_helper {
  param(
    [Parameter(Mandatory)][string]$Path,
    [object[]]$ArgumentList = @()
  )
  $previous = $env:SCOOP_SHELL_INPROCESS
  $env:SCOOP_SHELL_INPROCESS = '1'
  try {
    & $Path @ArgumentList
  }
  finally {
    if ($null -eq $previous) { Remove-Item Env:SCOOP_SHELL_INPROCESS -ErrorAction SilentlyContinue }
    else { $env:SCOOP_SHELL_INPROCESS = $previous }
  }
}

function _scoop_mirror_cli {
  return (Join-Path (_scoop_config_dir) 'mirror\cli.js')
}

function _scoop_require_node {
  if (Get-Command node.exe -ErrorAction SilentlyContinue) { return $true }
  $host.ui.WriteErrorLine('scoop: Node.js is required for scoop mirror')
  $global:LASTEXITCODE = 1
  return $false
}

function _scoop_core_repo {
  if ([string]::IsNullOrWhiteSpace($env:SCOOP)) { return $null }
  return (Join-Path $env:SCOOP 'apps\scoop\current')
}

function _scoop_quote_git_filter_path {
  param([string]$Path)
  return ('"' + ($Path -replace '\\', '/') + '"')
}

function _scoop_download_has_hook {
  $repo = _scoop_core_repo
  if (-not $repo) { return $false }
  $download = Join-Path $repo 'lib\download.ps1'
  if (-not (Test-Path -LiteralPath $download)) { return $false }
  $text = [System.IO.File]::ReadAllText($download)
  if ($text.Contains('# >>> scoop-mirror-accel')) { return $false }
  if (-not $text.Contains('# >>> scoop-mirror')) { return $false }
  if (-not $text.Contains('# <<< scoop-mirror')) { return $false }
  if (-not ($text.Contains('mirror\hook.ps1') -or $text.Contains('mirror/hook.ps1'))) { return $false }
  return ($text.Contains('XDG_CONFIG_HOME') -or $text.Contains('.config\scoop') -or $text.Contains('.config/scoop'))
}

function _scoop_mirror_is_healthy {
  $cli = _scoop_mirror_cli
  if (-not (Test-Path -LiteralPath $cli)) { return $false }
  if (-not (_scoop_download_has_hook)) { return $false }
  $node = Get-Command node.exe -ErrorAction SilentlyContinue
  if (-not $node) { return $false }
  $repo = _scoop_core_repo
  if (-not $repo -or -not (Test-Path -LiteralPath (Join-Path $repo '.git'))) { return $false }
  $clean = (_scoop_quote_git_filter_path $node.Source) + ' ' + (_scoop_quote_git_filter_path $cli) + ' clean'
  $smudge = (_scoop_quote_git_filter_path $node.Source) + ' ' + (_scoop_quote_git_filter_path $cli) + ' smudge'
  $gotClean = [string](git -C $repo config --local --get filter.scoop-mirror.clean 2>$null)
  $gotSmudge = [string](git -C $repo config --local --get filter.scoop-mirror.smudge 2>$null)
  $gotRequired = [string](git -C $repo config --local --get filter.scoop-mirror.required 2>$null)
  if ($gotClean.Trim() -ne $clean) { return $false }
  if ($gotSmudge.Trim() -ne $smudge) { return $false }
  if ($gotRequired.Trim() -ne 'true') { return $false }
  $attributes = Join-Path $repo '.git\info\attributes'
  if (-not (Test-Path -LiteralPath $attributes)) { return $false }
  $ready = $false
  foreach ($line in [System.IO.File]::ReadAllLines($attributes)) {
    if ($line -match '^\s*lib/download\.ps1\s+filter=scoop-mirror\b' -and $line -notmatch 'filter=scoop-mirror-accel\b') {
      $ready = $true
      break
    }
  }
  return $ready
}

function _scoop_worktree_dirty_text {
  $repo = _scoop_core_repo
  if (-not $repo) { return 'Scoop Git repository not found' }
  $output = git -C $repo status --porcelain --untracked-files=no 2>&1
  if ($LASTEXITCODE -ne 0) { return 'Could not verify the Scoop Git worktree' }
  return ([string]($output | Out-String)).Trim()
}

# Presence: required = fail if cli missing (preflight); optional = skip if undeployed (post-update).
function _scoop_run_mirror_repair {
  param([ValidateSet('required', 'optional')][string]$Presence = 'required')
  $cli = _scoop_mirror_cli
  if (-not (Test-Path $cli)) {
    if ($Presence -eq 'required') {
      $host.ui.WriteErrorLine("scoop: mirror helper not found at $cli")
      $global:LASTEXITCODE = 1
    }
    return
  }
  if (_scoop_mirror_is_healthy) {
    if ($Presence -eq 'required') {
      $dirty = _scoop_worktree_dirty_text
      if (-not [string]::IsNullOrWhiteSpace($dirty)) {
        $host.ui.WriteErrorLine("Scoop has unrelated tracked changes; refusing to start a package operation:`n$dirty")
        $global:LASTEXITCODE = 1
      }
    }
    return
  }
  if (-not (_scoop_require_node)) { return }
  $output = & node.exe $cli repair 2>&1
  if ($LASTEXITCODE -ne 0) {
    $detail = ($output | Out-String).Trim()
    if (-not [string]::IsNullOrWhiteSpace($detail)) { $host.ui.WriteErrorLine($detail) }
    $global:LASTEXITCODE = 1
  }
}

function _scoop_ensure_mirror_hook {
  _scoop_run_mirror_repair -Presence optional
}

function _scoop_prepare_package_operation {
  _scoop_run_mirror_repair -Presence required
}

function _scoop_manage_mirror {
  param([string]$Choice = '')
  $cli = _scoop_mirror_cli
  if (-not (Test-Path $cli)) {
    $host.ui.WriteErrorLine("scoop: mirror helper not found at $cli")
    $global:LASTEXITCODE = 1
    return
  }
  if (-not (_scoop_require_node)) { return }
  & node.exe $cli switch $Choice
}

function _scoop_services_helper {
  return (Join-Path (_scoop_config_dir) 'services\cli.ps1')
}

function Test-ScoopHasManagedServices {
  $persist = Join-Path $env:SCOOP 'persist'
  if (-not (Test-Path -LiteralPath $persist)) { return $false }
  # persist/<app>/*-winsw-service.xml only (avoid full-tree recurse).
  return [bool](Get-ChildItem -Path (Join-Path $persist '*\*-winsw-service.xml') -File -ErrorAction SilentlyContinue | Select-Object -First 1)
}

function _scoop_manage_services {
  $p = _scoop_services_helper
  if (-not (Test-Path $p)) {
    $host.ui.WriteErrorLine("scoop: services helper not found at $p (re-run use pm / sync)")
    $global:LASTEXITCODE = 1
    return
  }
  _scoop_invoke_helper -Path $p -ArgumentList @($args)
}

function _scoop_prepare_uninstall {
  $p = _scoop_services_helper
  if ($args.Count -eq 0) { return }
  if (-not (Test-Path $p)) {
    $host.ui.WriteErrorLine("scoop: services helper not found at $p (re-run use pm / sync); refusing uninstall without service cleanup")
    $global:LASTEXITCODE = 1
    return
  }
  $argList = [System.Collections.Generic.List[object]]::new()
  [void]$argList.Add('-PrepareUninstall')
  foreach ($a in $args) { [void]$argList.Add($a) }
  _scoop_invoke_helper -Path $p -ArgumentList $argList.ToArray()
}

function _scoop_prepare_update_services {
  # Cheap gate: avoid loading services/cli.ps1 when nothing is registered.
  if (-not (Test-ScoopHasManagedServices)) { return }
  $p = _scoop_services_helper
  if (-not (Test-Path $p)) { return }
  $argList = [System.Collections.Generic.List[object]]::new()
  [void]$argList.Add('-PrepareUpdate')
  foreach ($a in $args) { [void]$argList.Add($a) }
  try {
    # Stop running managed services (nginx, …) then snapshot for post-update resume.
    _scoop_invoke_helper -Path $p -ArgumentList $argList.ToArray()
  }
  catch {
    # Stop/snapshot is best-effort; never block scoop update.
  }
}

function _scoop_restart_changed_services {
  $snapshot = Join-Path (_scoop_config_dir) 'services\.update-snapshot.json'
  if (-not (Test-Path -LiteralPath $snapshot)) { return }
  $p = _scoop_services_helper
  if (-not (Test-Path $p)) { return }
  try {
    _scoop_invoke_helper -Path $p -ArgumentList @('-RestartChanged')
  }
  catch {
    $host.ui.WriteErrorLine("scoop: service restart after update failed: $($_.Exception.Message)")
  }
}

function _scoop_apps {
  $args | Where-Object { $_ -notlike '-*' } | Select-Object -Skip 1
}

# Tokens for the pre-update service stop. Empty means "Scoop itself only":
# do not stop nginx/mysql. --all / * become -All; -f / --force becomes -Force.
function _scoop_update_service_args {
  $flags = [System.Collections.Generic.List[string]]::new()
  $names = [System.Collections.Generic.List[string]]::new()
  foreach ($a in @($args | Select-Object -Skip 1)) {
    $token = [string]$a
    if ($token -in @('-a', '--all', '*')) {
      if (-not $flags.Contains('-All')) { [void]$flags.Add('-All') }
      continue
    }
    if ($token -in @('-f', '--force')) {
      if (-not $flags.Contains('-Force')) { [void]$flags.Add('-Force') }
      continue
    }
    if ($token -like '-*') { continue }
    if (-not [string]::IsNullOrWhiteSpace($token)) { [void]$names.Add($token) }
  }
  return @($flags.ToArray() + $names.ToArray())
}

function _scoop_mirror_bucket_repo {
  param(
    [Parameter(Mandatory)][string]$Name,
    [string]$Repo = ''
  )
  $shared = Join-Path (_scoop_config_dir) 'mirror\shared.ps1'
  if (-not (Test-Path -LiteralPath $shared)) { return $null }
  . $shared
  $url = Get-ScoopMirrorBucketRepoUrl -Name $Name -Repo $Repo
  if ([string]::IsNullOrWhiteSpace($url)) { return $null }
  return $url.Trim()
}

function scoop {
  if (-not $env:SCOOP) {
    $host.ui.WriteErrorLine('scoop: $env:SCOOP is not set')
    $global:LASTEXITCODE = 1
    return
  }
  if ($args.Count -ge 1) {
    if ($args[0] -eq 'mirror') {
      if ($args.Count -gt 2) {
        $host.ui.WriteErrorLine('Usage: scoop mirror [<name>|official|status]')
        $global:LASTEXITCODE = 1
        return
      }
      $choice = if ($args.Count -eq 2) { [string]$args[1] } else { '' }
      _scoop_manage_mirror -Choice $choice
      return
    }
    if ($args[0] -eq 'services') {
      $svcArgs = @()
      if ($args.Count -gt 1) { $svcArgs = $args[1..($args.Count - 1)] }
      _scoop_manage_services @svcArgs
      return
    }
    # bucket add uses git clone (not the download hook) — rewrite repo via active mirror.
    if ($args[0] -eq 'bucket' -and $args.Count -ge 3 -and [string]$args[1] -eq 'add') {
      $bucketName = [string]$args[2]
      $bucketRepo = if ($args.Count -ge 4) { [string]$args[3] } else { '' }
      $mirrored = _scoop_mirror_bucket_repo -Name $bucketName -Repo $bucketRepo
      if ($mirrored) {
        & $__scoop @('bucket', 'add', $bucketName, $mirrored)
        return
      }
    }
    if ($args[0] -eq 'uninstall') {
      $apps = @(_scoop_apps @args)
      if ($apps.Count -gt 0) {
        _scoop_prepare_uninstall @apps
        if ($LASTEXITCODE -ne 0) { return }
      }
      & $__scoop @args
      return
    }
  }
  if ($args.Count -ge 1 -and $args[0] -in @('update', 'install', 'import')) {
    _scoop_prepare_package_operation
    if ($LASTEXITCODE -ne 0) {
      $host.ui.WriteErrorLine('scoop: package operation aborted because the Scoop worktree is not clean')
      $global:LASTEXITCODE = 1
      return
    }
  }
  $updateApps = @()
  if ($args.Count -ge 1 -and $args[0] -eq 'update') {
    $updateApps = @(_scoop_update_service_args @args)
    _scoop_prepare_update_services @updateApps
  }
  & $__scoop @args
  $ec = $LASTEXITCODE
  if ($args.Count -ge 1 -and $args[0] -eq 'update') {
    # PrepareUpdate already stopped running services. Resume them even if update failed.
    _scoop_restart_changed_services
    _scoop_ensure_mirror_hook
  }
  $global:LASTEXITCODE = $ec
  return
}
