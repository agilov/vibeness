import { testAgentSession } from '@vibeness/testkit/session-scenarios';
import { AcpSessionManager } from './acp-session.ts';

testAgentSession('Vibeness', (cwd, restore) => new AcpSessionManager(cwd, 'agy', undefined, restore));
