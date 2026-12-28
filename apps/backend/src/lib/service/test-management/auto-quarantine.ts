export interface AutoQuarantineInput {
  autoQuarantineEnabled: boolean;
  quarantined: boolean;
  /** Set when a user removed the quarantine; cleared once the score drops below the threshold. */
  quarantineFixedAt: string | null | undefined;
  score: number;
  threshold: number;
  /** `run`: the test just ran. `window`: scores were recomputed as the time window moved. */
  trigger: 'run' | 'window';
}

export type AutoQuarantineDecision = 'quarantine' | 'clear-fixed' | 'keep';

// A quarantine the user removed is not put back on the next run. It is only
// re-applied once the window has moved and the current score still requires it.
export function decideAutoQuarantine(input: AutoQuarantineInput): AutoQuarantineDecision {
  if (input.quarantined) return 'keep';

  const scoreRequiresQuarantine = input.score >= input.threshold;
  const removedByUser = Boolean(input.quarantineFixedAt);

  if (removedByUser && !scoreRequiresQuarantine) return 'clear-fixed';
  if (!input.autoQuarantineEnabled || !scoreRequiresQuarantine) return 'keep';
  if (removedByUser && input.trigger === 'run') return 'keep';
  if (!removedByUser && input.trigger === 'window') return 'keep';
  return 'quarantine';
}
