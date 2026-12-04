import type { Files } from './customers';

const FORMAT = 'lynq-playground-case';
const VERSION = 1;
const MAX_DATABASE_BYTES = 16 * 1024 * 1024;
const MAX_CONFIG_CHARS = 128 * 1024;
const MAX_BASE64_LENGTH = 4 * Math.ceil(MAX_DATABASE_BYTES / 3);
export const MAX_CASE_FILE_BYTES = MAX_BASE64_LENGTH + 4 * MAX_CONFIG_CHARS * 6 + 4096;

type Producer = { sqlite: string; engineSha256?: string };

export type PlaygroundCase = {
  database: Uint8Array;
  applied: Files;
  draft: Files;
  producer?: Producer;
};

export function encodeDatabase(bytes: Uint8Array): string {
  const parts: string[] = [];
  // Use a multiple of three so each chunk except the last has no padding.
  for (let offset = 0; offset < bytes.length; offset += 24_576) {
    parts.push(btoa(String.fromCharCode(...bytes.subarray(offset, offset + 24_576))));
  }
  return parts.join('');
}

export function decodeDatabase(encoded: string): Uint8Array {
  return Uint8Array.from(atob(encoded), (byte) => byte.charCodeAt(0));
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function manifests(value: unknown, label: string): Files {
  if (!record(value) || typeof value['lynqhub.yaml'] !== 'string' || typeof value['lynqform.yaml'] !== 'string') {
    throw new Error(`The case needs both ${label} YAML files.`);
  }
  if ([value['lynqhub.yaml'], value['lynqform.yaml']].some((yaml) => yaml.length > MAX_CONFIG_CHARS)) {
    throw new Error(`A ${label} YAML file exceeds the case size limit.`);
  }
  // Keep the exact source, including malformed YAML that is part of a reproduction.
  return { 'lynqhub.yaml': value['lynqhub.yaml'], 'lynqform.yaml': value['lynqform.yaml'] };
}

export function writePlaygroundCase({ database, applied, draft, producer }: PlaygroundCase): string {
  if (database.length > MAX_DATABASE_BYTES) throw new Error('This SQLite database exceeds the 16 MiB case limit.');
  return JSON.stringify({
    format: FORMAT,
    version: VERSION,
    database: { encoding: 'base64', data: encodeDatabase(database) },
    applied: manifests(applied, 'applied'),
    draft: manifests(draft, 'draft'),
    producer,
  }, null, 2);
}

export function readPlaygroundCase(text: string): PlaygroundCase {
  if (text.length > MAX_CASE_FILE_BYTES) throw new Error('This case exceeds the file size limit.');
  let file: unknown;
  try { file = JSON.parse(text); }
  catch { throw new Error('This is not a valid JSON case. Choose a file created by Save case.'); }
  if (!record(file) || file.format !== FORMAT) throw new Error('Choose a Lynq Playground case created by Save case.');
  if (file.version !== VERSION) throw new Error('This case version is unsupported. Open it with a compatible Playground.');
  const applied = manifests(file.applied, 'applied');
  const draft = manifests(file.draft, 'draft');
  const data = file.database;
  if (!record(data) || data.encoding !== 'base64' || typeof data.data !== 'string' || data.data.length > MAX_BASE64_LENGTH ||
      data.data.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(data.data)) {
    throw new Error('The case does not contain a valid base64 SQLite snapshot.');
  }
  let database: Uint8Array;
  try { database = decodeDatabase(data.data); }
  catch { throw new Error('The SQLite snapshot has invalid base64 data.'); }
  if (database.length < 100 || database.length > MAX_DATABASE_BYTES ||
      new TextDecoder().decode(database.subarray(0, 16)) !== 'SQLite format 3\0') {
    throw new Error('The case does not contain a readable SQLite database.');
  }

  const meta = file.producer;
  let producer: Producer | undefined;
  if (meta !== undefined) {
    if (!record(meta) || typeof meta.sqlite !== 'string' || !/^\d+\.\d+\.\d+$/.test(meta.sqlite) ||
        (meta.engineSha256 !== undefined && (typeof meta.engineSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(meta.engineSha256)))) {
      throw new Error('The case has invalid compatibility metadata.');
    }
    producer = { sqlite: meta.sqlite, engineSha256: meta.engineSha256 as string | undefined };
  }
  return { database, applied, draft, producer };
}
