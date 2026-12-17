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

let cachedDummyPasswordHashPromise: Promise<string> | null = null;

export function getDummyPasswordHash(): Promise<string> {
  if (!cachedDummyPasswordHashPromise) {
    cachedDummyPasswordHashPromise = hashSecret(randomBytes(32).toString('hex')).catch((err) => {
      cachedDummyPasswordHashPromise = null;
      throw err;
    });
  }
  return cachedDummyPasswordHashPromise;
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

export function generateContractConfirmationCode(length = 8): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += CODE_ALPHABET[randomInt(0, CODE_ALPHABET.length)];
  }
  return out;
}

export function hashToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}

const localEncryptionKeyCache = new Map<string, Buffer>();

export function clearLocalEncryptionKeyCacheForTests(): void {
  localEncryptionKeyCache.clear();
}

export function resolveLocalEncryptionKey(rootDir: string): Buffer {
  const envSecret = process.env.ZINC_CREDENTIALS_SECRET?.trim() ?? '';
  const resolvedRoot = path.resolve(rootDir);
  const cacheKey = `${envSecret}::${resolvedRoot}`;
  const cached = localEncryptionKeyCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  if (envSecret) {
    const derived = createHash('sha256').update(envSecret).digest();
    localEncryptionKeyCache.set(cacheKey, derived);
    return derived;
  }

  fs.mkdirSync(resolvedRoot, {recursive: true});
  const keyFile = path.join(resolvedRoot, '.zinc-secrets.key');

  const readExistingValidKey = (): Buffer => {
    const hex = fs.readFileSync(keyFile, 'utf8').trim();
    if (!/^[0-9a-f]{64}$/i.test(hex)) {
      throw new Error(
        `Arquivo de chave local inválido (${keyFile}). Ele não foi sobrescrito para preservar segredos já gravados; restaure o backup válido de 64 caracteres hexadecimais.`,
      );
    }
    return Buffer.from(hex, 'hex');
  };

  if (fs.existsSync(keyFile)) {
    const existing = readExistingValidKey();
    localEncryptionKeyCache.set(cacheKey, existing);
    return existing;
  }

  const key = randomBytes(32);
  try {
    fs.writeFileSync(keyFile, key.toString('hex'), {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    });
    localEncryptionKeyCache.set(cacheKey, key);
    return key;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException | null)?.code;
    if (code === 'EEXIST') {
      const concurrentExisting = readExistingValidKey();
      localEncryptionKeyCache.set(cacheKey, concurrentExisting);
      return concurrentExisting;
    }
    throw err;
  }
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
  if (!cipherPayload || !cipherPayload.trim()) {
    return null;
  }
  const parts = cipherPayload.trim().split(':');
  if (parts.length !== 4 || parts[0] !== 'v1' || !parts[1] || !parts[2] || !parts[3]) {
    console.error('[zinc-crypto] Formato inválido de credencial criptografada armazenada.');
    throw new Error('Formato inválido de credencial criptografada armazenada.');
  }
  try {
    const key = resolveLocalEncryptionKey(rootDir);
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const data = Buffer.from(parts[3], 'base64url');
    if (iv.length !== 12 || tag.length !== 16) {
      throw new Error('Parâmetros AES-GCM inválidos.');
    }
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch (err) {
    const message = err instanceof Error ? err.message : 'erro desconhecido';
    console.error(`[zinc-crypto] Falha ao descriptografar credencial integrada: ${message}`);
    throw new Error(
      'Falha ao descriptografar credencial integrada. Verifique se a chave local (.zinc-secrets.key ou ZINC_CREDENTIALS_SECRET) corresponde aos dados gravados.',
      {cause: err},
    );
  }
}
