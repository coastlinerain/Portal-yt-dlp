export type JobStatus =
  | 'queued'
  | 'running'
  | 'cancelling'
  | 'conflict'
  | 'done'
  | 'failed'
  | 'cancelled';

export type ConflictChoice = 'skip' | 'replace' | 'keep-both';

export interface Job {
  id: string;
  url: string;
  host: string;
  artist: string | null;
  album: string | null;
  album_artist: string | null;
  title: string | null;
  format: 'opus' | 'mp3';
  status: JobStatus;
  progress: number;
  speed: string | null;
  eta: string | null;
  file_path: string | null;
  error: string | null;
  attempts: number;
  created_at: number;
  started_at: number | null;
  finished_at: number | null;
  collection_id: string | null;
  collection_title: string | null;
  collection_index: number | null;
  collection_size: number | null;
  track_no: number | null;
  conflict_path: string | null;
  conflict_replaceable: boolean;
  note: string | null;
}

export interface Config {
  allowedHosts: string[];
  formats: string[];
  publicNavidromeUrl: string;
}

export interface InspectEntry {
  index: number;
  id: string;
  url: string;
  title: string;
  uploader: string | null;
  duration: number | null;
  cover: string | null;
}

export interface Inspection {
  kind: 'video' | 'playlist';
  url: string;
  title: string;
  uploader: string | null;
  duration: number | null;
  count: number;
  sourceCount: number;
  truncated: boolean;
  focusId: string | null;
  cover: string | null;
  entries: InspectEntry[];
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });

  const body = (await response.json().catch(() => ({}))) as {
    error?: string;
  };

  if (!response.ok) {
    throw new ApiError(response.status, body.error || 'The crate did not answer.');
  }

  return body as T;
}

export interface CreateJob {
  url: string;
  artist?: string;
  album?: string;
  title?: string;
  format: 'opus' | 'mp3';
}

export interface CreateBatch {
  format: 'opus' | 'mp3';
  artist?: string;
  album?: string;
  collection: { title: string };
  entries: { url: string; title?: string; uploader?: string }[];
}

export type ConfirmPayload =
  | { kind: 'track'; job: CreateJob }
  | { kind: 'collection'; batch: CreateBatch };

export const api = {
  me: () => request<{ authenticated: boolean }>('/api/me'),
  login: (password: string) =>
    request<{ ok: boolean }>('/api/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),
  logout: () => request<{ ok: boolean }>('/api/logout', { method: 'POST' }),
  config: () => request<Config>('/api/config'),
  jobs: () => request<{ jobs: Job[] }>('/api/jobs'),
  inspect: (url: string) =>
    request<Inspection>('/api/inspect', {
      method: 'POST',
      body: JSON.stringify({ url }),
    }),
  create: (input: CreateJob) =>
    request<{ job: Job }>('/api/jobs', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  createBatch: (input: CreateBatch) =>
    request<{ jobs: Job[]; collectionId: string }>('/api/jobs', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  cancelCollection: (id: string) =>
    request<{ jobs: Job[] }>(`/api/collections/${id}/cancel`, { method: 'POST' }),
  cancel: (id: string) =>
    request<{ job: Job }>(`/api/jobs/${id}/cancel`, { method: 'POST' }),
  retry: (id: string) =>
    request<{ job: Job }>(`/api/jobs/${id}/retry`, { method: 'POST' }),
  resolve: (id: string, choice: ConflictChoice) =>
    request<{ job: Job }>(`/api/jobs/${id}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ choice }),
    }),
};
