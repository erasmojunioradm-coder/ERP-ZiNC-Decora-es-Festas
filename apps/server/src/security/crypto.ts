import argon2 from 'argon2';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  randomInt,
} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export async function hashSecret(plain: string): Promise<string> {
  return argon2.hash(plain, {
    type: argon2.argon2id,
    memoryCost: 65536,
    timeCost: 3,
    parallelism: 1,
  });
}

export async function verifySecret(hash: string | null | undefined, plain: string): Promise<boolean> {
  if (!hash) return false;
  try {
    return await argon2.verify(hash, plain);
  } catch {
    return false;
  }
}

export function generateOpaqueToken(bytes = 32): string {
  return randomBytes(bytes).toString('base64url');
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateReadableResetCode(): string {
  const part = (len: number) => {
    let out = '';
    for (let i = 0; i < len; i += 1) {
      out += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
    }
    return out;
  };
  return `ZINC-${part(4)}-${part(4)}`;
}

export function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

function resolveLocalEncryptionKey(rootDir: string): Buffer {
  const envSecret = process.env.ZINC_CREDENTIALS_SECRET?.trim();
  if (envSecret) {
    return createHash('sha256').update(envSecret).digest();
  }
  fs.mkdirSync(rootDir, {recursive: true});
  const keyFile = path.join(rootDir, '.zinc-secrets.key');
  if (fs.existsSync(keyFile)) {
    const hex = fs.readFileSync(keyFile, 'utf8').trim();
    if (/^[0-9a-f]{64}$/i.test(hex)) {
      return Buffer.from(hex, 'hex');
    }
  }
  const key = randomBytes(32);
  fs.writeFileSync(keyFile, key.toString('hex'), {encoding: 'utf8', mode: 0o600});
  return key;
}

export function encryptIntegrationSecret(plainText: string, rootDir: string): string {
  const clean = plainText.trim();
  const key = resolveLocalEncryptionKey(rootDir);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(clean, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${encrypted.toString('base64url')}`;
}

export function decryptIntegrationSecret(
  cipherPayload: string | null | undefined,
  rootDir: string,
): string | null {
  if (!cipherPayload) return null;
  const parts = cipherPayload.split(':');
  if (parts.length !== 4 || parts[0] !== 'v1') return null;
  try {
    const key = resolveLocalEncryptionKey(rootDir);
    const iv = Buffer.from(parts[1]!, 'base64url');
    const tag = Buffer.from(parts[2]!, 'base64url');
    const data = Buffer.from(parts[3]!, 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
