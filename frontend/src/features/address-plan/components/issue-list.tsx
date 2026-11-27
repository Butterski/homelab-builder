import type { PlanIssue } from '../api/address-plan';

/** The conflicts and warnings of the address calculation, next to what they are about. */
export function IssueList({ issues }: { issues: readonly PlanIssue[] | undefined }) {
  if (!issues || issues.length === 0) return null;
  return (
    <ul className="space-y-0.5 text-xs">
      {issues.map((issue, index) => (
        <li
          key={`${index}-${issue.message}`}
          className={issue.level === 'error' ? 'text-destructive' : 'text-status-warn'}
        >
          {issue.message}
        </li>
      ))}
    </ul>
  );
}
