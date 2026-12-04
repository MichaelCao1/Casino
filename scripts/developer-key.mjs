import { fileURLToPath } from 'node:url';
import { openStorage } from '../src/server/storage.mjs';

const directory = process.env.ARENA_DATA_DIRECTORY || fileURLToPath(new URL('../.arena-local/', import.meta.url));
const store = openStorage(directory);
try {
  console.log(store.derive('developer', 'postgame-inspection-v1'));
} finally {
  store.close();
}
