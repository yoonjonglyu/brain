param(
  [string]$SourceJsonPath = "",
  [string]$AssetsDir = "e:\withc\Documents\coding\brain\assets\dolls\stickers",
  [string]$WebDir = "e:\withc\Documents\coding\brain\src\server\web\stickers",
  [int]$TargetSize = 512
)

$ErrorActionPreference = "Stop"
New-Item -ItemType Directory -Force -Path $AssetsDir, $WebDir | Out-Null

$cs = @"
using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public static class StickerCutout {
  public static void MakeTransparentPng(string srcPath, string dstPngPath, int targetSize) {
    using (var srcImg = new Bitmap(srcPath))
    using (var bmp = new Bitmap(srcImg.Width, srcImg.Height, PixelFormat.Format32bppArgb)) {
      using (var g = Graphics.FromImage(bmp)) {
        g.DrawImage(srcImg, 0, 0, srcImg.Width, srcImg.Height);
      }
      int w = bmp.Width;
      int h = bmp.Height;
      var rect = new Rectangle(0, 0, w, h);
      var data = bmp.LockBits(rect, ImageLockMode.ReadWrite, PixelFormat.Format32bppArgb);
      int bytes = Math.Abs(data.Stride) * h;
      byte[] buf = new byte[bytes];
      Marshal.Copy(data.Scan0, buf, 0, bytes);
      int stride = data.Stride;

      long sumR = 0, sumG = 0, sumB = 0, cnt = 0;
      int[][] corners = new int[][] {
        new int[]{0, 0}, new int[]{w - 6, 0}, new int[]{0, h - 6}, new int[]{w - 6, h - 6}
      };
      foreach (var c in corners) {
        for (int dy = 0; dy < 5; dy++) {
          for (int dx = 0; dx < 5; dx++) {
            int px = Math.Max(0, Math.Min(w - 1, c[0] + dx));
            int py = Math.Max(0, Math.Min(h - 1, c[1] + dy));
            int idx = py * stride + px * 4;
            sumB += buf[idx];
            sumG += buf[idx + 1];
            sumR += buf[idx + 2];
            cnt++;
          }
        }
      }
      double bgR = (double)sumR / cnt;
      double bgG = (double)sumG / cnt;
      double bgB = (double)sumB / cnt;

      bool[] isBg = new bool[w * h];
      var q = new Queue<int>();

      Func<int, double> distToBg = (int pIdx) => {
        int y = pIdx / w;
        int x = pIdx % w;
        int bi = y * stride + x * 4;
        double db = buf[bi] - bgB;
        double dg = buf[bi + 1] - bgG;
        double dr = buf[bi + 2] - bgR;
        return Math.Sqrt(dr * dr + dg * dg + db * db);
      };

      Func<int, double> luma = (int pIdx) => {
        int y = pIdx / w;
        int x = pIdx % w;
        int bi = y * stride + x * 4;
        return 0.299 * buf[bi + 2] + 0.587 * buf[bi + 1] + 0.114 * buf[bi];
      };

      double hardTol = 38.0;
      double softTol = 64.0;

      for (int x = 0; x < w; x++) {
        int top = x;
        int bot = (h - 1) * w + x;
        if (distToBg(top) <= hardTol) { isBg[top] = true; q.Enqueue(top); }
        if (!isBg[bot] && distToBg(bot) <= hardTol) { isBg[bot] = true; q.Enqueue(bot); }
      }
      for (int y = 0; y < h; y++) {
        int left = y * w;
        int right = y * w + (w - 1);
        if (!isBg[left] && distToBg(left) <= hardTol) { isBg[left] = true; q.Enqueue(left); }
        if (!isBg[right] && distToBg(right) <= hardTol) { isBg[right] = true; q.Enqueue(right); }
      }

      int[] dxs = new int[] { -1, 1, 0, 0 };
      int[] dys = new int[] { 0, 0, -1, 1 };
      while (q.Count > 0) {
        int cur = q.Dequeue();
        int cx = cur % w;
        int cy = cur / w;
        for (int k = 0; k < 4; k++) {
          int nx = cx + dxs[k];
          int ny = cy + dys[k];
          if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
          int ni = ny * w + nx;
          if (isBg[ni]) continue;
          if (distToBg(ni) <= hardTol && luma(ni) < 95.0) {
            isBg[ni] = true;
            q.Enqueue(ni);
          }
        }
      }

      for (int y = 0; y < h; y++) {
        for (int x = 0; x < w; x++) {
          int pi = y * w + x;
          int bi = y * stride + x * 4;
          if (isBg[pi]) {
            buf[bi + 3] = 0;
            continue;
          }
          bool touchesBg = false;
          for (int k = 0; k < 4; k++) {
            int nx = x + dxs[k];
            int ny = y + dys[k];
            if (nx >= 0 && nx < w && ny >= 0 && ny < h && isBg[ny * w + nx]) {
              touchesBg = true;
              break;
            }
          }
          if (touchesBg) {
            double d = distToBg(pi);
            if (d < softTol) {
              double alphaFactor = Math.Max(0.0, Math.Min(1.0, (d - hardTol * 0.65) / (softTol - hardTol * 0.65)));
              buf[bi + 3] = (byte)Math.Round(255.0 * alphaFactor);
            }
          }
        }
      }

      Marshal.Copy(buf, 0, data.Scan0, bytes);
      bmp.UnlockBits(data);

      using (var resized = new Bitmap(targetSize, targetSize, PixelFormat.Format32bppArgb)) {
        using (var g = Graphics.FromImage(resized)) {
          g.Clear(Color.Transparent);
          g.CompositingMode = CompositingMode.SourceCopy;
          g.InterpolationMode = InterpolationMode.HighQualityBicubic;
          g.SmoothingMode = SmoothingMode.AntiAlias;
          g.PixelOffsetMode = PixelOffsetMode.HighQuality;
          g.DrawImage(bmp, 0, 0, targetSize, targetSize);
        }
        resized.Save(dstPngPath, ImageFormat.Png);
      }
    }
  }
}
"@
Add-Type -TypeDefinition $cs -ReferencedAssemblies @("System.Drawing.dll")

$art = "C:\Users\withc\.gemini\antigravity\brain\8b5cf0d4-9530-49ef-9553-df0ad33caa08"
if ($SourceJsonPath -and (Test-Path $SourceJsonPath)) {
  $sourcesObj = Get-Content $SourceJsonPath -Raw | ConvertFrom-Json
  $sources = @{}
  foreach ($prop in $sourcesObj.PSObject.Properties) { $sources[$prop.Name] = $prop.Value }
} else {
  $sources = @{
    "idle"      = "e:\withc\Documents\coding\brain\assets\dolls\aria-sd.png"
    "working"   = "$art\aria_sd_working_v2_1797248319075.jpg"
    "observing" = "$art\aria_sd_observing_v2_1797248319781.jpg"
    "awaiting"  = "$art\aria_sd_awaiting_v2_1797248327240.jpg"
    "sweating"  = "$art\aria_sd_sweating_1797248298930.jpg"
    "success"   = "$art\aria_sd_success_sticker_1797248298865.jpg"
    "resting"   = "$art\aria_sd_resting_1797248297496.jpg"
  }
}

foreach ($st in $sources.Keys) {
  $src = $sources[$st]
  if (-not (Test-Path $src)) { throw "Missing source image for ${st}: $src" }
  $pngAsset = Join-Path $AssetsDir "$st.png"
  $webpAsset = Join-Path $AssetsDir "$st.webp"
  $pngWeb = Join-Path $WebDir "$st.png"
  $webpWeb = Join-Path $WebDir "$st.webp"

  [StickerCutout]::MakeTransparentPng($src, $pngAsset, $TargetSize)
  Copy-Item $pngAsset $pngWeb -Force

  & ffmpeg -y -loglevel error -i $pngAsset -c:v libwebp -pix_fmt yuva420p -lossless 0 -quality 92 -compression_level 6 $webpAsset
  if ($LASTEXITCODE -ne 0) { throw "ffmpeg failed for $st" }
  Copy-Item $webpAsset $webpWeb -Force
  Write-Host "OK: $st ($((Get-Item $pngAsset).Length)B png / $((Get-Item $webpAsset).Length)B webp)"
}
