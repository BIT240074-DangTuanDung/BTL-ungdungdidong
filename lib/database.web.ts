import type { AppData } from './types';

// Trên Web chúng ta không sử dụng SQLite
export async function initDatabase() {
  return null;
}

export async function saveAppData(_db: unknown, _data: AppData) {
  // No-op on web
}

export async function loadAppData(_db: unknown): Promise<AppData | null> {
  return null;
}
