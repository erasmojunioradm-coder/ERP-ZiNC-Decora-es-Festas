import {createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

function digestToken(raw: string): Buffer {
  return createHash('sha256').update(raw, 'utf8').digest();
}

export function ensurePendingSetupToken(tokenFile: string): string {
  fs.mkdirSync(path.dirname(tokenFile), {recursive: true});
  if (fs.existsSync(tokenFile)) {
    const existing = fs.readFileSync(tokenFile, 'utf8').trim();
    if (/^[0-9a-f]{32,}$/i.test(existing)) {
      return existing;
    }
  }
  const generated = randomBytes(24).toString('hex');
  try {
    fs.writeFileSync(tokenFile, generated, {encoding: 'utf8', mode: 0o600, flag: 'wx'});
    return generated;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    if (code === 'EEXIST' && fs.existsSync(tokenFile)) {
      const existing = fs.readFileSync(tokenFile, 'utf8').trim();
      if (/^[0-9a-f]{32,}$/i.test(existing)) {
        return existing;
      }
      fs.writeFileSync(tokenFile, generated, {encoding: 'utf8', mode: 0o600});
      return generated;
    }
    throw err;
  }
}

export function verifySetupToken(tokenFile: string, providedToken: string | undefined): boolean {
  if (!providedToken || !providedToken.trim()) return false;
  if (!fs.existsSync(tokenFile)) return false;
  const stored = fs.readFileSync(tokenFile, 'utf8').trim();
  if (!stored) return false;
  return timingSafeEqual(digestToken(stored), digestToken(providedToken.trim()));
}

export function clearSetupToken(tokenFile: string): void {
  try {
    if (fs.existsSync(tokenFile)) {
      fs.unlinkSync(tokenFile);
    }
  } catch {
    // Não impedir conclusão caso o arquivo já tenha sido removido
  }
}
