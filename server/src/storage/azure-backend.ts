import { BlobServiceClient, type ContainerClient } from '@azure/storage-blob';
import { safeObjectPath, type Environment } from '../config.js';
import type { ObjectBackend } from './object-store.js';

export function azureContainerClient(config: Environment) {
  return BlobServiceClient.fromConnectionString(config.azureConnectionString!).getContainerClient(config.azureContainer);
}

export class AzureObjectBackend implements ObjectBackend {
  constructor(readonly container: ContainerClient, readonly prefix = '') {}
  private blob(key: string) { return this.container.getBlockBlobClient(this.prefix + safeObjectPath(key)); }

  async create(key: string, bytes: Buffer) {
    try {
      await this.blob(key).uploadData(bytes, {
        conditions: { ifNoneMatch: '*' },
        blobHTTPHeaders: { blobContentType: 'application/octet-stream', blobCacheControl: 'private, no-store' },
      });
    } catch (error) {
      // Only an existing blob is a candidate duplicate. The store verifies its bytes.
      const code = (error as { code?: string }).code;
      if (code !== 'BlobAlreadyExists' && code !== 'ConditionNotMet') throw error;
    }
  }

  async read(key: string, maximum: number) {
    const response = await this.blob(key).download();
    const stream = response.readableStreamBody;
    if (!stream) throw new Error('Azure returned no blob stream');
    const parts: Buffer[] = [];
    let size = 0;
    try {
      if (response.contentLength !== undefined && response.contentLength > maximum) throw new Error('Object exceeds bounded read size');
      for await (const part of stream) {
        const bytes = Buffer.from(part);
        size += bytes.length;
        if (size > maximum) throw new Error('Object exceeds bounded read size');
        parts.push(bytes);
      }
      return Buffer.concat(parts);
    } finally {
      // The SDK exposes NodeJS.ReadableStream; its Node implementation is destroyable.
      (stream as NodeJS.ReadableStream & { destroy(): void }).destroy();
    }
  }
}
