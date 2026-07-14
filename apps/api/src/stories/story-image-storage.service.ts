import { Injectable } from '@nestjs/common';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';

@Injectable()
export class StoryImageStorageService {
  private readonly root = resolve(
    process.env.IMAGE_STORAGE_DIR ?? resolve(process.cwd(), 'data/images'),
  );

  async save(id: string, bytes: Uint8Array, mimeType: string) {
    await mkdir(this.root, { recursive: true });
    const extension = this.extension(mimeType);
    const fileName = `${id}${extension}`;
    await writeFile(resolve(this.root, fileName), bytes);
    return fileName;
  }

  read(fileName: string) {
    return readFile(this.safePath(fileName));
  }

  async remove(fileName: string) {
    await unlink(this.safePath(fileName)).catch(() => undefined);
  }

  private safePath(fileName: string) {
    if (!fileName || fileName !== fileName.split(/[\\/]/).at(-1)) {
      throw new Error('invalid file name');
    }
    return resolve(this.root, fileName);
  }

  private extension(mimeType: string) {
    if (mimeType === 'image/jpeg') return '.jpg';
    if (mimeType === 'image/webp') return '.webp';
    if (mimeType === 'image/gif') return '.gif';
    return extname(mimeType) || '.png';
  }
}
