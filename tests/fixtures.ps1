$ErrorActionPreference = 'Stop'
$dir = Join-Path $PSScriptRoot 'fixtures'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
Push-Location $dir
try {
  ffmpeg -v error -y -f lavfi -i 'testsrc2=size=640x360:rate=25' -f lavfi -i 'sine=frequency=440:sample_rate=48000' -t 6 -c:v libx264 -preset ultrafast -g 50 -c:a aac -b:a 128k sample.mp4
  ffmpeg -v error -y -i sample.mp4 -vn -c:a libmp3lame song.mp3
  ffmpeg -v error -y -i sample.mp4 -c copy -an -f mp4 video-only.m4s
  ffmpeg -v error -y -i sample.mp4 -c copy -vn -f mp4 audio-only.m4s
  ffmpeg -v error -y -i sample.mp4 -c copy -an -movflags +dash+global_sidx -f mp4 frag-video-only.m4s
  ffmpeg -v error -y -i sample.mp4 -c copy -vn -movflags +dash+global_sidx -frag_duration 2000000 -f mp4 frag-audio-only.m4s
  ffmpeg -v error -y -i sample.mp4 -an -vf scale=320:180 -c:v libx264 -preset ultrafast -movflags +dash+global_sidx -f mp4 low-video-only.m4s
  ffmpeg -v error -y -i sample.mp4 -c copy -f hls -hls_time 2 -hls_playlist_type vod video.m3u8
  ffmpeg -v error -y -i sample.mp4 -c copy -f hls -hls_time 2 -hls_playlist_type vod -hls_enc 1 secure.m3u8
  ffmpeg -v error -y -i sample.mp4 -c copy -f hls -hls_segment_type fmp4 -hls_time 2 -hls_playlist_type vod fragmented.m3u8
  ffmpeg -v error -y -i sample.mp4 -vn -c copy -f hls -hls_time 2 -hls_playlist_type vod music.m3u8
  Set-Content -Path master.m3u8 -Value @(
    '#EXTM3U',
    '#EXT-X-STREAM-INF:BANDWIDTH=1200000,RESOLUTION=640x360,CODECS="avc1.42c01e,mp4a.40.2"',
    'video.m3u8',
    '#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=640x360',
    'fragmented.m3u8'
  ) -Encoding ascii
} finally { Pop-Location }
