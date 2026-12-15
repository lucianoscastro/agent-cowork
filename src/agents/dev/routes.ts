import { applyGithubEnv, audit, HttpError, projectRepo, requiredText, route, savedProject } from '../../core.ts';
import { auditDetail, createFindingCard, findingsOverview } from './auditor.ts';
import { createExplorationCard } from './sentinel.ts';
import { resolveSuite } from './suite.ts';

/** The software agents' own API: findings, exploration cards and the test suite a project would run. */
export function devRoutes(): void {
  /** The suite a repository of a saved project would run now (read-only, through the GitHub API): the same resolution every run does. */
  route('POST', '/api/projects/detect-suite', async ({ body }) => {
    const b = (await body()) as { project?: unknown; repo?: unknown; branch?: unknown };
    const project = savedProject(b.project);
    const repo = projectRepo(project, b.repo);
    applyGithubEnv();
    return resolveSuite(project, repo, typeof b.branch === 'string' ? b.branch.slice(0, 200) : undefined);
  });

  /** An exploration finding in the inbox becomes a Jira card on its project's board (a person's call, so also in dry run). */
  route('POST', '/api/inbox/card', async ({ body, user }) => {
    const b = (await body()) as { key?: unknown; dryRun?: unknown };
    try {
      const card = await createExplorationCard(requiredText(b.key, 'key'), b.dryRun === true);
      if (card.created) audit(user, 'inbox.card', `${card.key} from ${String(b.key)}`);
      return card;
    } catch (err) {
      throw new HttpError(400, (err as Error).message);
    }
  });

  route('GET', '/api/findings', () => findingsOverview());
  route('GET', '/api/findings/audits/:id', (_c, [id]) => {
    const detail = auditDetail(Number(id));
    if (!detail) throw new HttpError(404, 'Audit not found');
    return detail;
  });
  route('POST', '/api/findings/audits/:id/findings/:index/card', async ({ user }, [id, index]) => {
    if (!/^\d+$/.test(id) || !/^\d+$/.test(index)) throw new HttpError(400, 'Bad finding');
    try {
      const card = await createFindingCard(Number(id), Number(index));
      if (card.created) audit(user, 'findings.card', `${card.key} from run ${id} finding ${index}`);
      return card;
    } catch (err) {
      throw new HttpError(400, (err as Error).message);
    }
  });
}
