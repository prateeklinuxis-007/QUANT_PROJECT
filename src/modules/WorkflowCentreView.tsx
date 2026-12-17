import { Download, Play } from 'lucide-react';
import React, { useEffect, useState } from 'react';
import { apiGet, apiPost } from '../api';
import { TerminalPanel } from '../components/TerminalPanel';

interface WorkflowCentreViewProps {
  onPipelineFinished: () => void;
  userRole?: 'admin' | 'user';
}

export const WorkflowCentreView: React.FC<WorkflowCentreViewProps> = ({
  onPipelineFinished,
  userRole = 'user',
}) => {
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [mcpTool, setMcpTool] = useState('get_stock_liquidity_summary');
  const [mcpSymbol, setMcpSymbol] = useState('RELIANCE');
  const [mcpResult, setMcpResult] = useState<any>(null);

  const load = () => {
    setError(null);
    apiGet('/api/workflows')
      .then(setData)
      .catch((err: any) => setError(err?.message ?? 'Failed to load workflow logs'));
  };

  useEffect(() => {
    load();
  }, []);

  const runPipeline = async (fetchMarketData: boolean) => {
    setRunning(true);
    setError(null);
    try {
      await apiPost('/api/workflows/run', { triggerType: 'manual', fetchMarketData });
      load();
      onPipelineFinished();
    } catch (err: any) {
      setError(err?.message ?? 'Workflow execution failed');
    } finally {
      setRunning(false);
    }
  };

  const testMcp = async () => {
    try {
      setError(null);
      const res = await apiPost('/api/mcp/call', { name: mcpTool, arguments: { symbol: mcpSymbol } });
      setMcpResult(res);
    } catch (err: any) {
      setError(err?.message ?? 'MCP tool call failed');
    }
  };

  const downloadN8n = () => {
    if (!data?.n8nBlueprint) return;
    const blob = new Blob([JSON.stringify(data.n8nBlueprint, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'slit_n8n_daily_workflow.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  if (error && !data) {
    return (
      <div className="p-4 border border-red-800/60 bg-red-950/30 rounded-lg text-xs text-red-200 flex items-center justify-between gap-3">
        <span>Unable to load workflows: {error}</span>
        <button onClick={load} className="px-3 py-1.5 bg-red-900/50 hover:bg-red-800/60 border border-red-700/60 rounded text-xs whitespace-nowrap">
          Retry
        </button>
      </div>
    );
  }

  if (!data) {
    return <div className="p-4 text-xs text-slate-400">Loading workflow centre...</div>;
  }

  return (
    <div className="p-3 space-y-3">
      {error && (
        <div className="p-3 border border-red-800/60 bg-red-950/30 rounded-lg text-xs text-red-200 flex items-center justify-between">
          <span>{error}</span>
          <button onClick={() => setError(null)} className="underline text-xs">Dismiss</button>
        </div>
      )}
      <div className="bg-[#101622] border border-[#1e293b] px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div>
          <span className="font-semibold text-slate-100">Multi-Role Quantitative Pipeline (n8n + MCP)</span>
          <span className="text-slate-400 ml-2">5 coordinated pipeline stages executing deterministic market tools</span>
        </div>
        <div className="flex items-center gap-2">
          {userRole === 'admin' ? (
            <button
              onClick={() => runPipeline(false)}
              disabled={running}
              className="flex items-center gap-1 px-3 py-1.5 bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white rounded-sm"
            >
              <Play className="w-3.5 h-3.5" />
              {running ? 'Running Pipeline...' : 'Run Full Agent Pipeline (Local Data)'}
            </button>
          ) : (
            <span className="text-[11px] text-slate-400 px-2 py-1 border border-[#1e293b]">
              Pipeline triggers restricted to Admin
            </span>
          )}
          <button
            onClick={downloadN8n}
            className="flex items-center gap-1 px-3 py-1.5 border border-[#1e293b] hover:border-teal-500 text-slate-200 rounded-sm"
          >
            <Download className="w-3.5 h-3.5" />
            Export n8n JSON
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <TerminalPanel title="Agent Execution Timeline & Run Logs" subtitle="Chronological log of 5-role pipeline runs">
          <div className="space-y-3 max-h-[420px] overflow-y-auto">
            {data.logs.map((log: any) => (
              <div key={log.id} className="border border-[#1e293b] bg-[#090d16] p-3 text-xs space-y-2">
                <div className="flex justify-between font-mono text-[11px]">
                  <span className="text-teal-300 font-semibold">{log.workflowName} ({log.triggerType})</span>
                  <span className={log.status === 'completed' ? 'text-emerald-400' : 'text-red-400'}>
                    {log.status.toUpperCase()}
                  </span>
                </div>
                <div className="text-[11px] text-slate-400 font-mono">{log.startedAt}</div>
                <div className="space-y-1.5">
                  {log.steps.map((st: any, idx: number) => (
                    <div key={idx} className="border-t border-[#1e293b]/60 pt-1.5">
                      <div className="flex justify-between text-[11px]">
                        <span className="font-semibold text-slate-200">{st.role}</span>
                        <span className="font-mono text-slate-400">{st.durationMs}ms · {st.status}</span>
                      </div>
                      <div className="text-[11px] text-slate-400">{st.outputSummary}</div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </TerminalPanel>

        <TerminalPanel title="MCP Tool Interface & Live Deterministic Tester" subtitle="JSON-RPC / HTTP MCP tool manifest exposed at /api/mcp/call">
          <div className="space-y-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <select value={mcpTool} onChange={(e) => setMcpTool(e.target.value)} className="bg-[#090d16] border border-[#1e293b] px-2 py-1.5 font-mono text-slate-200 flex-1">
                {data.mcpManifest.tools.map((t: any) => (
                  <option key={t.name} value={t.name}>{t.name}</option>
                ))}
              </select>
              <input
                type="text"
                value={mcpSymbol}
                onChange={(e) => setMcpSymbol(e.target.value.toUpperCase())}
                className="bg-[#090d16] border border-[#1e293b] px-2 py-1.5 font-mono text-slate-200 w-28"
              />
              <button onClick={testMcp} className="px-3 py-1.5 bg-sky-600 hover:bg-sky-500 text-white rounded-sm">
                Invoke MCP Tool
              </button>
            </div>
            {mcpResult && (
              <pre className="bg-[#090d16] border border-[#1e293b] p-2.5 text-[11px] font-mono text-teal-200 max-h-[280px] overflow-auto">
                {JSON.stringify(mcpResult, null, 2)}
              </pre>
            )}
          </div>
        </TerminalPanel>
      </div>
    </div>
  );
};
