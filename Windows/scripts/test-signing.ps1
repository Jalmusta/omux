# Run in a separate pwsh process. Only the Windows certificate lookup is simulated.
$ErrorActionPreference = 'Stop'
$dir = (New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ([guid]::NewGuid()))).FullName
function Get-AuthenticodeSignature([string]$LiteralPath) {
    if ($LiteralPath -ne $file) { throw 'Unexpected installer' }
    return $signature
}
function MustReject([string]$Phase, [string]$Reason) {
    try { & "$PSScriptRoot/check-signing.ps1" -Phase $Phase -Directory $dir }
    catch {
        if ($_.Exception.Message -notmatch $Reason) { throw }
        return
    }
    throw "Accepted invalid signing evidence for $Phase"
}
try {
    $env:VERSION = '1.2.3'
    $env:GITHUB_SHA = 'a' * 40
    $env:EXPECTED_PUBLISHER = 'CN=Example'
    $name = 'omux-windows-x64-1.2.3-setup.exe'
    $file = Join-Path $dir $name
    $report = Join-Path $dir 'windows-verification.json'
    $sums = Join-Path $dir 'SHA256SUMS.txt'
    'fixture' | Set-Content $file
    $original = (Get-FileHash $file).Hash
    "$original  $name" | Set-Content $sums
    $signature = @{Status='NotSigned'}
    @{
        installer=$name; commit=$env:GITHUB_SHA; architecture='x64'; signing='NotSigned'
        installed=$true; restored=$true; localWebPreview=$true; uninstalled=$true
        preservedWorkspace=$true; sha256=$original
    } | ConvertTo-Json | Set-Content $report
    $path = & "$PSScriptRoot/check-signing.ps1" -Phase Input -Directory $dir
    if ($path -ne $file) { throw 'Wrong candidate' }
    $env:GITHUB_SHA = 'b' * 40
    MustReject Input 'tested Windows build'
    $env:GITHUB_SHA = 'a' * 40
    'signature' | Add-Content $file
    MustReject Input 'exact unsigned installer'
    MustReject Signed 'valid timestamped'
    $signature = @{Status='Valid'; SignatureType='Authenticode'; TimeStamperCertificate=$null
        SignerCertificate=@{Subject='CN=Example'}}
    MustReject Signed 'valid timestamped'
    $signature.TimeStamperCertificate = 'timestamp'
    $signature.SignerCertificate.Subject = 'CN=Wrong'
    MustReject Signed 'valid timestamped'
    $signature.SignerCertificate.Subject = $env:EXPECTED_PUBLISHER
    & "$PSScriptRoot/check-signing.ps1" -Phase Signed -Directory $dir
    $result = Get-Content $report -Raw | ConvertFrom-Json
    $hash = (Get-FileHash $file).Hash
    if ($result.sha256 -ne $hash -or $result.testedUnsignedSha256 -ne $original -or
        $result.signing -ne 'Valid' -or !$result.timestamped -or $result.publisher -ne $env:EXPECTED_PUBLISHER -or
        (Get-Content $sums -Raw) -ne "$hash  $name`n") { throw 'Invalid final report or checksum' }
    'Windows signing checks passed'
} finally {
    Remove-Item -LiteralPath $dir -Recurse -Force
}
