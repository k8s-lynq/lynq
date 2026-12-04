import type { RenderedNode, RenderedObject } from '@/lib/lynq-engine';

export type RenderTarget = { namespace: string; node: string; resourceId?: string };
type RenderReason = 'TemplateRenderError' | 'DependencySkipped';

export type RenderIssue = {
  reason: RenderReason;
  target: RenderTarget;
  cause: string;
  raw: string;
  field?: string;
  dependency?: string;
};

export type RenderIssueGroup = {
  reason: RenderReason;
  cause: string;
  targets: RenderTarget[];
};

export function isRenderDegraded(node: RenderedNode) {
  return !!node.error || node.objects.some(({ error, skippedFor }) => !!error || !!skippedFor);
}

export function dependencySkippedMessage(id: string, dependency: string) {
  return `Resource '${id}' skipped because dependency '${dependency}' failed. Set skipOnDependencyFailure=false to create anyway.`;
}

function templateCause(raw: string) {
  const key = raw.match(/map has no entry for key ["']([^"']+)["']/)?.[1];
  const expression = raw.match(/at <([^>]+)>:/)?.[1];
  const field = [...raw.matchAll(/(?:nested field|for field) "([^"]+)"/g)].map((match) => match[1]).join('.');
  return {
    cause: key ? `Missing template value ${expression ?? key}` :
      /failed to parse|unexpected|unclosed/i.test(raw) ? 'Template syntax error' : 'Template could not render',
    field: field || undefined,
  };
}

export function nodeRenderIssues(node: RenderedNode): RenderIssue[] {
  const target = { namespace: node.namespace, node: node.name };
  const issues: RenderIssue[] = [];
  if (node.error) issues.push({ reason: 'TemplateRenderError', target, raw: node.error, ...templateCause(node.error) });
  for (const item of node.objects) {
    const resource = { ...target, resourceId: item.id };
    if (item.error) issues.push({ reason: 'TemplateRenderError', target: resource, raw: item.error, ...templateCause(item.error) });
    if (item.skippedFor) issues.push({ reason: 'DependencySkipped', target: resource, dependency: item.skippedFor,
      raw: dependencySkippedMessage(item.id, item.skippedFor), cause: `Dependency ${item.skippedFor} failed` });
  }
  return issues;
}

export function primaryRenderIssue(issues: RenderIssue[], item?: RenderedObject) {
  if (item) {
    const matches = issues.filter(({ target }) => target.resourceId === item.id);
    return matches.find(({ reason }) => reason === 'DependencySkipped') ?? matches[0];
  }
  return issues.find(({ reason }) => reason === 'TemplateRenderError') ?? issues[0];
}

export function groupRenderIssues(nodes: RenderedNode[]) {
  const groups = new Map<string, RenderIssueGroup>();
  for (const node of nodes) {
    for (const issue of nodeRenderIssues(node)) {
      const key = JSON.stringify([issue.reason, issue.target.resourceId, issue.field, issue.cause]);
      const previous = groups.get(key);
      if (previous) previous.targets.push(issue.target);
      else groups.set(key, { reason: issue.reason, cause: issue.cause, targets: [issue.target] });
    }
  }
  return [...groups.values()];
}
