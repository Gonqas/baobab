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

  return {
    duration: durationMatch ? (Number(durationMatch[1]) * 3600) + (Number(durationMatch[2]) * 60) + Number(durationMatch[3]) : null,
    bitrate: bitrateMatch ? Number(bitrateMatch[1]) : null,
    videoCodec: codecMatch ? codecMatch[1].toLowerCase() : null,
    width: sizeMatch ? Number(sizeMatch[1]) : null,
    height: sizeMatch ? Number(sizeMatch[2]) : null,
    fps: fpsMatch ? Number(fpsMatch[1]) : null
  };
}

function tvAnalysisResult(metadata, toolAvailable, forcedMessage) {
  const reasons = [];
  const codec = String(metadata.videoCodec || '').toLowerCase();

  if (!toolAvailable) reasons.push(forcedMessage || 'No se pudo analizar el video.');
  if (codec && !['h264', 'avc1'].some((allowed) => codec.includes(allowed))) reasons.push('Codec no ideal para Smart TV.');
  if (metadata.width && metadata.width > 1920) reasons.push('Resolucion superior a 1080p.');
  if (metadata.height && metadata.height > 1080) reasons.push('Resolucion superior a 1080p.');
  if (metadata.fps && metadata.fps > 30.5) reasons.push('FPS superior a 30.');
  if (metadata.bitrate && metadata.bitrate > 15000) reasons.push('Bitrate alto para red local/Smart TV.');

  const hasEnoughData = Boolean(metadata.videoCodec || metadata.width || metadata.height || metadata.fps || metadata.bitrate);
  const tvReady = toolAvailable && hasEnoughData && reasons.length === 0;

  return {
    ...metadata,
    tvReady,
    optimizationStatus: tvReady ? 'ready' : 'needs_optimization',
    optimizationMessage: tvReady ? 'Listo para Smart TV.' : (reasons.join(' ') || 'Conviene optimizar este video para Smart TV.')
  };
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
