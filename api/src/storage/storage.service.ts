import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Storage } from '@google-cloud/storage';
import * as fs from 'fs';
import { extname, join } from 'path';

export interface UploadFile {
  buffer: Buffer;
  originalname: string;
  mimetype: string;
}

/**
 * Did the read fail because the FILE is gone, and not because storage is broken? (2026-12-16)
 *
 * Files saved while the private bucket was missing from the configuration went to the server's own
 * disk and were lost at the next restart; their records still point at them. That is a 404 the
 * reader can act on. A bucket that does not exist also answers 404, but it is a wrong setting that
 * would lose every file at once, so it stays an error.
 */
export function isMissingFile(e: unknown): boolean {
  const err = (e ?? {}) as { code?: unknown; message?: unknown };
  if (err.code === 'ENOENT') return true;
  return err.code === 404 && !/bucket does not exist/i.test(String(err.message ?? ''));
}

export const FILE_GONE = 'This file is no longer in the system. Please upload it again if you still have it.';

// เก็บไฟล์ที่อัปโหลด: ใช้ GCS ถ้าตั้ง GCS_BUCKET (production/Cloud Run),
// ไม่งั้น fallback เป็น local disk (dev)
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly bucket?: string;
  private readonly privateBucket?: string;
  private readonly storage?: Storage;

  constructor(private config: ConfigService) {
    this.bucket = this.config.get<string>('GCS_BUCKET');
    // Resilience: GCS_PRIVATE_BUCKET keeps getting dropped from the Cloud Run config by shared-service
    // deploys, which silently sends savePrivate() to ephemeral local disk (uploads lost on restart →
    // "unavailable" photos). When the var is missing but the public bucket IS set, derive the private
    // bucket from the deploy naming convention (…-uploads-… → …-private-…) so private storage keeps
    // working regardless of which deploy dropped the env var.
    const explicitPrivate = this.config.get<string>('GCS_PRIVATE_BUCKET');
    const derivedPrivate = this.bucket && this.bucket.includes('-uploads-')
      ? this.bucket.replace('-uploads-', '-private-') : undefined;
    this.privateBucket = explicitPrivate || derivedPrivate;
    if (this.bucket || this.privateBucket) {
      // บน Cloud Run ใช้ Application Default Credentials อัตโนมัติ (ไม่ต้องใส่ key)
      this.storage = new Storage();
      this.logger.log(`GCS ready — public:${this.bucket ?? '-'} private:${this.privateBucket ?? '-'}${explicitPrivate ? '' : (derivedPrivate ? ' (derived)' : '')}`);
    } else {
      this.logger.log('GCS_BUCKET is not set — storing files on local disk (dev)');
    }
  }

  /** ตั้ง GCS_PRIVATE_BUCKET แล้วหรือยัง — ถ้ายัง savePrivate จะตกไปที่ดิสก์ซึ่งหายเมื่อ restart */
  get privateReady(): boolean {
    return !!(this.storage && this.privateBucket);
  }

  /** Save to the PRIVATE bucket and return the object path (not a public URL). */
  async savePrivate(file: UploadFile, prefix = 'private'): Promise<{ path: string }> {
    const name = `${Date.now()}-${Math.round(Math.random() * 1e6)}${extname(file.originalname)}`;
    const objectPath = `${prefix}/${name}`;
    if (this.storage && this.privateBucket) {
      await this.storage.bucket(this.privateBucket).file(objectPath).save(file.buffer, { contentType: file.mimetype, resumable: false });
      return { path: objectPath };
    }
    // local fallback (dev) — store under uploads and return a local-style path
    const dir = this.config.get<string>('UPLOAD_DIR', 'uploads');
    await fs.promises.mkdir(join(dir, prefix), { recursive: true });
    await fs.promises.writeFile(join(dir, objectPath), file.buffer);
    return { path: `local:${objectPath}` };
  }

  /**
   * Read a private object → { buffer, contentType }. Uses SA read access (no signed URL).
   * A file that is gone is a 404 with a reason, for every page that serves one.
   */
  async getPrivate(objectPath: string): Promise<{ buffer: Buffer; contentType: string }> {
    try {
      return await this.readPrivate(objectPath);
    } catch (e) {
      if (!isMissingFile(e)) throw e;
      this.logger.warn(`File not in storage: ${objectPath}`);
      throw new NotFoundException(FILE_GONE);
    }
  }

  private async readPrivate(objectPath: string): Promise<{ buffer: Buffer; contentType: string }> {
    if (objectPath.startsWith('local:')) {
      const rel = objectPath.slice('local:'.length);
      const dir = this.config.get<string>('UPLOAD_DIR', 'uploads');
      const buffer = await fs.promises.readFile(join(dir, rel));
      return { buffer, contentType: 'application/octet-stream' };
    }
    if (!this.storage || !this.privateBucket) throw new Error('private storage not configured');
    const f = this.storage.bucket(this.privateBucket).file(objectPath);
    const [buffer] = await f.download();
    const [meta] = await f.getMetadata();
    return { buffer, contentType: meta.contentType ?? 'application/octet-stream' };
  }

  // คืน url ที่ใช้แสดงรูปได้
  async save(file: UploadFile, prefix = 'uploads'): Promise<string> {
    const name = `${Date.now()}-${Math.round(Math.random() * 1e6)}${extname(file.originalname)}`;
    const objectPath = `${prefix}/${name}`;

    if (this.storage && this.bucket) {
      await this.storage
        .bucket(this.bucket)
        .file(objectPath)
        .save(file.buffer, { contentType: file.mimetype, resumable: false });
      // ต้องตั้ง bucket ให้ public-read ครั้งเดียว (ดู README/คำสั่ง deploy)
      return `https://storage.googleapis.com/${this.bucket}/${objectPath}`;
    }

    // local fallback
    const dir = this.config.get<string>('UPLOAD_DIR', 'uploads');
    await fs.promises.mkdir(dir, { recursive: true });
    await fs.promises.writeFile(join(dir, name), file.buffer);
    return `/uploads/${name}`;
  }
}
