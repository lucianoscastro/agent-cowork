import type { IncomingMessage, ServerResponse } from 'node:http';
import { type Project, read } from './config.ts';

/** The admin API's routes: the core's (server.ts) and those an agent family adds (registry.ts). */

export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** user: who is logged in; role: what they may do (server.ts). */
export type Ctx = { req: IncomingMessage; res: ServerResponse; url: URL; user: string; role: Role; body: () => Promise<unknown> };
export type Role = 'admin' | 'member';
export type Handler = (ctx: Ctx, params: string[]) => unknown | Promise<unknown>;
/** member: a person of the team (not an admin) may call it; every other route is the admins'. */
export const routes: { method: string; pattern: RegExp; handler: Handler; member: boolean }[] = [];
export const route = (method: string, path: string, handler: Handler, { member = false } = {}) =>
  void routes.push({ method, pattern: new RegExp(`^${path.replace(/:\w+/g, '([^/]+)')}$`), handler, member });

/** A required text field of a request body. */
export const requiredText = (v: unknown, name: string): string => {
  if (typeof v !== 'string' || !v.trim()) throw new HttpError(400, `${name} is required`);
  return v.trim();
};

/** A saved project by its name, for a route that works on one. */
export const savedProject = (name: unknown): Project => {
  const project = read('projects').items.find((pr) => pr.name === name);
  if (!project) throw new HttpError(400, 'Save the project first');
  return project;
};

/** A saved project's repository (owner/name), for a route that works on one. */
export const projectRepo = (project: Project, repo: unknown): string => {
  const found = Object.values(project.repos).find((r) => r.repo === repo);
  if (!found) throw new HttpError(400, 'Save the project with this repository first');
  return found.repo;
};
