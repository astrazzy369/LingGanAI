#requires -Version 5.1
[CmdletBinding()]
param([switch]$CheckOnly)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$root = Split-Path -Parent $PSScriptRoot
$lockPath = Join-Path $root '.local\.data.pid'

# Coordinate with the same per-installation lock used by start and backup.
function Enter-CommunityInstall {
    [void][IO.Directory]::CreateDirectory((Split-Path -Parent $lockPath))
    try {
        $handle = [IO.File]::Open($lockPath, 'CreateNew', 'ReadWrite', 'Read')
    } catch [IO.IOException] {
        if (-not [IO.File]::Exists($lockPath)) { throw }
        try {
            $handle = [IO.File]::Open($lockPath, 'Open', 'ReadWrite', 'Read')
        } catch {
            throw '社区版目录正忙。请先运行 3.停止灵感AI.bat，等待备份或安装结束。'
        }
        try {
            $reader = [IO.StreamReader]::new($handle, [Text.Encoding]::ASCII, $false, 128, $true)
            try { $owner = $reader.ReadToEnd().Trim() } finally { $reader.Dispose() }
            if ($owner -notmatch '^[1-9][0-9]{0,9}$' -or (Get-Process -Id ([int]$owner) -ErrorAction SilentlyContinue)) {
                throw '社区版正在运行或目录正忙。请先运行 3.停止灵感AI.bat，等待备份或安装结束。'
            }
        } catch {
            $handle.Dispose()
            throw
        }
    }
    try {
        $bytes = [Text.Encoding]::ASCII.GetBytes([string]$PID)
        $handle.Position = 0
        $handle.Write($bytes, 0, $bytes.Length)
        $handle.SetLength($bytes.Length)
        $handle.Flush($true)
        return $handle
    } catch {
        $handle.Dispose()
        throw
    }
}

function Test-CommunityNode {
    if (-not (Get-Command node.exe -ErrorAction SilentlyContinue) -or
        -not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) { return $false }
    $version = & node.exe -p 'process.versions.node'
    if ($LASTEXITCODE -ne 0 -or [int]($version -split '\.')[0] -lt 24) { return $false }
    $npm = & npm.cmd --version
    if ($LASTEXITCODE -ne 0) { return $false }
    Write-Host "Node.js $version   npm $npm"
    return $true
}

function Test-CommunityFFmpeg {
    foreach ($tool in 'ffmpeg.exe','ffprobe.exe') {
        if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { return $false }
        & $tool -version | Out-Null
        if ($LASTEXITCODE -ne 0) { return $false }
    }
    Write-Host 'FFmpeg 和 FFprobe 可用'
    return $true
}

function Install-CommunityTool([string]$Id, [string]$Title) {
    if ($CheckOnly -or -not (Get-Command winget.exe -ErrorAction SilentlyContinue)) {
        throw "请先安装 $Title，并重新打开此脚本。"
    }
    $reply = Read-Host "缺少 $Title。是否用 WinGet 联网下载安装 $Id？输入 Y 同意，直接回车取消"
    if ($reply -ne 'Y') { throw "已取消安装 $Title。" }
    & winget.exe install --exact --source winget --id $Id
    if ($LASTEXITCODE -ne 0) { throw "WinGet 未完成安装，请检查以上提示或自行安装 $Title。" }
    $env:Path = @([Environment]::GetEnvironmentVariable('Path', 'Machine'),
        [Environment]::GetEnvironmentVariable('Path', 'User'), $env:Path) -join ';'
}

function Test-CommunityPackages([string]$Directory) {
    # Check both npm trees against their own lock files, including Windows ExifTool.
    $probe = @'
const fs = require('node:fs')
const dir = process.argv[1]
const pkg = require(dir + '/package.json')
const lock = require(dir + '/package-lock.json').packages
const names = {...pkg.dependencies, ...pkg.devDependencies, ...pkg.optionalDependencies}
for (const name of Object.keys(names)) {
    const key = 'node_modules/' + name
    const file = dir + '/' + key + '/package.json'
    if (!fs.existsSync(file) || require(file).version !== lock[key]?.version) process.exit(1)
}
if (!fs.existsSync(dir + '/node_modules/vite/bin/vite.js')) process.exit(1)
if (dir === '.' && (!fs.existsSync('node_modules/.bin/vite.cmd') ||
    !fs.existsSync('node_modules/exiftool-vendored.exe/bin/exiftool.exe'))) process.exit(1)
'@
    & node.exe -e $probe $Directory
    return ($LASTEXITCODE -eq 0)
}

function Install-CommunityPackages([string]$Directory, [string]$Title) {
    if (-not (Test-CommunityPackages $Directory)) {
        if ($CheckOnly) { throw "$Title 依赖缺失或版本不符，请运行 1.安装运行环境.bat。" }
        $reply = Read-Host "$Title 依赖缺失或版本不符。npm ci 会重建对应的 node_modules，可能联网下载依赖。输入 Y 继续，直接回车取消"
        if ($reply -ne 'Y') { throw '已取消安装依赖。' }
        Push-Location -LiteralPath $Directory
        try {
            & npm.cmd ci --include=dev --include=optional --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) { throw "$Title 依赖安装失败，请检查 npm 软件源和网络。" }
        } finally { Pop-Location }
        if (-not (Test-CommunityPackages $Directory)) { throw "$Title 依赖仍不完整，请检查安装日志。" }
    }
    Write-Host "$Title 依赖已就绪"
}

Push-Location -LiteralPath $root
$lock = $null
$code = 0
try {
    Write-Host '灵感 AI 社区版 · 运行环境'
    if (-not $CheckOnly) { $lock = Enter-CommunityInstall }
    if (-not (Test-CommunityNode)) {
        Install-CommunityTool 'OpenJS.NodeJS.LTS' 'Node.js 24 或更高版本（含 npm）'
        if (-not (Test-CommunityNode)) { throw '未检测到 Node.js 24+ 与 npm，请重新打开终端后再试。' }
    }
    if (-not (Test-CommunityFFmpeg)) {
        Install-CommunityTool 'Gyan.FFmpeg' 'FFmpeg 和 FFprobe'
        if (-not (Test-CommunityFFmpeg)) { throw '未检测到 FFmpeg 和 FFprobe，请确认已加入 PATH。' }
    }
    Install-CommunityPackages '.' '工作台'
    Install-CommunityPackages './commerce-lab' '无限画布'
    $locale = $env:LC_ALL
    try {
        $env:LC_ALL = 'C'
        $exif = & '.\node_modules\exiftool-vendored.exe\bin\exiftool.exe' -ver
    } finally { $env:LC_ALL = $locale }
    if ($LASTEXITCODE -ne 0) { throw '项目自带的 ExifTool 无法运行，请检查防病毒软件和文件权限。' }
    Write-Host "ExifTool $exif 可用"
    if (-not $CheckOnly) {
        & npm.cmd run doctor
        if ($LASTEXITCODE -ne 0) { throw '环境检查未通过。请运行 5.检查运行环境.bat 查看详情。' }
        Write-Host '正在构建工作台和无限画布，请稍候。'
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw '构建失败，请检查以上错误。' }
    }
    foreach ($file in 'dist\worker.mjs','dist\client\index.html','dist\client\canvas-static\editor.shell','dist\community-source.zip') {
        if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "缺少 $file，请运行 1.安装运行环境.bat。" }
    }
    Write-Host '运行环境已准备好。请双击 2.启动灵感AI.bat。' -ForegroundColor Green
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    $code = 1
} finally {
    if ($null -ne $lock) {
        $lock.Dispose()
        if ([IO.File]::Exists($lockPath) -and [IO.File]::ReadAllText($lockPath) -eq [string]$PID) {
            Remove-Item -LiteralPath $lockPath
        }
    }
    Pop-Location
}
exit $code
