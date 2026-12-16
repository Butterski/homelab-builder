import { useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { History } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { chatApi, type ActivityEntry } from '@/features/assistant/api/chat';
import { useBuilds } from '@/features/builder/api/use-builds';
import { useApiTokens } from '../api/api-tokens';

/** What an event that is not a tool call was, in a few words. */
const EVENT_TEXT: Record<string, string> = {
  'proposal.created': 'Proposal made',
  'proposal.applied': 'Proposal applied',
  'proposal.auto_applied': 'Proposal applied automatically',
  'proposal.rejected': 'Proposal rejected',
  'proposal.conflict': 'Proposal no longer fit',
  'assistant.key_stored': 'Provider key stored',
  'assistant.key_deleted': 'Provider key deleted',
  'assistant.build_settings': 'Project assistant settings changed',
  'api_token.created': 'Access token created',
  'api_token.revoked': 'Access token revoked',
};

const PROPOSAL_SOURCES: Record<string, string> = { chat: 'Chat', mcp: 'MCP client', import: 'Import' };

/**
 * Who did it: the chat, the MCP client of a token, or the owner. A token is
 * named as it is listed now; a revoked one is no longer listed.
 */
function sourceOf(entry: ActivityEntry, tokenName: (id: string) => string | undefined): string {
  const { token_id: tokenId, source } = entry.payload;
  if (tokenId) return tokenName(tokenId) ?? 'A revoked token';
  if (entry.type === 'assistant.tool_call' || entry.type === 'proposal.auto_applied') return 'Chat';
  if (entry.type.startsWith('mcp.')) return 'MCP client';
  if (entry.type === 'proposal.created') {
    return typeof source === 'string' ? (PROPOSAL_SOURCES[source] ?? source) : '';
  }
  return 'You';
}

/** Settings card listing what assistants and MCP clients did with the account, newest first. */
export function AiActivityCard() {
  const { data, isLoading, isError } = useQuery({
    queryKey: ['assistant-activity'],
    queryFn: chatApi.activity,
  });
  const { data: tokens } = useApiTokens();
  const { data: builds } = useBuilds();

  const entries = data?.entries ?? [];
  const tokenName = (id: string) => tokens?.tokens.find(token => token.id === id)?.name;
  const projectName = (id: string | undefined) =>
    id ? (builds?.find(build => build.id === id)?.name ?? 'A deleted project') : '';

  return (
    <Card id="ai-activity">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <History className="size-4 text-primary" aria-hidden="true" />
          AI activity
        </CardTitle>
        <CardDescription>
          The proposals the assistant and your MCP clients made and what became of them, the
          calls that could change something, and changes to keys, tokens and project settings.
          Reads are not recorded. The last 100 entries.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading && <p className="text-sm text-muted-foreground">Loading activity…</p>}
        {isError && <p className="text-sm text-destructive">Could not load the activity.</p>}
        {data && entries.length === 0 && (
          <p className="app-empty-state px-4 py-5 text-sm text-muted-foreground">
            Nothing yet. What the assistant or an MCP client does shows up here.
          </p>
        )}
        {entries.length > 0 && (
          <div className="app-table-scroll">
            <table className="app-table">
              <thead>
                <tr>
                  <th scope="col">Time</th>
                  <th scope="col">Source</th>
                  <th scope="col">What</th>
                  <th scope="col">Project</th>
                  <th scope="col">Result</th>
                </tr>
              </thead>
              <tbody>
                {entries.map(entry => {
                  const { tool, ok, error, build_id: buildId } = entry.payload;
                  return (
                    <tr key={entry.id}>
                      <td className="is-figure">{format(new Date(entry.created_at), 'd MMM HH:mm:ss')}</td>
                      <td>{sourceOf(entry, tokenName)}</td>
                      <td className={tool ? 'is-figure' : undefined}>
                        {tool ?? EVENT_TEXT[entry.type] ?? entry.type}
                      </td>
                      <td>{projectName(buildId)}</td>
                      <td>
                        {ok === false ? (
                          <span className="text-destructive">{error || 'Failed'}</span>
                        ) : ok === true ? (
                          <span className="text-status-ok">ok</span>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
