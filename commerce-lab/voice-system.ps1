param([Parameter(Mandatory=$true)][string]$Manifest)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$job = Get-Content -LiteralPath $Manifest -Raw -Encoding UTF8 | ConvertFrom-Json
$cls = [Windows.Media.SpeechSynthesis.SpeechSynthesizer,Windows.Media.SpeechSynthesis,ContentType=WindowsRuntime]
$streamType = [Windows.Media.SpeechSynthesis.SpeechSynthesisStream,Windows.Media.SpeechSynthesis,ContentType=WindowsRuntime]
$method = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetGenericArguments().Count -eq 1 } | Select-Object -First 1
$voice = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer
try {
    $speaker = $cls::AllVoices | Where-Object { $_.DisplayName -eq $job.voice } | Select-Object -First 1
    if (!$speaker) { throw 'Voice not installed' }
    $voice.Voice = $speaker
    $voice.Options.SpeakingRate = 1 + 0.08 * $job.rate
    foreach ($entry in $job.items) {
        $part = $entry.path + '.part'
        $op = $voice.SynthesizeTextToStreamAsync([string]$entry.text)
        $stream = $method.MakeGenericMethod($streamType).Invoke($null,@($op)).GetAwaiter().GetResult()
        $reader = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)
        $writer = [System.IO.File]::Create($part)
        try { $reader.CopyTo($writer) }
        finally { $writer.Dispose(); $reader.Dispose(); $stream.Dispose() }
        Move-Item -LiteralPath $part -Destination $entry.path -Force
    }
} finally {
    $voice.Dispose()
}
