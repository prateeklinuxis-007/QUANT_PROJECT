import { Send, Trash2 } from 'lucide-react';
import React, { useState } from 'react';
import { apiPost } from '../api';
import { TerminalPanel } from '../components/TerminalPanel';

interface AiAssistantViewProps {
  symbol: string;
  onUniverseChanged?: () => void;
}

interface ChatEntry {
  role: 'user' | 'assistant' | 'error';
  text: string;
  mode?: 'ai' | 'live_deterministic';
  toolsCalled?: Array<{ name: string; args: Record<string, any>; resultSummary: string }>;
}

export const AiAssistantView: React.FC<AiAssistantViewProps> = ({ symbol, onUniverseChanged }) => {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [messages, setMessages] = useState<ChatEntry[]>([
    {
      role: 'assistant',
      text: `Ready. Ask any quantitative research question about ${symbol}, any Indian NSE (.NS) company, or any Global stock (MSFT, GOOGL, AAPL, NVDA). Fetches live intraday quotes, runs OU/Heston/Jump-Diffusion calibrations, and auto-ingests missing equities into your local market database — even if AI quota is unavailable.`,
    },
  ]);

  const suggestedPrompts = [
    `Fetch the live intraday price & 5m bars for ${symbol} and summarize its liquidity risk.`,
    `Ingest MSFT and GOOGL, then compare their volatility and liquidity against TCS and INFY.`,
    `Run an Ornstein-Uhlenbeck empirical calibration and Merton Jump-Diffusion stress check for ${symbol}.`,
    `Compare the last 20 sessions with the previous 20 sessions for ${symbol}.`,
    `Pull latest Google News RSS headlines for ${symbol} and summarize catalysts.`,
    `Which ML model performed best on the out-of-sample chronological test split?`,
  ];

  const sendQuery = async (questionText?: string) => {
    const q = (questionText ?? input).trim();
    if (!q || loading) return;
    if (!questionText) setInput('');

    const historyPayload = messages
      .filter((m): m is { role: 'user' | 'assistant'; text: string } => m.role === 'user' || m.role === 'assistant')
      .slice(-8)
      .map((m) => ({ role: m.role, text: m.text }));

    setMessages((prev) => [...prev, { role: 'user', text: q }]);
    setLoading(true);
    try {
      const res = await apiPost('/api/assistant/query', {
        question: q,
        activeSymbol: symbol,
        history: historyPayload,
      });
      const extraNote = res.ingestedSymbols?.length
        ? `\n\n[Autonomous DB Update: Ingested & computed models for ${res.ingestedSymbols.join(', ')}]`
        : '';
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: `${res.answer}${extraNote}`, toolsCalled: res.toolsCalled, mode: res.mode },
      ]);
      if (res.ingestedSymbols?.length > 0) {
        onUniverseChanged?.();
      }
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
              AI Quantitative Research Assistant (Multi-Turn Memory + Live Global/NSE Tools)
            </h3>
            <p className="text-[11px] text-slate-400">
              Tool-grounded synthesis over live intraday quotes, global/NSE stocks &amp; stochastic engines (Focus: {symbol})
            </p>
          </div>
          <button
            onClick={() =>
              setMessages([
                {
                  role: 'assistant',
                  text: `Conversation reset. Active focus: ${symbol}. Ask about live intraday quotes, global or NSE stocks, or stochastic models.`,
                },
              ])
            }
            className="flex items-center gap-1 px-2 py-1 border border-[#1e293b] hover:border-slate-500 text-[10px] font-mono text-slate-400"
          >
            <Trash2 className="w-3 h-3" />
            Clear
          </button>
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
              <div className="text-[10px] font-mono text-slate-400 mb-1 flex items-center justify-between gap-2">
                <span>{m.role === 'user' ? 'RESEARCHER' : m.role === 'error' ? 'SYSTEM ERROR' : 'QUANT ASSISTANT'}</span>
                {m.mode === 'live_deterministic' && (
                  <span className="text-teal-300">LIVE DETERMINISTIC ENGINE</span>
                )}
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
              Executing live market &amp; stochastic tools and synthesizing response...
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
            placeholder={`Ask about ${symbol}, add MSFT/GOOGL, run OU calibration, or fetch live intraday price...`}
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
            <li>Retrieves real-time 5m quotes &amp; local market DB EOD data via backend tools.</li>
            <li>Preserves exact currencies (INR ₹ vs USD $) per exchange.</li>
            <li>Calibrates OU, Jump-Diffusion, and Heston models deterministically.</li>
            <li>Automatically falls back to live deterministic tools if AI quota is hit.</li>
            <li>Reports missing delivery/order-book fields transparently.</li>
          </ul>
        </TerminalPanel>
      </div>
    </div>
  );
};
