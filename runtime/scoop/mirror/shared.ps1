# Shared Scoop mirror helpers for the download hook (config + URL selection).

function Get-ScoopMirrorAccelConfig {
    if ($script:ScoopMirrorAccelConfig) { return $script:ScoopMirrorAccelConfig }

    $cfgPath = Join-Path $PSScriptRoot 'state.json'
    if (-not (Test-Path $cfgPath)) { return $null }

    $cfg = Get-Content $cfgPath -Raw -Encoding UTF8 | ConvertFrom-Json
    $prefixes = New-Object System.Collections.Generic.List[string]
    foreach ($item in @($cfg.mirrorPrefix)) {
        $p = [string]$item
        if ([string]::IsNullOrWhiteSpace($p)) { continue }
        if (-not $p.EndsWith('/')) { $p += '/' }
        if (-not $prefixes.Contains($p)) { [void]$prefixes.Add($p) }
    }

    $mirrors = New-Object System.Collections.Generic.List[object]
    foreach ($item in @($cfg.mirrors)) {
        $id = [string]$item.id
        $prefix = [string]$item.prefix
        if ([string]::IsNullOrWhiteSpace($id) -or [string]::IsNullOrWhiteSpace($prefix)) { continue }
        if (-not $prefix.EndsWith('/')) { $prefix += '/' }
        [void]$mirrors.Add([pscustomobject]@{ Id = $id; Prefix = $prefix })
    }
    if ($mirrors.Count -eq 0) {
        foreach ($prefix in $prefixes) {
            try {
                $firstLabel = ([Uri]$prefix).Host.Split('.')[0]
                $id = $firstLabel -replace '[^A-Za-z0-9]', ''
            }
            catch {
                $id = ($prefix -replace '^https?://', '') -replace '[^A-Za-z0-9].*$', ''
            }
            if ([string]::IsNullOrWhiteSpace($id)) { $id = $prefix }
            [void]$mirrors.Add([pscustomobject]@{ Id = $id; Prefix = $prefix })
        }
    }

    $active = $null
    if ($null -ne $cfg.PSObject.Properties['activePrefix']) {
        $active = [string]$cfg.activePrefix
        if (-not [string]::IsNullOrWhiteSpace($active) -and -not $active.EndsWith('/')) {
            $active += '/'
        }
    }
    elseif ($prefixes.Count -gt 0) {
        $active = $prefixes[0]
    }
    else {
        $active = ''
    }

    $script:ScoopMirrorAccelConfig = [pscustomobject]@{
        Prefixes     = $prefixes.ToArray()
        Mirrors      = $mirrors.ToArray()
        ActivePrefix = $active
        GithubHosts  = @($cfg.githubHosts)
        ScoopRepo    = [string]$cfg.scoopRepo
        ConfigPath   = $cfgPath
    }
    return $script:ScoopMirrorAccelConfig
}

function Strip-ScoopMirrorAccelPrefix {
    param(
        [string]$Url,
        [string[]]$Prefixes
    )
    foreach ($p in $Prefixes) {
        if ($Url.StartsWith($p, [StringComparison]::OrdinalIgnoreCase)) {
            return $Url.Substring($p.Length)
        }
    }
    return $Url
}

function Test-ScoopMirrorAccelHost {
    param(
        [string]$Url,
        [string[]]$Hosts
    )
    try {
        $uri = [Uri]$Url
    }
    catch {
        return $false
    }
    return ($Hosts -contains $uri.Host)
}

function Test-ScoopMirrorAccelIsOfficial {
    $cfg = Get-ScoopMirrorAccelConfig
    if (-not $cfg) { return $true }
    return [string]::IsNullOrWhiteSpace([string]$cfg.ActivePrefix)
}

function Test-ScoopMirrorGithubPageHost {
    param([string]$Url)
    try { $hostName = ([Uri]$Url).Host }
    catch { return $false }
    return ($hostName -eq 'github.com' -or $hostName -eq 'www.github.com')
}

function Get-ScoopMirrorRedirectLocation {
    param(
        [string]$Url,
        [string]$Method = 'HEAD'
    )

    if (-not $script:ScoopMirrorTlsReady) {
        try {
            [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
        }
        catch { }
        $script:ScoopMirrorTlsReady = $true
    }

    $resp = $null
    try {
        $req = [System.Net.HttpWebRequest]::Create($Url)
        $req.AllowAutoRedirect = $false
        $req.Method = $Method
        $req.Timeout = 10000
        $req.ReadWriteTimeout = 10000
        $req.UserAgent = 'Scoop/1.0 (+http://scoop.sh/)'
        $req.Accept = '*/*'
        try {
            $resp = $req.GetResponse()
        }
        catch [System.Net.WebException] {
            $resp = $_.Exception.Response
            if (-not $resp) {
                if ($Method -eq 'HEAD') {
                    return (Get-ScoopMirrorRedirectLocation -Url $Url -Method 'GET')
                }
                return $null
            }
        }

        $code = [int]$resp.StatusCode
        if ($code -lt 300 -or $code -ge 400) {
            if ($Method -eq 'HEAD' -and ($code -eq 403 -or $code -eq 405 -or $code -eq 501)) {
                $resp.Close()
                $resp = $null
                return (Get-ScoopMirrorRedirectLocation -Url $Url -Method 'GET')
            }
            return $null
        }

        $loc = [string]$resp.Headers['Location']
        if ([string]::IsNullOrWhiteSpace($loc)) { return $null }
        return ([Uri]::new([Uri]$Url, $loc)).AbsoluteUri
    }
    catch {
        if ($Method -eq 'HEAD') {
            return (Get-ScoopMirrorRedirectLocation -Url $Url -Method 'GET')
        }
        return $null
    }
    finally {
        if ($resp) { $resp.Close() }
    }
}

# Follow vendor hops and keep the github.com URL so the active mirror can rewrite it.
function Resolve-ScoopMirrorGithubHop {
    param([string]$Url)

    if ([string]::IsNullOrWhiteSpace($Url)) { return $Url }
    if (-not $script:ScoopMirrorGithubHopCache) { $script:ScoopMirrorGithubHopCache = @{} }
    if ($script:ScoopMirrorGithubHopCache.ContainsKey($Url)) {
        return $script:ScoopMirrorGithubHopCache[$Url]
    }

    $resolved = $Url
    $current = $Url
    for ($i = 0; $i -lt 6; $i++) {
        if (Test-ScoopMirrorGithubPageHost -Url $current) {
            $resolved = $current
            break
        }
        $next = Get-ScoopMirrorRedirectLocation -Url $current
        if ([string]::IsNullOrWhiteSpace($next) -or $next -eq $current) { break }
        $current = $next
    }

    $script:ScoopMirrorGithubHopCache[$Url] = $resolved
    return $resolved
}

function Resolve-ScoopMirrorAccelUrl {
    param([string]$Url)

    $cfg = Get-ScoopMirrorAccelConfig
    if (-not $cfg) { return $Url }

    $bare = Strip-ScoopMirrorAccelPrefix -Url $Url -Prefixes $cfg.Prefixes
    if (Test-ScoopMirrorAccelHost -Url $bare -Hosts $cfg.GithubHosts) { return $bare }
    if (Test-ScoopMirrorAccelIsOfficial) { return $bare }

    $hop = Resolve-ScoopMirrorGithubHop -Url $bare
    if (Test-ScoopMirrorGithubPageHost -Url $hop) { return $hop }
    return $bare
}

function Get-ScoopMirrorAccelCandidates {
    param([string]$Url)

    $cfg = Get-ScoopMirrorAccelConfig
    if (-not $cfg) {
        $one = New-Object System.Collections.Generic.List[string]
        [void]$one.Add($Url)
        return $one
    }

    $bare = Resolve-ScoopMirrorAccelUrl -Url $Url
    if (-not (Test-ScoopMirrorAccelHost -Url $bare -Hosts $cfg.GithubHosts)) {
        $one = New-Object System.Collections.Generic.List[string]
        [void]$one.Add($bare)
        return $one
    }

    # Official: bare GitHub URL only — never probe mirror prefixes.
    $active = [string]$cfg.ActivePrefix
    if ([string]::IsNullOrWhiteSpace($active)) {
        $one = New-Object System.Collections.Generic.List[string]
        [void]$one.Add($bare)
        return $one
    }

    # Mirror selected: active → other mirrors → official.
    $list = New-Object System.Collections.Generic.List[string]
    $first = $active + $bare
    if (-not $list.Contains($first)) { [void]$list.Add($first) }
    foreach ($p in $cfg.Prefixes) {
        if ($p -eq $active) { continue }
        $candidate = $p + $bare
        if (-not $list.Contains($candidate)) { [void]$list.Add($candidate) }
    }
    if (-not $list.Contains($bare)) { [void]$list.Add($bare) }
    return $list
}

function Get-ScoopMirrorAccelLabelFromUrl {
    param([string]$Url)

    $cfg = Get-ScoopMirrorAccelConfig
    if (-not $cfg) { return 'direct' }
    foreach ($mirror in @($cfg.Mirrors)) {
        if ($Url.StartsWith($mirror.Prefix, [StringComparison]::OrdinalIgnoreCase)) { return $mirror.Id }
    }
    if (Test-ScoopMirrorAccelHost -Url $Url -Hosts $cfg.GithubHosts) { return 'official' }
    return 'direct'
}

function Write-ScoopMirrorAccelUsed {
    param([string]$Url)

    $label = Get-ScoopMirrorAccelLabelFromUrl -Url $Url
    if ($script:ScoopMirrorAccelLastShown -eq $label) { return }
    $script:ScoopMirrorAccelLastShown = $label
    Write-Host "Scoop source: $label" -ForegroundColor Cyan
}

function Write-ScoopMirrorAccelCacheUsed {
    if ($script:ScoopMirrorAccelLastShown -eq 'cache') { return }
    $script:ScoopMirrorAccelLastShown = 'cache'
    Write-Host 'Scoop source: cache' -ForegroundColor Cyan
}

function Get-ScoopMirrorAccelDirectHosts {
    param([string[]]$Urls)

    $cfg = Get-ScoopMirrorAccelConfig
    if (-not $cfg) { return @() }
    $hosts = New-Object System.Collections.Generic.List[string]
    foreach ($url in @($Urls)) {
        $bare = Resolve-ScoopMirrorAccelUrl -Url $url
        if (Test-ScoopMirrorAccelHost -Url $bare -Hosts $cfg.GithubHosts) { continue }
        try { $hostName = ([Uri]$bare).Host }
        catch { continue }
        if (-not [string]::IsNullOrWhiteSpace($hostName) -and -not $hosts.Contains($hostName)) {
            [void]$hosts.Add($hostName)
        }
    }
    return $hosts.ToArray()
}

function Write-ScoopMirrorAccelDirectNotice {
    param([string[]]$Hosts)
    if ($Hosts.Count -eq 0) { return }
    $script:ScoopMirrorAccelLastShown = 'direct'
    Write-Host "▲ Scoop source: direct ($($Hosts -join ', '); GitHub mirror unavailable for this host)" -ForegroundColor Yellow
}

function ConvertTo-ScoopMirrorUrl {
    param([string]$Url)

    if ([string]::IsNullOrWhiteSpace($Url)) { return $Url }

    $cfg = Get-ScoopMirrorAccelConfig
    if (-not $cfg) { return $Url }

    $bare = Resolve-ScoopMirrorAccelUrl -Url $Url
    if (-not (Test-ScoopMirrorAccelHost -Url $bare -Hosts $cfg.GithubHosts)) {
        return $bare
    }

    $candidates = @(Get-ScoopMirrorAccelCandidates -Url $bare)
    if ($candidates.Count -eq 0) { return $bare }

    $idx = 0
    if ($null -ne $script:ScoopMirrorAria2Attempt) {
        $idx = [int]$script:ScoopMirrorAria2Attempt
    }
    if ($idx -lt 0) { $idx = 0 }
    if ($idx -ge $candidates.Count) { $idx = $candidates.Count - 1 }
    return $candidates[$idx]
}

# Git remotes: strip known prefixes, rewrite GitHub hosts, leave other hosts bare.
function ConvertTo-ScoopMirrorGitUrl {
    param([string]$Url)

    if ([string]::IsNullOrWhiteSpace($Url)) { return $Url }

    $cfg = Get-ScoopMirrorAccelConfig
    if (-not $cfg) { return $Url }

    $bare = Strip-ScoopMirrorAccelPrefix -Url $Url.Trim() -Prefixes $cfg.Prefixes
    if (-not (Test-ScoopMirrorAccelHost -Url $bare -Hosts $cfg.GithubHosts)) {
        return $bare
    }
    $active = [string]$cfg.ActivePrefix
    if ([string]::IsNullOrWhiteSpace($active)) { return $bare }
    return ($active + $bare)
}

function Get-ScoopMirrorBucketRepoUrl {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [string]$Repo = ''
    )

    $repo = [string]$Repo
    if ([string]::IsNullOrWhiteSpace($repo)) {
        if ([string]::IsNullOrWhiteSpace($env:SCOOP)) { return '' }
        $bucketsJson = Join-Path $env:SCOOP 'apps\scoop\current\buckets.json'
        if (-not (Test-Path -LiteralPath $bucketsJson)) { return '' }
        $known = Get-Content -LiteralPath $bucketsJson -Raw -Encoding UTF8 | ConvertFrom-Json
        $prop = $known.PSObject.Properties[$Name]
        if (-not $prop) { return '' }
        $repo = [string]$prop.Value
    }
    if ([string]::IsNullOrWhiteSpace($repo)) { return '' }
    return (ConvertTo-ScoopMirrorGitUrl -Url $repo)
}
