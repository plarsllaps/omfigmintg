import fs from 'node:fs';
import path from 'node:path';

const dataDir = path.resolve(process.cwd(), process.env.DATA_DIR || './data');

const dbFiles = ['three-minds.db', 'three-minds.db-wal', 'three-minds.db-shm'];
for (const name of dbFiles) {
  const target = path.join(dataDir, name);
  if (fs.existsSync(target)) {
    fs.unlinkSync(target);
    console.log(`Removed ${target}`);
  }
}

for (const sub of ['videos', 'tmp']) {
  const dir = path.join(dataDir, sub);
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    console.log(`Cleared ${dir}`);
  }
}

console.log('Three Minds local data cleared. Set SEED_DEMO_DATA=false in .env before starting for an empty slate.');
