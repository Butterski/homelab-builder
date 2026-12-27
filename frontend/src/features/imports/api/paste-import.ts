import { api } from '@/lib/api';

export type PasteFormat = 'nmap' | 'compose' | 'opnsense' | 'pfsense';

export type PasteImportRequest = { format: PasteFormat; text: string; host_id?: string };

export type PasteImportResult = {
  outcome: 'proposal' | 'nothing';
  proposal_id?: string;
  summary: string;
  notes: string[] | null;
};

/** Turns pasted scanner or config output into a proposal for the build. */
export function importPaste(buildId: string, body: PasteImportRequest): Promise<PasteImportResult> {
  return api.post<PasteImportResult>(`/api/builds/${buildId}/import-paste`, body);
}
