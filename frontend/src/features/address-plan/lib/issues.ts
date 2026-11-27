import type { PlanIssue } from '../api/address-plan';

/** Issues grouped by the id they are about: a device, a guest or a network. */
export function issuesById(issues: readonly PlanIssue[]): Map<string, PlanIssue[]> {
  const byId = new Map<string, PlanIssue[]>();
  for (const issue of issues) {
    const list = byId.get(issue.node_id);
    if (list) list.push(issue);
    else byId.set(issue.node_id, [issue]);
  }
  return byId;
}
