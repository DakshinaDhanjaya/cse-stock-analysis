import fs from 'fs';
import path from 'path';

const CSE_CDN_BASE = 'https://cdn.cse.lk';
const DEFAULT_PDF_DIR = path.join(process.cwd(), 'data', 'pdfs');

let lastDownloadAt = 0;

export function getPdfCachePath(reportPath: string, cacheDir = DEFAULT_PDF_DIR): string {
  const cleaned = reportPath.replace(/^\/+/, '').replace(/[^a-zA-Z0-9._/-]/g, '_');
  const flatName = cleaned.replace(/\//g, '__');
  return path.join(cacheDir, flatName);
}

export function isValidPdfBuffer(buf: Buffer): boolean {
  if (!buf || buf.length < 100) return false;
  return buf.subarray(0, 5).toString('ascii') === '%PDF-';
}

export async function downloadPdfCached(
  reportPath: string,
  options: { cacheDir?: string; minDelayMs?: number } = {}
): Promise<{ filePath: string; buffer: Buffer; cached: boolean }> {
  const cacheDir = options.cacheDir || DEFAULT_PDF_DIR;
  const minDelayMs = options.minDelayMs ?? 800;
  fs.mkdirSync(cacheDir, { recursive: true });

  const localPath = getPdfCachePath(reportPath, cacheDir);
  if (fs.existsSync(localPath)) {
    const existing = fs.readFileSync(localPath);
    if (isValidPdfBuffer(existing)) {
      return { filePath: localPath, buffer: existing, cached: true };
    }
    fs.unlinkSync(localPath);
  }

  const normalizedRel = reportPath.replace(/^\/+/, '');
  const url = `${CSE_CDN_BASE}/${normalizedRel}`;

  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      const now = Date.now();
      const elapsed = now - lastDownloadAt;
      if (elapsed < minDelayMs) {
        await new Promise((resolve) => setTimeout(resolve, minDelayMs - elapsed));
      }
      lastDownloadAt = Date.now();

      const res = await fetch(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'application/pdf,*/*',
          Referer: 'https://www.cse.lk/',
        },
      });

      if (res.status === 429 || res.status >= 500) {
        throw Object.assign(new Error(`CDN HTTP ${res.status}`), { status: res.status });
      }
      if (!res.ok) {
        throw Object.assign(new Error(`CDN HTTP ${res.status} for ${normalizedRel}`), {
          status: res.status,
          nonRetryable: true,
        });
      }

      const arrayBuf = await res.arrayBuffer();
      const buffer = Buffer.from(arrayBuf);
      if (!isValidPdfBuffer(buffer)) {
        throw Object.assign(new Error(`Downloaded file is not a valid PDF (${normalizedRel})`), {
          nonRetryable: true,
        });
      }

      fs.writeFileSync(localPath, buffer);
      return { filePath: localPath, buffer, cached: false };
    } catch (err: any) {
      lastErr = err;
      if (err?.nonRetryable) throw err;
      await new Promise((resolve) => setTimeout(resolve, Math.pow(2, attempt) * 1500));
    }
  }

  throw lastErr;
}
