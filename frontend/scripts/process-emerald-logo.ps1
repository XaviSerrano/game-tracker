Add-Type -AssemblyName System.Drawing

$sourcePath = Resolve-Path 'frontend/public/logo/png/new_logo_emerald.png'
$source = [System.Drawing.Bitmap]::FromFile($sourcePath)
$width = $source.Width
$height = $source.Height
$matte = [System.Drawing.Color]::FromArgb(7, 8, 11)
$transparent = New-Object System.Drawing.Bitmap($width, $height, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)

for ($y = 0; $y -lt $height; $y++) {
  for ($x = 0; $x -lt $width; $x++) {
    $pixel = $source.GetPixel($x, $y)
    $distance = [Math]::Max([Math]::Abs($pixel.R - $matte.R), [Math]::Max([Math]::Abs($pixel.G - $matte.G), [Math]::Abs($pixel.B - $matte.B)))
    $alpha = [Math]::Min(255, [Math]::Max(0, [int](($distance - 8) * 6)))
    if ($alpha -eq 0) {
      $transparent.SetPixel($x, $y, [System.Drawing.Color]::FromArgb(0, 0, 0, 0))
      continue
    }

    $fraction = $alpha / 255.0
    $red = [Math]::Min(255, [Math]::Max(0, [int](($pixel.R - $matte.R * (1 - $fraction)) / $fraction)))
    $green = [Math]::Min(255, [Math]::Max(0, [int](($pixel.G - $matte.G * (1 - $fraction)) / $fraction)))
    $blue = [Math]::Min(255, [Math]::Max(0, [int](($pixel.B - $matte.B * (1 - $fraction)) / $fraction)))
    $transparent.SetPixel($x, $y, [System.Drawing.Color]::FromArgb($alpha, $red, $green, $blue))
  }
}
$source.Dispose()

$left = $width; $top = $height; $right = 0; $bottom = 0
for ($y = 0; $y -lt $height; $y++) {
  for ($x = 0; $x -lt $width; $x++) {
    if ($transparent.GetPixel($x, $y).A -gt 8) {
      if ($x -lt $left) { $left = $x }; if ($x -gt $right) { $right = $x }
      if ($y -lt $top) { $top = $y }; if ($y -gt $bottom) { $bottom = $y }
    }
  }
}

$padding = [int](([Math]::Max($right - $left + 1, $bottom - $top + 1)) * 0.06)
$cropX = [Math]::Max(0, $left - $padding); $cropY = [Math]::Max(0, $top - $padding)
$cropWidth = [Math]::Min($width - $cropX, $right - $left + 1 + 2 * $padding)
$cropHeight = [Math]::Min($height - $cropY, $bottom - $top + 1 + 2 * $padding)
$cropRect = New-Object System.Drawing.Rectangle($cropX, $cropY, $cropWidth, $cropHeight)
$cropped = $transparent.Clone($cropRect, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
$transparent.Dispose()

$outputDirectory = 'frontend/public/logo/emerald'
New-Item -ItemType Directory -Force $outputDirectory | Out-Null
foreach ($size in @(1024, 512, 256, 128)) {
  $output = New-Object System.Drawing.Bitmap($size, $size, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $graphics = [System.Drawing.Graphics]::FromImage($output)
  $graphics.Clear([System.Drawing.Color]::Transparent)
  $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $graphics.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::HighQuality
  $graphics.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $scale = [Math]::Min(($size - 2) / $cropWidth, ($size - 2) / $cropHeight)
  $drawWidth = [int]($cropWidth * $scale); $drawHeight = [int]($cropHeight * $scale)
  $drawX = [int](($size - $drawWidth) / 2); $drawY = [int](($size - $drawHeight) / 2)
  $graphics.DrawImage($cropped, $drawX, $drawY, $drawWidth, $drawHeight)
  $graphics.Dispose()
  $output.Save((Join-Path $outputDirectory "new_logo_emerald-$size.png"), [System.Drawing.Imaging.ImageFormat]::Png)
  $output.Dispose()
}
$cropped.Dispose()
Write-Output 'Generated transparent cropped variants at 1024, 512, 256, and 128 pixels.'
