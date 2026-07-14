import { Injectable, InternalServerErrorException } from '@nestjs/common';
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from 'node:crypto';

export interface EncryptedSecret {
  encrypted: string;
  iv: string;
  tag: string;
}

@Injectable()
export class SecretEncryptionService {
  encrypt(value: string): EncryptedSecret {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key(), iv);
    const encrypted = Buffer.concat([
      cipher.update(value, 'utf8'),
      cipher.final(),
    ]);
    return {
      encrypted: encrypted.toString('base64'),
      iv: iv.toString('base64'),
      tag: cipher.getAuthTag().toString('base64'),
    };
  }

  decrypt(secret: EncryptedSecret): string {
    try {
      const decipher = createDecipheriv(
        'aes-256-gcm',
        this.key(),
        Buffer.from(secret.iv, 'base64'),
      );
      decipher.setAuthTag(Buffer.from(secret.tag, 'base64'));
      return Buffer.concat([
        decipher.update(Buffer.from(secret.encrypted, 'base64')),
        decipher.final(),
      ]).toString('utf8');
    } catch {
      throw new InternalServerErrorException({
        code: 'SECRET_DECRYPTION_FAILED',
        message: '模型密钥无法解密，请重新配置。',
      });
    }
  }

  private key(): Buffer {
    const source = process.env.MODEL_CONFIG_ENCRYPTION_KEY;
    if (!source || source.startsWith('replace-with')) {
      throw new InternalServerErrorException({
        code: 'ENCRYPTION_KEY_NOT_CONFIGURED',
        message: '实例尚未配置模型密钥加密主密钥。',
      });
    }
    const decoded = Buffer.from(source, 'base64');
    if (decoded.length === 32) return decoded;
    if (/^[a-f\d]{64}$/i.test(source)) return Buffer.from(source, 'hex');
    return createHash('sha256').update(source, 'utf8').digest();
  }
}
