import type { SessionContext } from '@/jarvis/types';
import type { Dot } from '../types/types';

export function terminalToDot(terminalId: string, context?: SessionContext): Dot {
  const cli = context?.cliName || 'Terminal';
  const name = context?.terminalName || `Terminal ${terminalId.slice(0, 6)}`;
  const spaceId = context?.workspaceId || 'default';

  return {
    id: `jarvis-${terminalId}`,
    spaceId,
    spaceIds: [spaceId],
    name: `Jarvis · ${cli}`,
    instructions: `Autonomous developer agent assigned to ${name} running ${cli}.`,
    researchAllowed: true,
    memoryAllowed: true,
    createdAt: context?.sessionStartTimestamp || Date.now(),
  };
}
