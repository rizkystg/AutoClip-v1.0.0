import fs from 'fs';
import path from 'path';
import { spawnSync } from 'child_process';

function hasBinary(cmd, args = ['-version']) {
  try {
    const res = spawnSync(cmd, args, { stdio: 'ignore', timeout: 6000 });
    return res.status === 0;
  } catch {
    return false;
  }
}

function getCompiledEncoders() {
  try {
    const res = spawnSync('ffmpeg', ['-hide_banner', '-encoders'], {
      encoding: 'utf8',
      timeout: 8000,
    });
    const set = new Set();
    if (res.status !== 0 || !res.stdout) return set;
    for (const line of res.stdout.split('\n')) {
      const m = line.match(/^\s*V[A-Z.]{5}\s+([a-zA-Z0-9_]+)/);
      if (m?.[1]) set.add(m[1]);
    }
    return set;
  } catch {
    return new Set();
  }
}

function getVaapiDevice() {
  try {
    if (fs.existsSync('/dev/dri/renderD128')) return '/dev/dri/renderD128';
    if (fs.existsSync('/dev/dri')) {
      const node = fs.readdirSync('/dev/dri').find((e) => e.startsWith('renderD'));
      if (node) return `/dev/dri/${node}`;
    }
  } catch {
    // ignore
  }
  return null;
}

function probeEncoder(codecName, useVaapi = false) {
  const vaapiDev = useVaapi ? getVaapiDevice() : null;
  if (useVaapi && !vaapiDev) return false;
  const args = ['-y', '-hide_banner', '-loglevel', 'error'];
  if (useVaapi && vaapiDev) args.push('-vaapi_device', vaapiDev);
  args.push('-f', 'lavfi', '-i', 'color=c=black:s=256x256:d=0.1');
  if (useVaapi) {
    args.push('-vf', 'format=nv12,hwupload');
  } else {
    args.push('-pix_fmt', codecName.includes('qsv') ? 'nv12' : 'yuv420p');
  }
  args.push('-frames:v', '1', '-c:v', codecName, '-f', 'null', '-');
  try {
    const res = spawnSync('ffmpeg', args, { stdio: 'ignore', timeout: 6000 });
    return res.status === 0;
  } catch {
    return false;
  }
}

function hasAssFilter() {
  try {
    const res = spawnSync('ffmpeg', ['-hide_banner', '-filters'], {
      encoding: 'utf8',
      timeout: 6000,
    });
    return res.status === 0 && /\bass\b/.test(res.stdout || '');
  } catch {
    return false;
  }
}

function checkEnvKey() {
  const envPath = path.resolve(process.cwd(), '.env');
  if (!fs.existsSync(envPath)) {
    return { exists: false, configured: false };
  }
  const content = fs.readFileSync(envPath, 'utf8');
  const match = content.match(/^\s*GEMINI_API_KEY\s*=\s*(.+)\s*$/m);
  if (!match) return { exists: true, configured: false };
  const val = match[1].trim().replace(/^["']|["']$/g, '');
  const configured = Boolean(val && val !== 'MY_GEMINI_API_KEY');
  return { exists: true, configured };
}

console.log('=== Cek Lingkungan Lokal AutoClip v1.0.0 ===');
console.log(`Node.js     : ${process.version}`);

const envStatus = checkEnvKey();
if (!envStatus.exists) {
  console.log('.env        : BELUM ADA (salin dari .env.example lalu isi GEMINI_API_KEY)');
} else if (!envStatus.configured) {
  console.log('.env        : Ada, tetapi GEMINI_API_KEY belum diisi (masih placeholder)');
} else {
  console.log('.env        : OK (GEMINI_API_KEY terdeteksi)');
}

const ffmpegOk = hasBinary('ffmpeg');
const ffprobeOk = hasBinary('ffprobe');
const ytdlpOk = hasBinary('yt-dlp', ['--version']);
console.log(`FFmpeg      : ${ffmpegOk ? 'OK' : 'BELUM TERPASANG (wajib untuk render lokal)'}`);
console.log(`FFprobe     : ${ffprobeOk ? 'OK' : 'BELUM TERPASANG'}`);
console.log(`yt-dlp      : ${ytdlpOk ? 'OK (siap impor live YouTube/Twitch/TikTok/Kick)' : 'Opsional (pasang: winget install yt-dlp.yt-dlp)'}`);

if (ffmpegOk) {
  const compiled = getCompiledEncoders();
  const assOk = hasAssFilter();
  console.log(`Subtitle ASS: ${assOk ? 'OK (libass aktif)' : 'Tidak tersedia (gunakan build ffmpeg-full)'}`);

  const nvencOk = compiled.has('h264_nvenc') && probeEncoder('h264_nvenc', false);
  const amfNativeOk = compiled.has('h264_amf') && probeEncoder('h264_amf', false);
  const vaapiOk = compiled.has('h264_vaapi') && Boolean(getVaapiDevice()) && probeEncoder('h264_vaapi', true);
  const qsvNativeOk = compiled.has('h264_qsv') && probeEncoder('h264_qsv', false);

  console.log('\nStatus Encoder GPU:');
  console.log(`- NVIDIA NVENC      : ${nvencOk ? 'AKTIF' : 'Tidak terdeteksi'}`);
  console.log(`- AMD AMF / VAAPI   : ${amfNativeOk ? 'AKTIF (AMF)' : vaapiOk ? 'AKTIF (VAAPI)' : 'Tidak terdeteksi'}`);
  console.log(`- Intel QSV / VAAPI : ${qsvNativeOk ? 'AKTIF (Quick Sync)' : vaapiOk ? 'AKTIF (VAAPI)' : 'Tidak terdeteksi'}`);
  console.log(`- CPU (libx264/VP9) : ${compiled.has('libx264') ? 'AKTIF (cadangan)' : 'Tidak tersedia'}`);
}
console.log('========================================\n');
