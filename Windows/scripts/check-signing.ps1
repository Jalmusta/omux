param(
    [Parameter(Mandatory)][ValidateSet('Input', 'Signed')][string]$Phase,
    [string]$Directory = 'candidate'
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
if ($env:VERSION -notmatch '^[0-9]+\.[0-9]+\.[0-9]+$' -or
    [string]::IsNullOrWhiteSpace($env:EXPECTED_PUBLISHER)) {
    throw 'Expected a stable version and a configured publisher subject.'
}
$name = "omux-windows-x64-$env:VERSION-setup.exe"
$file = Get-Item -LiteralPath (Join-Path $Directory $name)
$reportPath = Join-Path $Directory 'windows-verification.json'
$checksums = Join-Path $Directory 'SHA256SUMS.txt'
$report = Get-Content -LiteralPath $reportPath -Raw | ConvertFrom-Json -AsHashtable
if (!$env:GITHUB_SHA -or $report.commit -ne $env:GITHUB_SHA -or $report.installer -cne $name -or
    $report.architecture -ne 'x64' -or $report.signing -ne 'NotSigned' -or
    !$report.installed -or !$report.localWebPreview -or !$report.restored -or
    !$report.uninstalled -or !$report.preservedWorkspace) {
    throw 'The installer does not match the tested Windows build.'
}

$hash = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash.ToLowerInvariant()
$signature = Get-AuthenticodeSignature -LiteralPath $file.FullName
if ($Phase -eq 'Input') {
    if ($signature.Status -ne 'NotSigned' -or $report.sha256 -ne $hash -or
        (Get-Content -LiteralPath $checksums -Raw).TrimEnd() -ne "$hash  $name") {
        throw 'Expected the exact unsigned installer that passed the Windows tests.'
    }
    return $file.FullName
}

if ($signature.Status -ne 'Valid' -or $signature.SignatureType -ne 'Authenticode' -or
    !$signature.TimeStamperCertificate -or !$signature.SignerCertificate -or
    $signature.SignerCertificate.Subject -cne $env:EXPECTED_PUBLISHER -or $hash -eq $report.sha256) {
    throw 'A valid timestamped Authenticode signature from the configured publisher is required.'
}
$report.testedUnsignedSha256 = $report.sha256
$report.sha256 = $hash
$report.signing = 'Valid'
$report.publisher = $signature.SignerCertificate.Subject
$report.timestamped = $true
$report | ConvertTo-Json -Depth 10 | Set-Content -LiteralPath $reportPath -Encoding utf8NoBOM
# The Linux publication runner consumes a single LF-terminated checksum.
"$hash  $name`n" | Set-Content -LiteralPath $checksums -Encoding ascii -NoNewline
