import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
export const dataDir = path.resolve(here, '../data');

export async function readJson(name, fallback) {
  try {
    return JSON.parse(await fs.readFile(path.join(dataDir, name), 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await writeJson(name, fallback);
    return fallback;
  }
}

export async function writeJson(name, value) {
  await fs.mkdir(dataDir, { recursive: true });
  const target = path.join(dataDir, name);
  const temp = target + '.tmp';
  await fs.writeFile(temp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  await fs.rename(temp, target);
  return value;
}