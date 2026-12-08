import { EventEmitter } from 'node:events';
import type { Job } from './db';

export const jobEvents = new EventEmitter();

export function emitJob(job: Job): void {
  jobEvents.emit('job', job);
}
