# Print the active-mirror git URL for `scoop bucket add`.
param(
    [Parameter(Mandatory = $true)][string]$Name,
    [string]$Repo = ''
)

$shared = Join-Path $PSScriptRoot 'shared.ps1'
if (-not (Test-Path -LiteralPath $shared)) {
    exit 1
}
. $shared

$url = Get-ScoopMirrorBucketRepoUrl -Name $Name -Repo $Repo
if ([string]::IsNullOrWhiteSpace($url)) {
    exit 1
}
Write-Output $url
