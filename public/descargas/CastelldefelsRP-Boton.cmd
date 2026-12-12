<# : Castelldefels RP - boton de la PDA / Tablet encima de ER:LC
@echo off
rem Saca un boton pequeno encima de Roblox. Al pulsarlo se abre la PDA o la Tablet a pantalla completa.
rem No necesita instalar nada: usa Windows PowerShell y Microsoft Edge (o Chrome).
start "" /min powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "$f='%~f0'; & ([ScriptBlock]::Create([IO.File]::ReadAllText($f,[Text.Encoding]::UTF8)))"
exit /b
#>

# ---------------------------------------------------------------------------------------------
#  Castelldefels RP · botón flotante para ER:LC (Windows)
#  - Sale solo encima de Roblox mientras juegas (y se esconde cuando no).
#  - Clic: abre la PDA (civiles) o la Tablet (servicios) a pantalla completa. Otro clic: la cierra.
#  - Arrástralo donde quieras; recuerda el sitio. Clic derecho: opciones.
#  - Se queda en el inicio de Windows para estar listo cada vez que abras Roblox.
# ---------------------------------------------------------------------------------------------
$ErrorActionPreference = 'SilentlyContinue'
$global:URL = 'https://castelldefels-rp.vercel.app/?full=1'
$global:SELF = $f

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class CrpWin {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int i);
  [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr h, int i, int v);
}
"@

# Una sola copia a la vez
$created = $false
$global:MUTEX = New-Object System.Threading.Mutex($true, 'CastelldefelsRP-Boton', [ref]$created)
if (-not $created) { return }

$global:DIR = Join-Path $env:LOCALAPPDATA 'CastelldefelsRP'
New-Item -ItemType Directory -Force -Path $global:DIR | Out-Null
$global:POSFILE = Join-Path $global:DIR 'posicion.txt'
$global:ALWAYSFILE = Join-Path $global:DIR 'mostrar-siempre.txt'
$global:STARTUP = Join-Path ([Environment]::GetFolderPath('Startup')) 'CastelldefelsRP-Boton.cmd'
$global:always = Test-Path $global:ALWAYSFILE
$global:ROBLOX = @('RobloxPlayerBeta', 'Windows10Universal')

# La primera vez se pone en el inicio de Windows; si ya estaba, se actualiza con esta versión.
$markFile = Join-Path $global:DIR 'instalado.txt'
$first = -not (Test-Path $markFile)
if (($first -or (Test-Path $global:STARTUP)) -and $global:SELF -and ($global:SELF -ne $global:STARTUP)) {
  Copy-Item -LiteralPath $global:SELF -Destination $global:STARTUP -Force
}
if ($first) { Set-Content -Path $markFile -Value (Get-Date).ToString('s') }

function global:Find-Browser {
  $list = @(
    "${env:ProgramFiles(x86)}\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Microsoft\Edge\Application\msedge.exe",
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe",
    "${env:ProgramFiles(x86)}\Google\Chrome\Application\chrome.exe",
    "$env:LOCALAPPDATA\Google\Chrome\Application\chrome.exe")
  foreach ($p in $list) { if ($p -and (Test-Path -LiteralPath $p)) { return $p } }
  return $null
}

# La tablet se abre en una ventana propia del navegador (con su propio perfil, para poder cerrarla).
$global:tab = $null
$global:lastScan = [datetime]::MinValue
function global:Get-TabProc {
  if ($global:tab) { try { if (-not $global:tab.HasExited) { return $global:tab } } catch { } }
  $global:tab = $null
  if (((Get-Date) - $global:lastScan).TotalSeconds -lt 3) { return $null }
  $global:lastScan = Get-Date
  $w = Get-CimInstance Win32_Process -Filter "(Name='msedge.exe' OR Name='chrome.exe') AND CommandLine LIKE '%CastelldefelsRP%'" |
    Where-Object { $_.CommandLine -notmatch '--type=' } | Select-Object -First 1
  if ($w) { $global:tab = Get-Process -Id $w.ProcessId }
  return $global:tab
}
function global:Test-TabOpen {
  $tp = Get-TabProc
  if (-not $tp) { return $false }
  $tp.Refresh()
  return ($tp.MainWindowHandle -ne [IntPtr]::Zero)
}
function global:Open-Tab {
  $b = Find-Browser
  if (-not $b) { Start-Process $global:URL; return }
  $prof = Join-Path $global:DIR 'navegador'
  $a = @("--user-data-dir=`"$prof`"", "--app=$($global:URL)", '--start-maximized', '--no-first-run', '--no-default-browser-check')
  $global:tab = Start-Process -FilePath $b -ArgumentList $a -PassThru
  $global:lastScan = (Get-Date).AddSeconds(-2)
}
function global:Focus-Roblox {
  $r = Get-Process -Name $global:ROBLOX | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
  if ($r) { [void][CrpWin]::SetForegroundWindow($r.MainWindowHandle) }
}
function global:Toggle-Tab {
  if (Test-TabOpen) {
    [void]$global:tab.CloseMainWindow()
    Start-Sleep -Milliseconds 150
    Focus-Roblox
  } else { Open-Tab }
  Update-State
}

# ------------------------------------ El botón ------------------------------------
$global:S = 68
$S = $global:S
$global:COLOR = [Drawing.Color]::FromArgb(79, 70, 229)
$global:RED = [Drawing.Color]::FromArgb(220, 38, 38)
$form = New-Object Windows.Forms.Form
$form.FormBorderStyle = 'None'
$form.ShowInTaskbar = $false
$form.TopMost = $true
$form.StartPosition = 'Manual'
$form.Size = New-Object Drawing.Size($S, $S)
$form.BackColor = $global:COLOR
$form.Text = 'Castelldefels RP'
$form.Cursor = [Windows.Forms.Cursors]::Hand
$gp = New-Object Drawing.Drawing2D.GraphicsPath
$gp.AddEllipse(0, 0, $S, $S)
$form.Region = New-Object Drawing.Region($gp)
$global:FORM = $form

$tip = New-Object Windows.Forms.ToolTip
$tip.SetToolTip($form, 'Castelldefels RP: abrir o cerrar la PDA / Tablet (clic derecho: opciones)')

$form.Add_Paint({
  param($s, $e)
  $g = $e.Graphics
  $g.SmoothingMode = 'AntiAlias'
  $S = $global:S
  $ring = New-Object Drawing.Pen([Drawing.Color]::White, 3)
  $g.DrawEllipse($ring, 2, 2, $S - 5, $S - 5)
  $pen = New-Object Drawing.Pen([Drawing.Color]::White, 3)
  $pen.StartCap = 'Round'; $pen.EndCap = 'Round'
  if ($global:wasOpen) {
    $m = [int]($S * 0.34)
    $g.DrawLine($pen, $m, $m, $S - $m, $S - $m)
    $g.DrawLine($pen, $S - $m, $m, $m, $S - $m)
  } else {
    $w = 22; $h = 30; $x = [int](($S - $w) / 2); $y = [int](($S - $h) / 2) - 1
    $r = New-Object Drawing.Drawing2D.GraphicsPath
    $d = 8
    $r.AddArc($x, $y, $d, $d, 180, 90); $r.AddArc($x + $w - $d, $y, $d, $d, 270, 90)
    $r.AddArc($x + $w - $d, $y + $h - $d, $d, $d, 0, 90); $r.AddArc($x, $y + $h - $d, $d, $d, 90, 90)
    $r.CloseFigure()
    $g.DrawPath($pen, $r)
    $g.DrawLine($pen, $x + 8, $y + $h - 6, $x + $w - 8, $y + $h - 6)
  }
})

function global:Save-Pos { Set-Content -Path $global:POSFILE -Value ("{0},{1}" -f $global:FORM.Left, $global:FORM.Top) }
function global:Default-Pos {
  $wa = [Windows.Forms.Screen]::PrimaryScreen.WorkingArea
  return New-Object Drawing.Point(($wa.Right - $global:S - 24), ($wa.Top + 170))
}
$pt = Default-Pos
if (Test-Path $global:POSFILE) {
  $xy = (Get-Content $global:POSFILE -Raw).Trim().Split(',')
  if ($xy.Count -eq 2) {
    $cand = New-Object Drawing.Point([int]$xy[0], [int]$xy[1])
    if ([Windows.Forms.SystemInformation]::VirtualScreen.Contains($cand)) { $pt = $cand }
  }
}
$form.Location = $pt

# Arrastrar para mover; clic para abrir/cerrar.
$global:down = $null; $global:moved = $false
$form.Add_MouseDown({ param($s, $e)
  if ($e.Button -eq [Windows.Forms.MouseButtons]::Left) {
    $global:down = [Windows.Forms.Cursor]::Position; $global:orig = $global:FORM.Location; $global:moved = $false
  } })
$form.Add_MouseMove({ param($s, $e)
  if ($global:down) {
    $p = [Windows.Forms.Cursor]::Position
    $dx = $p.X - $global:down.X; $dy = $p.Y - $global:down.Y
    if ([Math]::Abs($dx) + [Math]::Abs($dy) -gt 5) { $global:moved = $true }
    if ($global:moved) { $global:FORM.Location = New-Object Drawing.Point(($global:orig.X + $dx), ($global:orig.Y + $dy)) }
  } })
$form.Add_MouseUp({ param($s, $e)
  if ($e.Button -eq [Windows.Forms.MouseButtons]::Left -and $global:down) {
    $global:down = $null
    if ($global:moved) { Save-Pos } else { Toggle-Tab }
  } })

# ------------------------------------ Menú ------------------------------------
$menu = New-Object Windows.Forms.ContextMenuStrip
$miOpen = $menu.Items.Add('Abrir / cerrar la PDA o Tablet')
$miOpen.Font = New-Object Drawing.Font($miOpen.Font, [Drawing.FontStyle]::Bold)
$miOpen.Add_Click({ Toggle-Tab })
[void]$menu.Items.Add('-')
$miAlways = New-Object Windows.Forms.ToolStripMenuItem('Mostrar el botón siempre (no solo en Roblox)')
$miAlways.Checked = $global:always
$miAlways.Add_Click({
  $global:always = -not $global:always; $this.Checked = $global:always
  if ($global:always) { Set-Content $global:ALWAYSFILE '1' } else { Remove-Item $global:ALWAYSFILE }
  Update-State })
[void]$menu.Items.Add($miAlways)
$miStart = New-Object Windows.Forms.ToolStripMenuItem('Iniciar con Windows')
$miStart.Checked = Test-Path $global:STARTUP
$miStart.Add_Click({
  if (Test-Path $global:STARTUP) { Remove-Item $global:STARTUP } elseif ($global:SELF) { Copy-Item -LiteralPath $global:SELF -Destination $global:STARTUP -Force }
  $this.Checked = Test-Path $global:STARTUP })
[void]$menu.Items.Add($miStart)
$miPos = $menu.Items.Add('Volver a poner el botón en su sitio')
$miPos.Add_Click({ $global:FORM.Location = Default-Pos; Save-Pos })
[void]$menu.Items.Add('-')
$miExit = $menu.Items.Add('Salir')
$miExit.Add_Click({ $global:TRAY.Visible = $false; $global:TIMER.Stop(); [Windows.Forms.Application]::Exit() })
$menu.Add_Opening({ $global:menuOpen = $true })
$menu.Add_Closed({ $global:menuOpen = $false })
$form.ContextMenuStrip = $menu

# Icono junto al reloj
$bmp = New-Object Drawing.Bitmap(32, 32)
$bg = [Drawing.Graphics]::FromImage($bmp)
$bg.SmoothingMode = 'AntiAlias'
$bg.FillEllipse((New-Object Drawing.SolidBrush($global:COLOR)), 1, 1, 30, 30)
$bg.DrawRectangle((New-Object Drawing.Pen([Drawing.Color]::White, 3)), 10, 7, 12, 18)
$bg.Dispose()
$tray = New-Object Windows.Forms.NotifyIcon
$tray.Icon = [Drawing.Icon]::FromHandle($bmp.GetHicon())
$tray.Text = 'Castelldefels RP - botón de la PDA / Tablet'
$tray.ContextMenuStrip = $menu
$tray.Add_MouseClick({ param($s, $e) if ($e.Button -eq [Windows.Forms.MouseButtons]::Left) { Toggle-Tab } })
$tray.Visible = $true
$global:TRAY = $tray

# Ventana que no roba el foco al juego y no sale en Alt+Tab
$h = $form.Handle
$ex = [CrpWin]::GetWindowLong($h, -20)
[void][CrpWin]::SetWindowLong($h, -20, ($ex -bor 0x08000000 -bor 0x80 -bor 0x8))
$global:HWND = $h
$form.Show()
$global:shown = $true
$global:wasOpen = $false

function global:Update-State {
  $rob = @(Get-Process -Name $global:ROBLOX)
  $open = Test-TabOpen
  $fpid = [uint32]0
  [void][CrpWin]::GetWindowThreadProcessId([CrpWin]::GetForegroundWindow(), [ref]$fpid)
  $ids = @($rob | ForEach-Object { $_.Id }) + @($PID)
  if ($global:tab) { $ids += $global:tab.Id }
  $show = $global:always -or $open -or ($rob.Count -gt 0 -and ($ids -contains [int]$fpid))
  if ($global:down -or $global:menuOpen) { $show = $true }
  if ($show) {
    # SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_SHOWWINDOW, siempre encima
    [void][CrpWin]::SetWindowPos($global:HWND, [IntPtr](-1), 0, 0, 0, 0, 0x53)
    $global:shown = $true
  } elseif ($global:shown) {
    [void][CrpWin]::ShowWindow($global:HWND, 0)
    $global:shown = $false
  }
  if ($open -ne $global:wasOpen) {
    $global:wasOpen = $open
    $global:FORM.BackColor = $(if ($open) { $global:RED } else { $global:COLOR })
    $global:FORM.Invalidate()
  }
}

$timer = New-Object Windows.Forms.Timer
$timer.Interval = 700
$timer.Add_Tick({ Update-State })
$global:TIMER = $timer
$timer.Start()
Update-State

if ($first) {
  $tray.ShowBalloonTip(9000, 'Castelldefels RP', 'Listo. El botón saldrá encima de Roblox cuando juegues a ER:LC. Clic: abre la PDA / Tablet. Clic derecho: opciones.', 'Info')
}

[Windows.Forms.Application]::Run()
$tray.Visible = $false
$global:MUTEX.ReleaseMutex()
