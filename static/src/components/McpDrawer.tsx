import React, { useEffect, useState } from 'react';
import { Play, Terminal, X } from 'lucide-react';
import type { GameDayExperimentSnapshot } from '@engine/types';

interface McpDrawerProps {
  open: boolean;
  experiment: GameDayExperimentSnapshot;
  onClose: () => void;
  onExecuteJsonRpc: (payload: string) => Promise<unknown>;
}

export const McpDrawer: React.FC<McpDrawerProps> = ({
  open,
  experiment,
  onClose,
  onExecuteJsonRpc
}) => {
  const buildPreset = (preset: 'init' | 'list' | 'eval' | 'blast' | 'clear'): string => {
    if (preset === 'init') {
      return JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }, null, 2);
    }
    if (preset === 'list') {
      return JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }, null, 2);
    }
    if (preset === 'blast') {
      return JSON.stringify(
        {
          jsonrpc: '2.0',
          id: 3,
          method: 'tools/call',
          params: {
            name: 'simulate_blast_radius',
            arguments: {
              experimentOrIssueKey: experiment.jiraIssueKey,
              canaryTrafficPct: 5,
              faultType: experiment.faultType
            }
          }
        },
        null,
        2
      );
    }
    if (preset === 'clear') {
      return JSON.stringify(
        {
          jsonrpc: '2.0',
          id: 4,
          method: 'tools/call',
          params: {
            name: 'issue_gameday_clearance',
            arguments: {
              experimentOrIssueKey: experiment.jiraIssueKey,
              sreLeadId: 'acct-sre-elena',
              sreLeadName: 'Elena Rostova',
              serviceOwnerId: 'acct-owner-kenji',
              serviceOwnerName: 'Kenji Takahashi',
              clearanceRemarks: 'Verified 5% canary cap, armed tripwire, and 12s kill-switch drill.'
            }
          }
        },
        null,
        2
      );
    }
    return JSON.stringify(
      {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'evaluate_gameday_gate',
          arguments: {
            experimentOrIssueKey: experiment.jiraIssueKey
          }
        }
      },
      null,
      2
    );
  };

  const [requestText, setRequestText] = useState<string>(() => buildPreset('eval'));
  const [responseText, setResponseText] = useState<string>(
    '// Select a Rovo MCP JSON-RPC 2.0 preset and run it against the Forge MCP handler'
  );
  const [running, setRunning] = useState(false);

  useEffect(() => {
    setRequestText(buildPreset('eval'));
  }, [experiment.jiraIssueKey, experiment.faultType]);

  if (!open) return null;

  const handleRun = async () => {
    setRunning(true);
    try {
      const resp = await onExecuteJsonRpc(requestText);
      setResponseText(JSON.stringify(resp, null, 2));
    } catch (err) {
      setResponseText(JSON.stringify({ error: String(err) }, null, 2));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="drawer-backdrop" role="dialog" aria-modal="true" aria-label="Rovo MCP JSON-RPC Tool Drawer">
      <div className="drawer-panel">
        <div className="drawer-header">
          <div className="brand-group">
            <Terminal size={16} strokeWidth={1.6} color="#1D4ED8" />
            <div>
              <h2 className="panel-title">Rovo MCP JSON-RPC 2.0 server</h2>
              <p className="panel-caption">
                Forge <span className="mono">rovo:mcp</span> + <span className="mono">webtrigger</span> live protocol console
              </p>
            </div>
          </div>
          <button type="button" className="btn btn-compact" onClick={onClose} aria-label="Close MCP drawer">
            <X size={15} strokeWidth={1.6} />
            Close
          </button>
        </div>

        <div className="drawer-body">
          <div className="field">
            <label>Protocol presets</label>
            <div className="preset-row">
              <button
                type="button"
                className="btn btn-compact"
                onClick={() => setRequestText(buildPreset('init'))}
              >
                initialize
              </button>
              <button
                type="button"
                className="btn btn-compact"
                onClick={() => setRequestText(buildPreset('list'))}
              >
                tools/list
              </button>
              <button
                type="button"
                className="btn btn-compact"
                onClick={() => setRequestText(buildPreset('eval'))}
                data-testid="mcp-preset-eval"
              >
                evaluate_gameday_gate
              </button>
              <button
                type="button"
                className="btn btn-compact"
                onClick={() => setRequestText(buildPreset('blast'))}
                data-testid="mcp-preset-blast"
              >
                simulate_blast_radius
              </button>
              <button
                type="button"
                className="btn btn-compact"
                onClick={() => setRequestText(buildPreset('clear'))}
                data-testid="mcp-preset-clear"
              >
                issue_gameday_clearance
              </button>
            </div>
          </div>

          <div className="field">
            <label htmlFor="mcp-json-input">JSON-RPC 2.0 request payload</label>
            <textarea
              id="mcp-json-input"
              className="mono"
              rows={10}
              value={requestText}
              onChange={(e) => setRequestText(e.target.value)}
            />
          </div>

          <div>
            <button
              type="button"
              className="btn btn-primary"
              disabled={running}
              onClick={handleRun}
              data-testid="mcp-execute-btn"
            >
              <Play size={14} strokeWidth={1.6} />
              {running ? 'Executing tool...' : 'Send JSON-RPC request'}
            </button>
          </div>

          <div className="field">
            <label>JSON-RPC 2.0 response</label>
            <pre className="json-pre" data-testid="mcp-response-pre">
              {responseText}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
