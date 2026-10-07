param(
  [Parameter(Mandatory=$true)][string]$FootageFolder,
  [string]$MeltPath,
  [string]$OutDir = 'C:\dev\tools\day1-out',
  [string]$FFmpeg = 'ffmpeg.exe',
  [string]$FFprobe = 'ffprobe.exe'
)
$ErrorActionPreference = 'Stop'
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null
$clips = Get-ChildItem -LiteralPath $FootageFolder -Filter 'DJI_*.MP4' -Recurse | Sort-Object FullName
if (!$clips) { throw "No DJI_*.MP4 clips in $FootageFolder" }
$summary = foreach ($clip in $clips) {
  $j = (& $FFprobe -v error -show_streams -show_format -of json $clip.FullName | ConvertFrom-Json)
  $v = $j.streams | Where-Object codec_type -eq video | Select-Object -First 1
  [pscustomobject]@{
    clip=$clip.Name; codec=$v.codec_name; profile=$v.profile; level=$v.level
    pix_fmt=$v.pix_fmt; width=$v.width; height=$v.height
    r_frame_rate=$v.r_frame_rate; avg_frame_rate=$v.avg_frame_rate
    time_base=$v.time_base; nb_frames=$v.nb_frames; duration=$v.duration
    audio=[bool]($j.streams | Where-Object codec_type -eq audio)
    other=(($j.streams | Where-Object codec_type -notin @('video','audio') | ForEach-Object { "$($_.codec_type):$($_.codec_name)" }) -join ',')
    color="$($v.color_range)/$($v.color_space)/$($v.color_transfer)/$($v.color_primaries)"
    rotation=(($v.side_data_list | Where-Object { $_.rotation -ne $null }).rotation -join ',')
  }
}
$summary | ConvertTo-Json -Depth 4 | Set-Content -Encoding utf8 (Join-Path $OutDir 'media-summary.json')
$summary | Format-Table -AutoSize
if ($MeltPath) { & $MeltPath -version }
$source = $clips[0].FullName
$runs = @(
  @{name='h264_nvenc'; encoder='h264_nvenc'; extra=@()},
  @{name='h264_mf'; encoder='h264_mf'; extra=@()},
  @{name='h264_mf-hw0'; encoder='h264_mf'; extra=@('-hw_encoding','0')},
  @{name='h264_qsv'; encoder='h264_qsv'; extra=@()},
  @{name='h264_amf'; encoder='h264_amf'; extra=@()},
  @{name='libopenh264'; encoder='libopenh264'; extra=@()},
  @{name='libx264'; encoder='libx264'; extra=@()}
)
foreach ($run in $runs) {
  $target = Join-Path $OutDir "encode-$($run.name).mp4"
  $args = @('-hide_banner','-y','-ss','10','-i',$source,'-t','10','-an','-c:v',$run.encoder) + $run.extra + @('-r','30000/1001',$target)
  & $FFmpeg @args 2>&1 | Set-Content -Encoding utf8 (Join-Path $OutDir "encode-$($run.name).log")
  $code = $LASTEXITCODE
  if ($code -eq 0) {
    $probe = & $FFprobe -v error -select_streams v:0 -show_entries stream=width,height,r_frame_rate,avg_frame_rate,nb_frames,duration -of compact $target
    "$($run.name): exit=0 bytes=$((Get-Item $target).Length) $probe"
  } else { "$($run.name): exit=$code (see log)" }
}
