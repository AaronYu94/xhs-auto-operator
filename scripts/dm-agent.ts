/** Standalone: deliberately does not load the application's environment/secrets. */
import { startDmAgent } from '../src/providers/xhs/dm-agent.ts';
const required = (key: string): string => {
  const value = process.env[key];
  if (!value) throw new Error(`Missing ${key}`);
  return value;
};
await startDmAgent({
  socketPath: required('XHS_DM_AGENT_SOCKET'),
  dataDir: required('XHS_MCP_DATA_DIR'),
  allowedInstances: required('XHS_DM_AGENT_INSTANCES').split(',').map(value => value.trim()),
  sendHelperPath: required('XHS_DM_AGENT_SEND_HELPER'),
  readHelperPath: required('XHS_DM_AGENT_READ_HELPER'),
});
