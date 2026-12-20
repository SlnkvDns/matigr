import { useEffect, useState } from 'react';
import { createHttpClient } from '../../shared/api/http';
import { readLabels } from './standings';
import type { TournamentLabels } from './standings';

export function useStandingsLabels(tournament: string) {
  const [standings, setStandings] = useState<TournamentLabels>();
  useEffect(() => {
    if (!tournament) return;
    const request = new AbortController();
    void createHttpClient('/api/v1/results').get<unknown>(`/tournaments/${encodeURIComponent(tournament)}/labels`, { signal: request.signal })
      .then(({ data }) => { if (!request.signal.aborted) setStandings(readLabels(data, tournament)); })
      .catch(() => { /* Display names are optional. Review actions use the owning API. */ });
    return () => request.abort();
  }, [tournament]);
  return standings?.tournamentId === tournament ? standings : undefined;
}
