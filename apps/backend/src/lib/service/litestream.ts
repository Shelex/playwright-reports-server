import { type ChildProcess, exec, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { BlobServiceClient, StorageSharedKeyCredential } from '@azure/storage-blob';
import { STORAGE_TYPES } from '@playwright-reports/shared';
import { env } from '../../config/env.js';
import { isAwsS3Endpoint, resolveStaticS3Credentials } from '../storage/s3Credentials.js';
import { withError } from '../withError.js';

const PREFLIGHT_KEY = 'litestream/.preflight-canary';

const y = (v: string) => `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;

export interface S3ReplicaOptions {
  bucket: string;
  path: string;
  region: string;
  /** Full endpoint URL including scheme and port, or empty to use the AWS default. */
  endpointUrl: string;
  accessKeyId?: string;
  secretAccessKey?: string;
}

/**
 * Builds the S3 replica block of the Litestream config.
 *
 * Static keys are written only when both are provided. Without them the block
 * carries no credentials, so Litestream (aws-sdk-go) resolves them from its
 * default chain, e.g. the web identity token projected by IRSA on EKS.
 *
 * In that mode an explicit AWS S3 endpoint is dropped as well. aws-sdk-go
 * applies a custom endpoint to every service, including the STS call behind
 * AssumeRoleWithWebIdentity, which then fails against the S3 host. The SDK
 * resolves the same S3 endpoint from the region, so nothing is lost. Endpoints
 * of S3-compatible services (MinIO, GCS, ...) are always kept, and so is any
 * endpoint when static keys are used.
 */
export function buildS3ReplicaLines(options: S3ReplicaOptions): string[] {
  const credentials = resolveStaticS3Credentials(options.accessKeyId, options.secretAccessKey);

  const lines = [`      - url: ${y(`s3://${options.bucket}/${options.path}/metadata.db`)}`];

  if (credentials) {
    lines.push(
      `        access-key-id: ${y(credentials.accessKeyId)}`,
      `        secret-access-key: ${y(credentials.secretAccessKey)}`
    );
  }

  lines.push(`        region: ${y(options.region)}`);

  if (options.endpointUrl && (credentials || !isAwsS3Endpoint(options.endpointUrl))) {
    lines.push(`        endpoint: ${y(options.endpointUrl)}`);
  }

  lines.push(
    '        force-path-style: true',
    '        sync-interval: 1s',
    '        snapshot-interval: 3h',
    '        retention: 24h',
    '        retention-check-interval: 1h'
  );

  return lines;
}

const RESTART_BASE_DELAY_MS = 1_000;
const RESTART_MAX_DELAY_MS = 60_000;
/** A replication process that stayed up this long resets the restart backoff. */
const STABLE_RUN_MS = 60_000;

/**
 * Litestream exits non-zero both when no replica exists yet and when a restore
 * genuinely failed. Only the first case may start with a fresh database.
 */
export function isNoBackupError(message: string): boolean {
  return /no matching backups|no backups?( found)?/i.test(message);
}

const litestreamProcess = Symbol.for('playwright.reports.litestream');
const instance = globalThis as typeof globalThis & {
  [litestreamProcess]?: LitestreamService;
};

/**
 * Service to manage Litestream process for SQLite replication to S3 or Azure Blob.
 * @link https://litestream.io/
 */
export class LitestreamService {
  private process: ChildProcess | null = null;
  private configPath: string;
  private readonly dbPath: string;
  private stopping = false;
  private restartTimer: NodeJS.Timeout | null = null;
  private restartAttempts = 0;
  private startedAt = 0;

  private constructor() {
    this.dbPath = path.join(process.cwd(), 'data', 'metadata.db');
    this.configPath = path.join(os.tmpdir(), 'litestream.yml');
  }

  private get usesS3() {
    return env.DATA_STORAGE === STORAGE_TYPES.S3;
  }

  private get usesAzure() {
    return env.DATA_STORAGE === STORAGE_TYPES.AZURE;
  }

  private get usesObjectStorage() {
    return this.usesS3 || this.usesAzure;
  }

  private generateConfig(): string {
    const absoluteDbPath = path.resolve(this.dbPath);

    let comment: string;
    let replicaLines: string[];

    if (this.usesAzure) {
      const accountName = env.AZURE_ACCOUNT_NAME;
      const accountKey = env.AZURE_ACCOUNT_KEY;
      const container = env.AZURE_CONTAINER;

      if (!accountName || !accountKey || !container) {
        throw new Error(
          'Missing required Azure configuration for Litestream: AZURE_ACCOUNT_NAME, AZURE_ACCOUNT_KEY, AZURE_CONTAINER'
        );
      }

      comment = '# Litestream configuration for SQLite replication to Azure Blob Storage';
      replicaLines = [
        `      - url: ${y(`abs://${accountName}@${container}/litestream/metadata.db`)}`,
        `        account-key: ${y(accountKey)}`,
        '        sync-interval: 1s',
        '        snapshot-interval: 3h',
        '        retention: 24h',
        '        retention-check-interval: 1h',
      ];
    } else {
      const s3Path = 'litestream';
      const bucket = env.S3_BUCKET;
      const region = env.S3_REGION || 'us-east-1';
      const endpoint = env.S3_ENDPOINT;
      const port = env.S3_PORT;

      if (!bucket) {
        throw new Error('Missing required S3 configuration for Litestream: S3_BUCKET');
      }

      const protocol = endpoint?.startsWith('http') ? '' : env.S3_USE_SSL ? 'https://' : 'http://';
      const endpointUrl = endpoint
        ? port
          ? `${protocol}${endpoint}:${port}`
          : `${protocol}${endpoint}`
        : '';

      comment = '# Litestream configuration for SQLite replication to S3';
      replicaLines = buildS3ReplicaLines({
        bucket,
        path: s3Path,
        region,
        endpointUrl,
        accessKeyId: env.S3_ACCESS_KEY,
        secretAccessKey: env.S3_SECRET_KEY,
      });
    }

    return `${comment}
# See: https://litestream.io/reference/config/
dbs:
  - path: ${y(absoluteDbPath)}
    replicas:
${replicaLines.join('\n')}
`;
  }

  private async ensureConfigExists(): Promise<void> {
    const config = this.generateConfig();
    await fs.writeFile(this.configPath, config, 'utf-8');
  }

  public static getInstance(): LitestreamService {
    instance[litestreamProcess] ??= new LitestreamService();
    return instance[litestreamProcess];
  }

  /**
   * Verifies object-storage credentials and required permissions before
   * Litestream is started. Performs a Put → Get → Delete roundtrip on a canary
   * key under the litestream/ prefix, asserting body equality to catch
   * endpoint/bucket/container misroutes. Throws on any failure so the app fails
   * fast at boot.
   */
  public async preflight(): Promise<void> {
    if (this.usesAzure) {
      await this.preflightAzure();
      return;
    }
    if (this.usesS3) {
      await this.preflightS3();
    }
  }

  /**
   * Required IAM: s3:PutObject, s3:GetObject, s3:DeleteObject on the bucket.
   */
  private async preflightS3(): Promise<void> {
    const endpoint = env.S3_ENDPOINT;
    const bucket = env.S3_BUCKET;

    if (!endpoint || !bucket) {
      throw new Error(
        '[litestream] preflight failed: S3_ENDPOINT and S3_BUCKET are required when DATA_STORAGE=s3'
      );
    }

    // Without static keys the SDK default provider chain supplies credentials.
    const credentials = resolveStaticS3Credentials(env.S3_ACCESS_KEY, env.S3_SECRET_KEY);

    const protocol = env.S3_USE_SSL ? 'https://' : 'http://';
    const endpointUrl = env.S3_PORT
      ? `${protocol}${endpoint}:${env.S3_PORT}`
      : `${protocol}${endpoint}`;

    const client = new S3Client({
      region: env.S3_REGION || 'us-east-1',
      endpoint: endpointUrl,
      ...(credentials && { credentials }),
      forcePathStyle: true,
    });

    const expected = `${process.pid}:${Date.now()}`;
    const target = `s3://${bucket}/${PREFLIGHT_KEY}`;
    console.log(`[litestream] preflight: roundtrip against ${target}`);

    try {
      await client.send(
        new PutObjectCommand({ Bucket: bucket, Key: PREFLIGHT_KEY, Body: expected })
      );

      const got = await client.send(new GetObjectCommand({ Bucket: bucket, Key: PREFLIGHT_KEY }));
      const actual = (await got.Body?.transformToString()) ?? '';
      if (actual !== expected) {
        throw new Error(`canary roundtrip mismatch: wrote "${expected}", read "${actual}"`);
      }

      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: PREFLIGHT_KEY }));
    } catch (error) {
      const err = error as { name?: string; message?: string };
      const code = err.name ?? 'UnknownError';
      throw new Error(
        `[litestream] preflight failed (${code}) on ${target}: ${err.message ?? String(error)}. ` +
          'Ensure credentials are valid and have s3:PutObject, s3:GetObject, and s3:DeleteObject on the bucket.'
      );
    } finally {
      client.destroy();
    }

    console.log(`[litestream] preflight OK: read/write/delete verified on s3://${bucket}`);
  }

  /**
   * Required permissions: read/write/delete on the configured container.
   */
  private async preflightAzure(): Promise<void> {
    const accountName = env.AZURE_ACCOUNT_NAME;
    const accountKey = env.AZURE_ACCOUNT_KEY;
    const container = env.AZURE_CONTAINER;

    if (!accountName || !accountKey || !container) {
      throw new Error(
        '[litestream] preflight failed: AZURE_ACCOUNT_NAME, AZURE_ACCOUNT_KEY, and AZURE_CONTAINER are required when DATA_STORAGE=azure'
      );
    }

    const credential = new StorageSharedKeyCredential(accountName, accountKey);
    const serviceClient = new BlobServiceClient(
      `https://${accountName}.blob.core.windows.net`,
      credential
    );
    const containerClient = serviceClient.getContainerClient(container);
    const blobClient = containerClient.getBlockBlobClient(PREFLIGHT_KEY);

    const expected = `${process.pid}:${Date.now()}`;
    const target = `abs://${accountName}@${container}/${PREFLIGHT_KEY}`;
    console.log(`[litestream] preflight: roundtrip against ${target}`);

    try {
      await blobClient.upload(expected, Buffer.byteLength(expected));
      const buffer = await blobClient.downloadToBuffer();
      const actual = buffer.toString('utf-8');
      if (actual !== expected) {
        throw new Error(`canary roundtrip mismatch: wrote "${expected}", read "${actual}"`);
      }
      await blobClient.delete();
    } catch (error) {
      const err = error as { name?: string; message?: string };
      const code = err.name ?? 'UnknownError';
      throw new Error(
        `[litestream] preflight failed (${code}) on ${target}: ${err.message ?? String(error)}. ` +
          'Ensure AZURE_ACCOUNT_NAME/AZURE_ACCOUNT_KEY are valid and have read/write/delete on the container.'
      );
    }

    console.log(
      `[litestream] preflight OK: read/write/delete verified on abs://${accountName}@${container}`
    );
  }

  public async restoreIfNeeded(): Promise<boolean> {
    if (!this.usesObjectStorage) {
      return false;
    }

    await this.ensureConfigExists();
    const dbExists = await this.databaseExists();

    if (!dbExists) {
      console.log('[litestream] No local sqlite found, attempting restore from remote...');
      const restored = await this.restoreFromRemote();
      if (restored) {
        console.log('[litestream] Successfully restored sqlite from remote');
      } else {
        console.log('[litestream] No sqlite found on remote, will start fresh');
      }
      return restored;
    }

    console.log('[litestream] Local sqlite exists, checking if remote is newer...');
    const hasRemote = await this.hasRemoteBackup();

    if (!hasRemote) {
      console.log('[litestream] No remote backup found, using local copy');
      return false;
    }

    console.log('[litestream] Remote backup exists, syncing with remote...');
    const synced = await this.syncWithRemote();

    if (synced) {
      console.log('[litestream] Successfully synced with remote backup');
    } else {
      console.log('[litestream] Sync failed, continuing with local copy');
    }

    return synced;
  }

  private async databaseExists(): Promise<boolean> {
    try {
      await fs.access(this.dbPath);
      return true;
    } catch {
      return false;
    }
  }

  private get cliDbArg(): string {
    return `"${path.resolve(this.dbPath)}"`;
  }

  private get cliConfigArg(): string {
    return `"${this.configPath}"`;
  }

  private runLitestream(
    args: string,
    timeoutMs: number
  ): Promise<{ error: Error | null; stdout: string; stderr: string }> {
    return new Promise((resolve) => {
      exec(
        `litestream ${args}`,
        { env: { ...process.env }, timeout: timeoutMs },
        (error, stdout, stderr) => resolve({ error, stdout: stdout ?? '', stderr: stderr ?? '' })
      );
    });
  }

  private async hasRemoteBackup(): Promise<boolean> {
    const { error, stdout } = await this.runLitestream(
      `generations -config ${this.cliConfigArg} ${this.cliDbArg}`,
      30000
    );
    if (error) {
      console.error('[litestream] Failed to check remote generations:', error.message);
      return false;
    }
    return stdout.trim().length > 0;
  }

  private async syncWithRemote(): Promise<boolean> {
    const { error } = await this.runLitestream(
      `restore -config ${this.cliConfigArg} -o "${this.dbPath}" --if-replica-exists ${this.cliDbArg}`,
      60000
    );
    if (error) {
      console.error('[litestream] Sync with remote failed:', error.message);
      return false;
    }
    return true;
  }

  /**
   * Restores the database onto a volume that has none. Returns false only when
   * the replica holds no backup yet. Any other failure throws: starting with an
   * empty database would hide every report and then replicate that empty state
   * over the backup.
   */
  private async restoreFromRemote(): Promise<boolean> {
    const { error, stderr } = await this.runLitestream(
      `restore -config ${this.cliConfigArg} -o "${this.dbPath}" ${this.cliDbArg}`,
      60000
    );
    if (!error) return true;

    const output = `${error.message}\n${stderr}`;
    if (isNoBackupError(output)) return false;

    // A partial file left by the failed restore would count as a local database
    // on the next boot and skip the restore entirely.
    await withError(fs.rm(this.dbPath, { force: true }));
    await withError(fs.rm(`${this.dbPath}-wal`, { force: true }));
    await withError(fs.rm(`${this.dbPath}-shm`, { force: true }));

    throw new Error(
      `[litestream] restore failed and no local database exists, refusing to start with an empty database: ${
        stderr.trim() || error.message
      }`
    );
  }

  private describeTarget(): string {
    if (this.usesAzure) {
      return `azure container=${env.AZURE_CONTAINER} account=${env.AZURE_ACCOUNT_NAME}`;
    }
    return `bucket=${env.S3_BUCKET} endpoint=${env.S3_ENDPOINT || 'default (AWS)'}`;
  }

  public async start(): Promise<void> {
    if (!this.usesObjectStorage) {
      return;
    }

    if (this.process) {
      console.log('[litestream] Process already running');
      return;
    }

    await this.ensureConfigExists();
    console.log(`[litestream] config=${this.configPath} ${this.describeTarget()}`);

    const { error } = await withError(fs.access(this.configPath));

    if (error) {
      console.warn('[litestream] Config file not found, skipping replication');
      return;
    }

    const dbExists = await this.databaseExists();
    if (!dbExists) {
      console.warn('[litestream] Database file not found, skipping replication');
      return;
    }

    console.log(`[litestream] starting replication for ${this.dbPath}`);

    this.stopping = false;
    const child = spawn('litestream', ['replicate', '-config', this.configPath], {
      stdio: 'pipe',
      env: { ...process.env },
    });
    this.process = child;
    this.startedAt = Date.now();

    child.stdout?.on('data', (data) => {
      console.log(`[litestream] ${data.toString().trim()}`);
    });

    child.stderr?.on('data', (data) => {
      console.error(`[litestream] ${data.toString().trim()}`);
    });

    child.on('error', (error) => {
      console.error('[litestream] Process error:', error);
      // spawn failures (for example a missing binary) emit `error` without `exit`.
      if (this.process === child) this.process = null;
      if (!this.stopping) this.scheduleRestart();
    });

    child.on('exit', (code, signal) => {
      console.log(`[litestream] Process exited with code ${code} and signal ${signal}`);
      if (this.process === child) this.process = null;
      if (!this.stopping) this.scheduleRestart();
    });
  }

  private scheduleRestart(): void {
    if (this.restartTimer) return;

    if (Date.now() - this.startedAt >= STABLE_RUN_MS) this.restartAttempts = 0;
    const delay = Math.min(RESTART_BASE_DELAY_MS * 2 ** this.restartAttempts, RESTART_MAX_DELAY_MS);
    this.restartAttempts += 1;

    console.error(
      `[litestream] replication stopped unexpectedly, restarting in ${delay}ms (attempt ${this.restartAttempts})`
    );
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      this.start().catch((error) => {
        console.error(
          `[litestream] restart failed: ${error instanceof Error ? error.message : String(error)}`
        );
        if (!this.stopping) this.scheduleRestart();
      });
    }, delay);
    this.restartTimer.unref();
  }

  public async stop(): Promise<void> {
    if (!this.usesObjectStorage) {
      return;
    }

    this.stopping = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }

    const child = this.process;
    if (!child) {
      console.log('[litestream] No process to stop');
      return;
    }

    console.log('[litestream] Stopping replication process');

    const exited = new Promise<void>((resolve) => {
      if (child.exitCode !== null || child.signalCode !== null) resolve();
      else child.once('exit', () => resolve());
    });

    child.kill('SIGTERM');

    await Promise.race([exited, new Promise<void>((resolve) => setTimeout(resolve, 5000))]);

    if (child.exitCode === null && child.signalCode === null) {
      console.log('[litestream] Force killing process');
      child.kill('SIGKILL');
      await Promise.race([exited, new Promise<void>((resolve) => setTimeout(resolve, 2000))]);
    }

    this.process = null;
    console.log('[litestream] Replication stopped');
  }
}

export const litestreamService = LitestreamService.getInstance();
