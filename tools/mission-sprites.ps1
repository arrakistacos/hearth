# Mission Control sprite slicer (Windows PowerShell, no extra tools).
# Put the four generated sheets in assets/mission/raw as operators.jpg, props.jpg, tiles.jpg and icons.jpg
# (magenta background), run this, then run tools/stamp.py. It keys out the magenta, finds each sprite,
# shrinks it, packs assets/mission/<sheet>.png and writes js/mission-art.js with every sprite's rectangle.
param([string]$Raw = (Join-Path $PSScriptRoot '..\assets\mission\raw'), [string]$Out = (Join-Path $PSScriptRoot '..\assets\mission'), [string]$Js = (Join-Path $PSScriptRoot '..\js\mission-art.js'))
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System; using System.Drawing; using System.Drawing.Imaging; using System.Collections.Generic; using System.Runtime.InteropServices; using System.Text;
public class Slicer {
  public int W, H; public byte[] P; // BGRA
  public Slicer(string path) {
    using (var src = new Bitmap(path)) {
      W = src.Width; H = src.Height;
      using (var bmp = new Bitmap(W, H, PixelFormat.Format32bppArgb)) {
        using (var g = Graphics.FromImage(bmp)) g.DrawImage(src, 0, 0, W, H);
        var d = bmp.LockBits(new Rectangle(0, 0, W, H), ImageLockMode.ReadOnly, PixelFormat.Format32bppArgb);
        P = new byte[W * H * 4]; Marshal.Copy(d.Scan0, P, 0, P.Length); bmp.UnlockBits(d);
      }
    }
    // magenta key: strong red+blue over green, red close to blue
    for (int i = 0; i < W * H; i++) {
      int b = P[i * 4], g = P[i * 4 + 1], r = P[i * 4 + 2];
      int m = Math.Min(r, b) - g;
      P[i * 4 + 3] = (m > 105 && Math.Abs(r - b) < 110) ? (byte)0 : (byte)255;
    }
  }
  public bool On(int x, int y) { return P[(y * W + x) * 4 + 3] > 0; }
  // tight box of opaque pixels in a cell; a row or column counts only with >= 4 opaque pixels (ignores JPEG specks)
  public int[] Box(int x0, int y0, int x1, int y1) {
    int bx0 = int.MaxValue, by0 = int.MaxValue, bx1 = -1, by1 = -1;
    for (int y = y0; y < y1; y++) { int n = 0; for (int x = x0; x < x1; x++) if (On(x, y)) n++; if (n >= 4) { if (y < by0) by0 = y; by1 = y; } }
    for (int x = x0; x < x1; x++) { int n = 0; for (int y = y0; y < y1; y++) if (On(x, y)) n++; if (n >= 4) { if (x < bx0) bx0 = x; bx1 = x; } }
    if (bx1 < 0) return null; return new int[] { bx0, by0, bx1 - bx0 + 1, by1 - by0 + 1 };
  }
  // runs of rows (axis 0) or columns (axis 1) inside a box that hold >= min opaque pixels
  public List<int[]> Runs(int axis, int x0, int y0, int x1, int y1, int min) {
    var o = new List<int[]>(); int start = -1;
    int a0 = axis == 0 ? y0 : x0, a1 = axis == 0 ? y1 : x1;
    for (int a = a0; a <= a1; a++) {
      int n = 0;
      if (a < a1) { if (axis == 0) { for (int x = x0; x < x1; x++) if (On(x, a)) n++; } else { for (int y = y0; y < y1; y++) if (On(a, y)) n++; } }
      if (n >= min && start < 0) start = a;
      if (n < min && start >= 0) { if (a - start > 20) o.Add(new int[] { start, a }); start = -1; }
    }
    return o;
  }
  // area-average shrink by 1/s with premultiplied alpha, then hard alpha edges
  public byte[] Shrink(int[] r, double s, out int ow, out int oh) {
    ow = Math.Max(1, (int)Math.Round(r[2] / s)); oh = Math.Max(1, (int)Math.Round(r[3] / s));
    var o = new byte[ow * oh * 4];
    for (int y = 0; y < oh; y++) for (int x = 0; x < ow; x++) {
      int sx0 = r[0] + (int)(x * r[2] / (double)ow), sx1 = r[0] + (int)((x + 1) * r[2] / (double)ow);
      int sy0 = r[1] + (int)(y * r[3] / (double)oh), sy1 = r[1] + (int)((y + 1) * r[3] / (double)oh);
      if (sx1 <= sx0) sx1 = sx0 + 1; if (sy1 <= sy0) sy1 = sy0 + 1;
      double R = 0, G = 0, B = 0, A = 0; int n = 0;
      for (int yy = sy0; yy < sy1 && yy < H; yy++) for (int xx = sx0; xx < sx1 && xx < W; xx++) {
        int i = (yy * W + xx) * 4; double a = P[i + 3] / 255.0; B += P[i] * a; G += P[i + 1] * a; R += P[i + 2] * a; A += a; n++;
      }
      int k = (y * ow + x) * 4;
      if (n == 0 || A / n < 0.5) { o[k + 3] = 0; continue; }
      o[k] = (byte)Math.Min(255, B / A); o[k + 1] = (byte)Math.Min(255, G / A); o[k + 2] = (byte)Math.Min(255, R / A); o[k + 3] = 255;
    }
    // despill: edge pixels still tinted magenta by the JPEG become the dark outline color
    var fix = new List<int>();
    for (int y = 0; y < oh; y++) for (int x = 0; x < ow; x++) {
      int k = (y * ow + x) * 4; if (o[k + 3] == 0) continue;
      bool edge = x == 0 || y == 0 || x == ow - 1 || y == oh - 1 || o[k - 4 + 3] == 0 || o[k + 4 + 3] == 0 || o[k - ow * 4 + 3] == 0 || o[k + ow * 4 + 3] == 0;
      int cb = o[k], cg = o[k + 1], cr = o[k + 2];
      if (edge && Math.Min(cr, cb) - cg > 28 && Math.Abs(cr - cb) < 120) fix.Add(k);
    }
    foreach (int k in fix) { o[k] = 38; o[k + 1] = 22; o[k + 2] = 26; }
    return o;
  }
}
public class Atlas {
  List<object[]> items = new List<object[]>(); int cx = 2, cy = 2, rowH = 0, maxW = 0; const int MaxRow = 1400;
  public StringBuilder Json = new StringBuilder();
  public void NewRow() { if (cx > 2) { cy += rowH + 2; cx = 2; rowH = 0; } }
  public void Add(string name, byte[] px, int w, int h) {
    if (cx + w + 2 > MaxRow) NewRow();
    items.Add(new object[] { px, w, h, cx, cy });
    if (Json.Length > 0) Json.Append(",");
    // anchor: the middle of the opaque pixels in the bottom eighth (a chair base, a pot, a desk foot), so a pose can be placed by where it stands
    double sx = 0; int sn = 0; for (int y = h - Math.Max(2, h / 8); y < h; y++) for (int x = 0; x < w; x++) if (px[(y * w + x) * 4 + 3] > 0) { sx += x; sn++; }
    Json.AppendFormat("\"{0}\":[{1},{2},{3},{4},{5}]", name, cx, cy, w, h, sn > 0 ? (int)Math.Round(sx / sn) : w / 2);
    cx += w + 2; if (h > rowH) rowH = h; if (cx > maxW) maxW = cx;
  }
  public void Save(string path) {
    int W = maxW, H = cy + rowH + 2;
    using (var bmp = new Bitmap(W, H, PixelFormat.Format32bppArgb)) {
      var d = bmp.LockBits(new Rectangle(0, 0, W, H), ImageLockMode.WriteOnly, PixelFormat.Format32bppArgb);
      var all = new byte[W * H * 4];
      foreach (var it in items) { var px = (byte[])it[0]; int w = (int)it[1], h = (int)it[2], x0 = (int)it[3], y0 = (int)it[4];
        for (int y = 0; y < h; y++) Buffer.BlockCopy(px, y * w * 4, all, ((y0 + y) * W + x0) * 4, w * 4); }
      Marshal.Copy(all, 0, d.Scan0, all.Length); bmp.UnlockBits(d); bmp.Save(path, ImageFormat.Png);
    }
  }
}
'@

function Slice($file, $cols, $rows, $scale, $names, $union) {
  $s = [Slicer]::new((Join-Path $Raw $file))
  $cw = $s.W / $cols; $ch = $s.H / $rows
  $boxes = @{}
  if ($union -is [string] -and $union -eq 'runs') { # solid tiles separated by magenta gaps: find them by the gaps, then trim 3 px of JPEG edge
    $rr = $s.Runs(0, 0, 0, $s.W, $s.H, [int]($s.W * 0.3))
    for ($r = 0; $r -lt $rr.Count; $r++) { $band = $rr[$r]; $cc = $s.Runs(1, 0, $band[0], $s.W, $band[1], [int](($band[1] - $band[0]) * 0.5))
      for ($c = 0; $c -lt $cc.Count; $c++) { $boxes["$r,$c"] = [int[]]@(($cc[$c][0] + 3), ($band[0] + 3), ($cc[$c][1] - $cc[$c][0] - 6), ($band[1] - $band[0] - 6)) } }
    Write-Host "$file runs: $($rr.Count) rows, $($boxes.Count) tiles"
    $union = $false
  } else {
  for ($r = 0; $r -lt $rows; $r++) { for ($c = 0; $c -lt $cols; $c++) {
    $b = $s.Box([int]($c * $cw) + 2, [int]($r * $ch) + 2, [int](($c + 1) * $cw) - 2, [int](($r + 1) * $ch) - 2)
    if ($b) { $boxes["$r,$c"] = $b }
  } } }
  if ($union) { # one frame size for the whole sheet, relative to each cell, so animation frames line up
    $x0 = 9999; $y0 = 9999; $x1 = 0; $y1 = 0
    foreach ($k in $boxes.Keys) { $r, $c = $k.Split(',') | ForEach-Object { [int]$_ }; $b = $boxes[$k]
      $x0 = [Math]::Min($x0, $b[0] - [int]($c * $cw)); $y0 = [Math]::Min($y0, $b[1] - [int]($r * $ch))
      $x1 = [Math]::Max($x1, $b[0] + $b[2] - [int]($c * $cw)); $y1 = [Math]::Max($y1, $b[1] + $b[3] - [int]($r * $ch)) }
    foreach ($k in @($boxes.Keys)) { $r, $c = $k.Split(',') | ForEach-Object { [int]$_ }
      $bx = [int]($c * $cw) + $x0; $by = [int]($r * $ch) + $y0
      $boxes[$k] = [int[]]@($bx, $by, [Math]::Min($x1 - $x0, $s.W - $bx), [Math]::Min($y1 - $y0, $s.H - $by)) }
  }
  $a = [Atlas]::new()
  for ($r = 0; $r -lt $rows; $r++) { $a.NewRow(); for ($c = 0; $c -lt $cols; $c++) {
    $b = $boxes["$r,$c"]; if (-not $b) { Write-Warning "$file empty cell $r,$c"; continue }
    $ow = 0; $oh = 0; $px = $s.Shrink([int[]]$b, $scale, [ref]$ow, [ref]$oh)
    $a.Add((& $names $r $c), $px, $ow, $oh)
  } }
  $png = Join-Path $Out ($file -replace '\.jpg$', '.png'); $a.Save($png)
  "{0}: {1} KB" -f $png, [int]((Get-Item $png).Length / 1KB) | Write-Host
  return '{' + $a.Json.ToString() + '}'
}

$props = 'desk_on','desk_off','fd_desk','board','core','core_hot','chair','dish','globe','fern','door','door_open','pipe','pipe_corner','crate','table'
$icons = 'led_green','led_yellow','led_red','led_gray','lock','shield','warn','bolt','gear','term','brush','clap','mic','bubble','rocket','hourglass','calendar','crown','key','cloud','chain','check','cross','dish'
$themes = 'c','s','b'; $tcols = 'floor','worn','wall','corner','side','hazard'
# facilities sheet (2026-12-09, compact one-room layout): 4x4 grid, sprites in rows 0-1
$fac = 'door_open','door_closed','airlock','charge_pad','coffee','decal_mcc','decal_spacex','decal_blueorigin'

$j = @{}
$j.ops = Slice 'operators.jpg' 4 8 4 { param($r, $c) "op$r`_$c" } $true
$j.props = Slice 'props.jpg' 4 4 4 { param($r, $c) $props[$r * 4 + $c] } $false
$j.tiles = Slice 'tiles.jpg' 6 3 4 { param($r, $c) "$($themes[$r])_$($tcols[$c])" } 'runs'
$j.icons = Slice 'icons.jpg' 6 4 6 { param($r, $c) $icons[$r * 6 + $c] } $false
$j.facilities = Slice 'facilities.jpg' 4 4 4 { param($r, $c) $fac[$r * 4 + $c] } $false

$v = -join ((Get-ChildItem $Out -Filter *.png | Sort-Object Name | ForEach-Object { (Get-FileHash $_.FullName -Algorithm SHA1).Hash.Substring(0, 4) }))
$body = "// Generated by the sprite slicer from the Mission Control sheets. Rects are [x, y, w, h] in each atlas.`r`n" +
  "export const ART_VERSION = '$($v.ToLower())';`r`n" +
  "export const ATLAS = {`r`n  ops: $($j.ops),`r`n  props: $($j.props),`r`n  tiles: $($j.tiles),`r`n  icons: $($j.icons),`r`n  facilities: $($j.facilities),`r`n};`r`n"
[IO.File]::WriteAllText($Js, $body, [Text.UTF8Encoding]::new($false))
Write-Host "wrote $Js"
