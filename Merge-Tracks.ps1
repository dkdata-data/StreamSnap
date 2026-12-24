param([string]$Video, [string]$Audio, [string]$OutputFile)
$ErrorActionPreference = 'Stop'
function Select-TrackFile([string]$Title) {
    Add-Type -AssemblyName System.Windows.Forms
    $dialog = New-Object System.Windows.Forms.OpenFileDialog
    $dialog.Title = $Title
    $dialog.Filter = '媒体文件|*.mp4;*.m4a;*.m4s;*.aac;*.ts;*.webm;*.mov;*.mkv'
    try {
        if ($dialog.ShowDialog() -ne 'OK') { throw '已取消选择。' }
        return $dialog.FileName
    } finally { $dialog.Dispose() }
}
function Get-LocalMediaPath([string]$Path) {
    $file = Get-Item -LiteralPath $Path
    if ($file.PSIsContainer -or $file.FullName -notmatch '^[a-zA-Z]:\\' -or $file.Extension -notmatch '^\.(mp4|m4a|m4s|aac|ts|webm|mov|mkv)$') {
        throw '仅接受本机媒体文件。'
    }
    return $file.FullName
}
$ffmpeg = (Get-Command ffmpeg.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
if (!$Video) { $Video = Select-TrackFile '第一步 · 选择已保存的完整视频轨' }
if (!$Audio) { $Audio = Select-TrackFile '第二步 · 选择同一作品的完整音轨' }
$Video = Get-LocalMediaPath $Video
$Audio = Get-LocalMediaPath $Audio
if ($Video -eq $Audio) { throw '请选择两个不同的文件。' }
if (!$OutputFile) {
    $OutputFile = [IO.Path]::ChangeExtension($Video, ('合并-' + (Get-Date -Format 'yyyyMMdd-HHmmss') + '.mp4'))
}
if ($OutputFile -notmatch '^[a-zA-Z]:\\.+\.mp4$' -or (Test-Path -LiteralPath $OutputFile)) { throw '请选择尚不存在的本机 MP4 输出文件。' }
& $ffmpeg -hide_banner -v error -nostdin -n -xerror -protocol_whitelist file -format_whitelist mov,matroska,webm,mpegts,aac -i $Video -protocol_whitelist file -format_whitelist mov,matroska,webm,mpegts,aac -i $Audio -map 0:v:0 -map 1:a:0 -c copy -movflags +faststart $OutputFile
if ($LASTEXITCODE -ne 0) { throw '合并失败，请确认两份文件完整、未加密且兼容 MP4。' }
Write-Output "合并完成  $OutputFile"
