import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { config } from './config.js';

export function findFfmpeg() {
  const candidates = [
    process.env.FFMPEG_PATH,
    path.join(config.projectRoot, 'tools', 'ffmpeg', 'ffmpeg.exe'),
    path.join(config.projectRoot, 'node_modules', 'ffmpeg-static', 'ffmpeg.exe'),
    path.join(config.projectRoot, 'desktop', 'node_modules', 'ffmpeg-static', 'ffmpeg.exe'),
    path.join(config.backendRoot, 'node_modules', 'ffmpeg-static', 'ffmpeg.exe'),
    'ffmpeg'
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (candidate === 'ffmpeg') return candidate;
    if (fs.existsSync(candidate)) return candidate;
  }

  return null;
}

export async function analyzeVideo(filePath) {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) {
    return tvAnalysisResult({}, false, 'No se encontro ffmpeg para analizar el video.');
  }

  try {
    const result = await runProcess(ffmpeg, ['-hide_banner', '-i', filePath], { allowFailure: true });
    const text = `${result.stderr}\n${result.stdout}`;
    const metadata = parseFfmpegInfo(text);
    metadata.fastStart = detectFastStart(filePath);
    return tvAnalysisResult(metadata, true);
  } catch (error) {
    return tvAnalysisResult({}, false, `No se pudo analizar el video: ${error.message}`);
  }
}

export async function optimizeVideoForTv(inputPath, outputPath) {
  const ffmpeg = findFfmpeg();
  if (!ffmpeg) throw new Error('No se encontro ffmpeg incluido con Baobab.');

  await runProcess(ffmpeg, [
    '-hide_banner',
    '-y',
    '-i', inputPath,
    '-f', 'lavfi',
    '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000',
    '-map', '0:v:0',
    '-map', '1:a:0',
    '-shortest',
    '-sn',
    '-dn',
    '-vf', 'scale=1920:1080:force_original_aspect_ratio=decrease:force_divisible_by=2,fps=30,format=yuv420p',
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-crf', '22',
    '-maxrate', '8M',
    '-bufsize', '16M',
    '-profile:v', 'main',
    '-level', '4.0',
    '-g', '60',
    '-keyint_min', '60',
    '-sc_threshold', '0',
    '-c:a', 'aac',
    '-b:a', '96k',
    '-ac', '2',
    '-ar', '48000',
    '-movflags', '+faststart',
    outputPath
  ]);
}

function parseFfmpegInfo(text) {
  const videoLine = String(text || '').split(/\r?\n/).find((line) => /Video:/i.test(line)) || '';
  const durationMatch = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/i.exec(text);
  const bitrateMatch = /bitrate:\s*(\d+)\s*kb\/s/i.exec(text);
  const codecMatch = /Video:\s*([^,\s]+)/i.exec(videoLine);
  const sizeMatch = /,\s*(\d{2,5})x(\d{2,5})(?:\s|,|\[)/i.exec(videoLine);
  const fpsMatch = /,\s*([0-9.]+)\s*fps/i.exec(videoLine);
  const tbrMatch = /,\s*([0-9.]+)\s*tbr/i.exec(videoLine);
  const pixelFormatMatch = /,\s*(yuv[0-9a-z]+)/i.exec(videoLine);
  const audioLine = String(text || '').split(/\r?\n/).find((line) => /Audio:/i.test(line)) || '';
  const audioCodecMatch = /Audio:\s*([^,\s]+)/i.exec(audioLine);

  return {
    duration: durationMatch ? (Number(durationMatch[1]) * 3600) + (Number(durationMatch[2]) * 60) + Number(durationMatch[3]) : null,
    bitrate: bitrateMatch ? Number(bitrateMatch[1]) : null,
    videoCodec: codecMatch ? codecMatch[1].toLowerCase() : null,
    width: sizeMatch ? Number(sizeMatch[1]) : null,
    height: sizeMatch ? Number(sizeMatch[2]) : null,
    fps: fpsMatch ? Number(fpsMatch[1]) : null,
    tbr: tbrMatch ? Number(tbrMatch[1]) : null,
    pixelFormat: pixelFormatMatch ? pixelFormatMatch[1].toLowerCase() : null,
    audioCodec: audioCodecMatch ? audioCodecMatch[1].toLowerCase() : null
  };
}

function tvAnalysisResult(metadata, toolAvailable, forcedMessage) {
  const issues = [];
  const codec = String(metadata.videoCodec || '').toLowerCase();
  const audioCodec = String(metadata.audioCodec || '').toLowerCase();

  if (!toolAvailable) {
    issues.push({ code: 'analysis_unavailable', severity: 'unknown', message: forcedMessage || 'No se pudo analizar el video.' });
  }
  if (codec && (codec.includes('hevc') || codec.includes('h265') || codec.includes('h.265'))) {
    issues.push({ code: 'hevc_h265', severity: 'unsupported', message: 'HEVC/H.265 puede fallar en muchas TVs y navegadores.' });
  } else if (codec && !['h264', 'avc1'].some((allowed) => codec.includes(allowed))) {
    issues.push({ code: 'unsupported_codec', severity: 'unsupported', message: 'Codec no soportado de forma fiable. Usa H.264.' });
  }
  if (metadata.width && metadata.width >= 3840) issues.push({ code: '4k', severity: 'warning', message: 'Video 4K: puede provocar tirones o pantalla negra en TVs antiguas.' });
  if (metadata.width && metadata.width > 1920) issues.push({ code: 'width_over_1080p', severity: 'warning', message: 'Anchura superior a 1080p.' });
  if (metadata.height && metadata.height > 1080) issues.push({ code: 'height_over_1080p', severity: 'warning', message: 'Altura superior a 1080p.' });
  if (metadata.fps && metadata.fps > 30.5) issues.push({ code: 'high_fps', severity: 'warning', message: 'FPS superior a 30.' });
  if (metadata.fps && metadata.tbr && Math.abs(metadata.fps - metadata.tbr) > 1) {
    issues.push({ code: 'possible_variable_fps', severity: 'warning', message: 'FPS posiblemente variable o irregular.' });
  }
  if (metadata.bitrate && metadata.bitrate > 12000) issues.push({ code: 'high_bitrate', severity: 'warning', message: 'Bitrate alto para red local o Smart TV.' });
  if (metadata.fastStart === false) issues.push({ code: 'missing_faststart', severity: 'warning', message: 'El MP4 no parece tener faststart; puede tardar o fallar al arrancar.' });
  if (metadata.pixelFormat && metadata.pixelFormat !== 'yuv420p') {
    issues.push({ code: 'pixel_format', severity: 'warning', message: 'Formato de pixel menos compatible que yuv420p.' });
  }
  if (audioCodec && !['aac', 'mp3'].some((allowed) => audioCodec.includes(allowed))) {
    issues.push({ code: 'audio_codec', severity: 'warning', message: 'Audio no ideal. AAC es lo mas compatible.' });
  }

  const hasEnoughData = Boolean(metadata.videoCodec || metadata.width || metadata.height || metadata.fps || metadata.bitrate);
  const blockingIssues = issues.filter((issue) => issue.severity === 'unsupported' || issue.severity === 'warning');
  const tvReady = toolAvailable && hasEnoughData && blockingIssues.length === 0;
  const compatibilityStatus = !toolAvailable || !hasEnoughData
    ? 'unknown'
    : issues.some((issue) => issue.severity === 'unsupported')
      ? 'unsupported'
      : issues.length
        ? 'needs_optimization'
        : 'compatible';

  return {
    ...metadata,
    tvReady,
    optimizationStatus: tvReady ? 'ready' : 'needs_optimization',
    compatibilityStatus,
    compatibilityIssues: issues,
    optimizationMessage: tvReady
      ? 'Listo para Smart TV.'
      : (issues.map((issue) => issue.message).join(' ') || 'Conviene optimizar este video para Smart TV.')
  };
}

function detectFastStart(filePath) {
  try {
    const fd = fs.openSync(filePath, 'r');
    const bufferSize = Math.min(fs.statSync(filePath).size, 1024 * 1024 * 2);
    const buffer = Buffer.alloc(bufferSize);
    fs.readSync(fd, buffer, 0, bufferSize, 0);
    fs.closeSync(fd);
    const header = buffer.toString('latin1');
    const moovIndex = header.indexOf('moov');
    const mdatIndex = header.indexOf('mdat');
    if (moovIndex === -1 || mdatIndex === -1) return null;
    return moovIndex < mdatIndex;
  } catch (_error) {
    return null;
  }
}

function runProcess(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';

    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString();
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    child.on('error', reject);
    child.on('exit', (code) => {
      if (code === 0 || options.allowFailure) {
        resolve({ code, stdout, stderr });
        return;
      }
      reject(new Error(stderr || stdout || `ffmpeg termino con codigo ${code}`));
    });
  });
}
