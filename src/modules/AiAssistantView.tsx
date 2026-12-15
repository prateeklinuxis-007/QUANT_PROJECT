import { Send } from 'lucide-react';
import React, { useState } from 'react';
import { apiPost } from '../api';
import { TerminalPanel } from '../components/TerminalPanel';

interface AiAssistantViewProps {
  symbol: string;
}

interface ChatEntry {
  role: 'user' | 'assistant' | 'error';
  text: string;
  toolsCalled?: Array<{ name: string; args: Record<string, any>; resultSummary: string }>;
}

export const AiAssistantView: React.FC<AiAssistantViewProps> = ({ symbol }) => {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<ChatEntry[]>([
    {
      role: 'assistant',
      text: `Ready. Ask any quantitative research question about ${symbol} or the NSE universe. All metrics, GARCH fits, anomalies, and stress forecasts are retrieved from the SQLite quantitative store via deterministic tools.`,
    },
  ]);

  const suggestedPrompts = [
    `Why did ${symbol}'s liquidity score change recently?`,
    `Compare the last 20 sessions with the previous 20 sessions for ${symbol}.`,
    `Is GARCH(1,1) volatility increasing for ${symbol}, and what HMM regime is it in?`,
    `Discover and ingest TRENT.NS into SQLite, then analyze its GARCH volatility and liquidity score.`,
    `Pull latest Google News RSS headlines for ${symbol} and summarize liquidity risks.`,
    `Which ML model performed best on the out-of-sample chronological test split?`,
  ];

  const sendQuery = async (questionText?: string) => {
    const q = (questionText ?? input).trim();
    if (!q || loading) return;
    if (!questionText) setInput('');
    setMessages((prev) => [...prev, { role: 'user', text: q }]);
    setLoading(true);
    try {
      const res = await apiPost('/api/assistant/query', { question: q, activeSymbol: symbol });
      const extraNote = res.ingestedSymbols?.length
        ? `\n\n[Autonomous DB Update: Ingested & computed models for ${res.ingestedSymbols.join(', ')}]`
        : '';
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: `${res.answer}${extraNote}`, toolsCalled: res.toolsCalled },
      ]);
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        { role: 'error', text: `Assistant error: ${err.message}` },
      ]);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-3 grid grid-cols-1 lg:grid-cols-3 gap-3 h-[calc(100vh-120px)]">
      <div className="lg:col-span-2 flex flex-col bg-[#101622] border border-[#1e293b] min-h-[460px]">
        <div className="px-3 py-2 border-b border-[#1e293b] bg-[#0d131f] flex items-center justify-between">
          <div>
            <h3 className="text-xs font-semibold text-slate-100 font-display">
              AI Quantitative Research Assistant
            </h3>
            <p className="text-[11px] text-slate-400">
              Tool-grounded synthesis over stored NSE observations & deterministic calculations (Focus: {symbol})
            </p>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-3 space-y-3">
          {messages.map((m, idx) => (
            <div
              key={idx}
              className={`p-3 border text-xs leading-relaxed ${
                m.role === 'user'
                  ? 'bg-[#151d2e] border-[#334155] ml-8 text-slate-100'
                  : m.role === 'error'
                  ? 'bg-red-950/30 border-red-900/50 text-red-300'
                  : 'bg-[#090d16] border-[#1e293b] mr-4 text-slate-200'
              }`}
            >
              <div className="text-[10px] font-mono text-slate-400 mb-1">
                {m.role === 'user' ? 'RESEARCHER' : m.role === 'error' ? 'SYSTEM ERROR' : 'QUANT ASSISTANT'}
              </div>
              <div className="whitespace-pre-wrap">{m.text}</div>
              {m.toolsCalled && m.toolsCalled.length > 0 && (
                <div className="mt-2 pt-2 border-t border-[#1e293b] space-y-1">
                  <div className="text-[10px] font-mono text-teal-400">
                    Deterministic Backend Tools Executed ({m.toolsCalled.length}):
                  </div>
                  {m.toolsCalled.map((tc, tIdx) => (
                    <div key={tIdx} className="text-[10px] font-mono text-slate-400 bg-[#101622] px-2 py-1 border border-[#1e293b]">
                      <span className="text-sky-300">{tc.name}</span>({JSON.stringify(tc.args)}) &rarr; {tc.resultSummary}...
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
          {loading && (
            <div className="text-xs font-mono text-teal-300 px-2">
              Calling deterministic quantitative tools & synthesizing response...
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendQuery();
          }}
          className="p-2.5 border-t border-[#1e293b] flex items-center gap-2 bg-[#0d131f]"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={`Ask about ${symbol} liquidity, GARCH volatility, anomalies, or ML model performance...`}
            className="flex-1 bg-[#090d16] border border-[#1e293b] px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-teal-500"
          />
          <button
            type="submit"
            disabled={loading}
            className="flex items-center gap-1.5 px-4 py-2 bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-white text-xs font-medium rounded-sm"
          >
            <Send className="w-3.5 h-3.5" />
            Query
          </button>
        </form>
      </div>

      <div className="space-y-3">
        <TerminalPanel title="Suggested Research Queries" subtitle="Click to execute tool-grounded analysis">
          <div className="space-y-1.5">
            {suggestedPrompts.map((p) => (
              <button
                key={p}
                onClick={() => sendQuery(p)}
                disabled={loading}
                className="w-full text-left text-xs px-2.5 py-2 bg-[#090d16] hover:bg-[#151d2e] border border-[#1e293b] text-slate-300 hover:text-teal-300 transition-colors"
              >
                {p}
              </button>
            ))}
          </div>
        </TerminalPanel>

        <TerminalPanel title="Assistant Integrity Guardrails" subtitle="Controlled tool-execution policy">
          <ul className="text-[11px] text-slate-400 space-y-1.5 list-disc pl-4">
            <li>Retrieves stored SQLite observations & model diagnostics via backend tools.</li>
            <li>Explicitly separates observed OHLCV/Amihud data from GARCH, HMM, Monte Carlo, and ML estimates.</li>
            <li>Never alters historical records or model parameters.</li>
            <li>Reports missing delivery/order-book fields transparently.</li>
          </ul>
        </TerminalPanel>
      </div>
    </div>
  );
};
