<# : Castelldefels RP - boton de la PDA / Tablet encima de ER:LC
@echo off
rem Saca un boton pequeno encima de Roblox. Al pulsarlo se abre la PDA o la Tablet a pantalla completa.
rem No necesita instalar nada: usa Windows PowerShell y tu navegador (Chrome, Edge o Brave).
start "" /min powershell -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -Command "$f='%~f0'; & ([ScriptBlock]::Create([IO.File]::ReadAllText($f,[Text.Encoding]::UTF8)))"
exit /b
#>

# ---------------------------------------------------------------------------------------------
#  Castelldefels RP · botón flotante para ER:LC (Windows) · versión 2
#  - Sale solo encima de Roblox mientras juegas (y se esconde cuando no).
#  - Clic: abre la PDA (civiles) o la Tablet (servicios) a pantalla completa. Otro clic: la cierra.
#  - Se abre en TU navegador de siempre, con tu sesión: no hay que volver a entrar con Discord.
#  - Arrástralo donde quieras; recuerda el sitio. Clic derecho: opciones.
#  - Se queda en el inicio de Windows para estar listo cada vez que abras Roblox.
# ---------------------------------------------------------------------------------------------
$ErrorActionPreference = 'SilentlyContinue'
$global:URL = 'https://castelldefels-rp.vercel.app/?full=1'
$global:SELF = $f

Add-Type -AssemblyName System.Windows.Forms, System.Drawing
Add-Type -ReferencedAssemblies System.Windows.Forms, System.Drawing -TypeDefinition @"
using System;
using System.Text;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Windows.Forms;
using System.Runtime.InteropServices;

public static class CrpWin {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder s, int n);
  delegate bool EnumProc(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc cb, IntPtr l);

  // Ventana de la tablet abierta como app (Chrome/Edge/Brave con --app): su título es
  // "PDA · Castelldefels RP" o "Tablet · Castelldefels RP", sin el " - Google Chrome" de las pestañas.
  public static IntPtr FindTab() {
    IntPtr found = IntPtr.Zero;
    EnumWindows(delegate (IntPtr h, IntPtr l) {
      if (!IsWindowVisible(h)) return true;
      StringBuilder c = new StringBuilder(64); GetClassName(h, c, 64);
      if (c.ToString() != "Chrome_WidgetWin_1") return true;
      StringBuilder t = new StringBuilder(256); GetWindowText(h, t, 256);
      string s = t.ToString();
      if (s.IndexOf("Castelldefels", StringComparison.OrdinalIgnoreCase) >= 0 && s.IndexOf(" - ") < 0) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}

// El botón: ventana en capas con transparencia real (bordes suaves y sombra), a la resolución de la pantalla.
public class CrpBubble : Form {
  [StructLayout(LayoutKind.Sequential)] struct SZ { public int cx, cy; }
  [StructLayout(LayoutKind.Sequential)] struct PT { public int x, y; }
  [StructLayout(LayoutKind.Sequential, Pack = 1)] struct BLEND { public byte op, flags, alpha, fmt; }
  [DllImport("user32.dll")] static extern bool UpdateLayeredWindow(IntPtr h, IntPtr dst, IntPtr ptDst, ref SZ size, IntPtr src, ref PT ptSrc, int key, ref BLEND blend, int flags);
  [DllImport("user32.dll")] static extern IntPtr GetDC(IntPtr h);
  [DllImport("user32.dll")] static extern int ReleaseDC(IntPtr h, IntPtr dc);
  [DllImport("gdi32.dll")] static extern IntPtr CreateCompatibleDC(IntPtr dc);
  [DllImport("gdi32.dll")] static extern IntPtr SelectObject(IntPtr dc, IntPtr o);
  [DllImport("gdi32.dll")] static extern bool DeleteObject(IntPtr o);
  [DllImport("gdi32.dll")] static extern bool DeleteDC(IntPtr dc);

  public CrpBubble() {
    FormBorderStyle = FormBorderStyle.None; ShowInTaskbar = false; StartPosition = FormStartPosition.Manual;
    TopMost = true; Text = "Castelldefels RP"; Cursor = Cursors.Hand;
  }
  protected override bool ShowWithoutActivation { get { return true; } }
  protected override CreateParams CreateParams {
    get { CreateParams cp = base.CreateParams; cp.ExStyle |= 0x80000 | 0x08000000 | 0x80 | 0x8; return cp; }
  }

  static GraphicsPath Round(float x, float y, float w, float h, float r) {
    GraphicsPath p = new GraphicsPath(); float d = r * 2;
    p.AddArc(x, y, d, d, 180, 90); p.AddArc(x + w - d, y, d, d, 270, 90);
    p.AddArc(x + w - d, y + h - d, d, d, 0, 90); p.AddArc(x, y + h - d, d, d, 90, 90);
    p.CloseFigure(); return p;
  }

  // size = lado total en píxeles; pad = margen para la sombra.
  public static Bitmap Render(int size, int pad, bool open, bool hover) {
    Bitmap b = new Bitmap(size, size, System.Drawing.Imaging.PixelFormat.Format32bppArgb);
    using (Graphics g = Graphics.FromImage(b)) {
      g.SmoothingMode = SmoothingMode.AntiAlias; g.PixelOffsetMode = PixelOffsetMode.HighQuality;
      g.CompositingQuality = CompositingQuality.HighQuality; g.Clear(Color.Transparent);
      float d = size - pad * 2, x = pad, y = pad;
      // sombra suave
      for (int i = pad; i > 0; i--) {
        int a = (int)(38.0 * (pad - i + 1) / pad / 2.2);
        using (SolidBrush sb = new SolidBrush(Color.FromArgb(a, 0, 0, 0)))
          g.FillEllipse(sb, x - i + 1, y - i + pad * 0.35f + 1, d + 2 * i - 2, d + 2 * i - 2);
      }
      Color c1 = open ? Color.FromArgb(248, 113, 113) : Color.FromArgb(129, 140, 248);
      Color c2 = open ? Color.FromArgb(185, 28, 28) : Color.FromArgb(67, 56, 202);
      if (hover) { c1 = ControlPaint.Light(c1, 0.25f); c2 = ControlPaint.Light(c2, 0.25f); }
      RectangleF r = new RectangleF(x, y, d, d);
      using (LinearGradientBrush lg = new LinearGradientBrush(r, c1, c2, 60f)) g.FillEllipse(lg, r);
      float ring = Math.Max(2f, d * 0.045f);
      using (Pen p = new Pen(Color.FromArgb(235, 255, 255, 255), ring)) g.DrawEllipse(p, x + ring / 2, y + ring / 2, d - ring, d - ring);
      // brillo arriba
      using (GraphicsPath gl = new GraphicsPath()) {
        gl.AddEllipse(x + d * 0.16f, y + d * 0.07f, d * 0.68f, d * 0.42f);
        using (PathGradientBrush pg = new PathGradientBrush(gl)) {
          pg.CenterColor = Color.FromArgb(60, 255, 255, 255); pg.SurroundColors = new Color[] { Color.FromArgb(0, 255, 255, 255) };
          g.FillPath(pg, gl);
        }
      }
      float cx = x + d / 2, cy = y + d / 2, s = d / 64f;
      using (Pen w = new Pen(Color.White, Math.Max(2f, 4.2f * s))) {
        w.StartCap = LineCap.Round; w.EndCap = LineCap.Round; w.LineJoin = LineJoin.Round;
        if (open) {
          float k = 11 * s;
          g.DrawLine(w, cx - k, cy - k, cx + k, cy + k); g.DrawLine(w, cx + k, cy - k, cx - k, cy + k);
        } else {
          float tw = 24 * s, th = 32 * s;
          using (GraphicsPath t = Round(cx - tw / 2, cy - th / 2, tw, th, 5 * s)) g.DrawPath(w, t);
          using (Pen thin = new Pen(Color.White, Math.Max(1.5f, 3f * s))) { thin.StartCap = LineCap.Round; thin.EndCap = LineCap.Round;
            g.DrawLine(thin, cx - 4 * s, cy + th / 2 - 6 * s, cx + 4 * s, cy + th / 2 - 6 * s); }
        }
      }
    }
    return b;
  }

  public void Apply(Bitmap bmp) {
    IntPtr screen = GetDC(IntPtr.Zero), mem = CreateCompatibleDC(screen);
    IntPtr hb = bmp.GetHbitmap(Color.FromArgb(0)), old = SelectObject(mem, hb);
    SZ s = new SZ(); s.cx = bmp.Width; s.cy = bmp.Height; PT p = new PT();
    BLEND bl = new BLEND(); bl.op = 0; bl.flags = 0; bl.alpha = 255; bl.fmt = 1;
    UpdateLayeredWindow(Handle, screen, IntPtr.Zero, ref s, mem, ref p, 0, ref bl, 2);
    SelectObject(mem, old); DeleteObject(hb); DeleteDC(mem); ReleaseDC(IntPtr.Zero, screen);
  }
}
"@

# Nítido en pantallas con escala (125 %, 150 %...)
[void][CrpWin]::SetProcessDPIAware()
[Windows.Forms.Application]::EnableVisualStyles()

# Una sola copia a la vez: la que se abre ahora sustituye a la anterior (así se actualiza sola).
Get-CimInstance Win32_Process -Filter "Name='powershell.exe' AND CommandLine LIKE '%CastelldefelsRP-Boton%'" |
  Where-Object { $_.ProcessId -ne $PID } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }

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

# El navegador de siempre (el predeterminado), para usar la sesión que ya tienes iniciada.
function global:Find-Browser {
  $pf = $env:ProgramFiles; $pf86 = ${env:ProgramFiles(x86)}; $la = $env:LOCALAPPDATA
  $chrome = @("$pf\Google\Chrome\Application\chrome.exe", "$pf86\Google\Chrome\Application\chrome.exe", "$la\Google\Chrome\Application\chrome.exe")
  $edge = @("$pf86\Microsoft\Edge\Application\msedge.exe", "$pf\Microsoft\Edge\Application\msedge.exe")
  $brave = @("$pf\BraveSoftware\Brave-Browser\Application\brave.exe", "$la\BraveSoftware\Brave-Browser\Application\brave.exe")
  $prog = (Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\Shell\Associations\UrlAssociations\https\UserChoice').ProgId
  $order = if ($prog -like 'Chrome*') { $chrome + $edge + $brave } elseif ($prog -like 'Brave*') { $brave + $chrome + $edge } elseif ($prog -like 'MSEdge*') { $edge + $chrome + $brave } else { $chrome + $edge + $brave }
  foreach ($p in $order) { if ($p -and (Test-Path -LiteralPath $p)) { return $p } }
  return $null
}

$global:tabH = [IntPtr]::Zero
function global:Get-Tab {
  if ($global:tabH -ne [IntPtr]::Zero -and [CrpWin]::IsWindow($global:tabH) -and [CrpWin]::IsWindowVisible($global:tabH)) { return $global:tabH }
  $global:tabH = [CrpWin]::FindTab()
  return $global:tabH
}
function global:Open-Tab {
  $b = Find-Browser
  if (-not $b) { Start-Process $global:URL; return }
  Start-Process -FilePath $b -ArgumentList @("--app=$($global:URL)", '--start-maximized')
}
function global:Focus-Roblox {
  $r = Get-Process -Name $global:ROBLOX | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
  if ($r) { [void][CrpWin]::SetForegroundWindow($r.MainWindowHandle) }
}
function global:Toggle-Tab {
  $t = Get-Tab
  if ($t -ne [IntPtr]::Zero) {
    [void][CrpWin]::PostMessage($t, 0x10, [IntPtr]::Zero, [IntPtr]::Zero)   # WM_CLOSE
    $global:tabH = [IntPtr]::Zero
    Start-Sleep -Milliseconds 200
    Focus-Roblox
  } else { Open-Tab }
  Update-State
}

# ------------------------------------ El botón ------------------------------------
$gtmp = [Drawing.Graphics]::FromHwnd([IntPtr]::Zero)
$global:SCALE = [Math]::Max(1.0, $gtmp.DpiX / 96.0)
$gtmp.Dispose()
$global:PAD = [int][Math]::Round(7 * $global:SCALE)
$global:SIZE = [int][Math]::Round(60 * $global:SCALE) + 2 * $global:PAD
$form = New-Object CrpBubble
$form.Size = New-Object Drawing.Size($global:SIZE, $global:SIZE)
$global:FORM = $form
$global:hover = $false
$global:wasOpen = $false

function global:Paint-Bubble {
  $bmp = [CrpBubble]::Render($global:SIZE, $global:PAD, $global:wasOpen, $global:hover)
  $global:FORM.Apply($bmp)
  $bmp.Dispose()
}

$tip = New-Object Windows.Forms.ToolTip
$tip.ShowAlways = $true
$tip.SetToolTip($form, 'Castelldefels RP: abrir o cerrar la PDA / Tablet (clic derecho: opciones)')

function global:Save-Pos { Set-Content -Path $global:POSFILE -Value ("{0},{1}" -f $global:FORM.Left, $global:FORM.Top) }
function global:Default-Pos {
  $wa = [Windows.Forms.Screen]::PrimaryScreen.WorkingArea
  return New-Object Drawing.Point(($wa.Right - $global:SIZE - [int](18 * $global:SCALE)), ($wa.Top + [int](150 * $global:SCALE)))
}
$pt = Default-Pos
if (Test-Path $global:POSFILE) {
  $xy = (Get-Content $global:POSFILE -Raw).Trim().Split(',')
  if ($xy.Count -eq 2) {
    $cand = New-Object Drawing.Point([int]$xy[0], [int]$xy[1])
    $vs = [Windows.Forms.SystemInformation]::VirtualScreen
    if ($vs.Contains($cand) -and $vs.Contains((New-Object Drawing.Point(($cand.X + $global:SIZE - 1), ($cand.Y + $global:SIZE - 1))))) { $pt = $cand }
  }
}
$form.Location = $pt

# Arrastrar para mover; clic para abrir/cerrar.
$global:down = $null; $global:moved = $false
$form.Add_MouseEnter({ $global:hover = $true; Paint-Bubble })
$form.Add_MouseLeave({ $global:hover = $false; Paint-Bubble })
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

# Icono junto al reloj (dibujado a buen tamaño)
$tsz = [int][Math]::Round(32 * $global:SCALE)
$tbmp = [CrpBubble]::Render($tsz, 0, $false, $false)
$tray = New-Object Windows.Forms.NotifyIcon
$tray.Icon = [Drawing.Icon]::FromHandle($tbmp.GetHicon())
$tray.Text = 'Castelldefels RP - botón de la PDA / Tablet'
$tray.ContextMenuStrip = $menu
$tray.Add_MouseClick({ param($s, $e) if ($e.Button -eq [Windows.Forms.MouseButtons]::Left) { Toggle-Tab } })
$tray.Visible = $true
$global:TRAY = $tray

$form.Show()
Paint-Bubble
$global:HWND = $form.Handle
$global:shown = $true

function global:Update-State {
  $rob = @(Get-Process -Name $global:ROBLOX)
  $t = Get-Tab
  $open = $t -ne [IntPtr]::Zero
  $fg = [CrpWin]::GetForegroundWindow()
  $fpid = [uint32]0
  [void][CrpWin]::GetWindowThreadProcessId($fg, [ref]$fpid)
  $ids = @($rob | ForEach-Object { $_.Id }) + @($PID)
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
  if ($open -ne $global:wasOpen) { $global:wasOpen = $open; Paint-Bubble }
}

$timer = New-Object Windows.Forms.Timer
$timer.Interval = 600
$timer.Add_Tick({ Update-State })
$global:TIMER = $timer
$timer.Start()
Update-State

if ($first) {
  $tray.ShowBalloonTip(9000, 'Castelldefels RP', 'Listo. El botón saldrá encima de Roblox cuando juegues a ER:LC. Clic: abre la PDA / Tablet. Clic derecho: opciones.', 'Info')
}

[Windows.Forms.Application]::Run()
$tray.Visible = $false
