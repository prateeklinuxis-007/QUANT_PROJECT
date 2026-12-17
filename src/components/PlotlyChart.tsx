import Plotly from 'plotly.js-dist-min';
import React, { useEffect, useMemo, useRef } from 'react';

interface PlotlyChartProps {
  data: any[];
  layout?: Record<string, any>;
  height?: number;
  className?: string;
  exportFilename?: string;
  emptyMessage?: string;
  onClickPoint?: (point: any) => void;
}

function hasRenderablePoints(traces: any[]): boolean {
  if (!Array.isArray(traces) || traces.length === 0) return false;
  return traces.some((t) => {
    if (!t || typeof t !== 'object') return false;
    if (Array.isArray(t.z) && t.z.length > 0) return true;
    if (Array.isArray(t.values) && t.values.length > 0) return true;
    if (Array.isArray(t.close) && t.close.some((v: any) => v != null)) return true;
    if (Array.isArray(t.y) && t.y.some((v: any) => v != null)) return true;
    if (Array.isArray(t.x) && t.x.length > 0) return true;
    return false;
  });
}

export const PlotlyChart: React.FC<PlotlyChartProps> = ({
  data,
  layout = {},
  height = 280,
  className = '',
  emptyMessage = 'No chart observations available for the selected range.',
  onClickPoint,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const renderable = useMemo(() => hasRenderablePoints(data), [data]);

  useEffect(() => {
    const el = containerRef.current as any;
    if (!el || !renderable) return;

    const baseAxis = {
      gridcolor: 'rgba(148, 163, 184, 0.08)',
      zerolinecolor: 'rgba(148, 163, 184, 0.16)',
      tickfont: { size: 11, color: '#94a3b8' },
      titlefont: { size: 11, color: '#94a3b8' },
      automargin: true,
    };

    const mergedLayout: Record<string, any> = {
      paper_bgcolor: 'rgba(0, 0, 0, 0)',
      plot_bgcolor: 'rgba(15, 23, 42, 0.35)',
      font: {
        family: "'DM Sans', 'JetBrains Mono', sans-serif",
        size: 11,
        color: '#94a3b8',
      },
      margin: { l: 52, r: 18, t: 24, b: 36 },
      autosize: true,
      legend: {
        orientation: 'h',
        y: 1.12,
        x: 0,
        font: { size: 11, color: '#cbd5e1' },
        bgcolor: 'rgba(0,0,0,0)',
        ...(layout.legend ?? {}),
      },
      hoverlabel: {
        bgcolor: '#0f172a',
        bordercolor: '#334155',
        font: { family: "'JetBrains Mono', monospace", size: 11, color: '#f8fafc' },
      },
      ...layout,
      xaxis: {
        ...baseAxis,
        ...(layout.xaxis ?? {}),
      },
      yaxis: {
        ...baseAxis,
        autorange: layout.yaxis?.range ? false : true,
        ...(layout.yaxis ?? {}),
      },
    };

    if (layout.yaxis2) {
      mergedLayout.yaxis2 = {
        ...baseAxis,
        ...(layout.yaxis2 ?? {}),
      };
    }

    Plotly.react(el, data, mergedLayout, {
      responsive: true,
      displaylogo: false,
      modeBarButtonsToRemove: ['lasso2d', 'select2d', 'autoScale2d'],
    });

    if (onClickPoint && typeof el.on === 'function') {
      el.removeAllListeners?.('plotly_click');
      el.on('plotly_click', (evt: any) => {
        if (evt?.points?.[0]) onClickPoint(evt.points[0]);
      });
    }

    const ro = new ResizeObserver(() => {
      if (el) Plotly.Plots.resize(el);
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
    };
  }, [data, layout, onClickPoint, renderable]);

  useEffect(() => {
    const el = containerRef.current;
    return () => {
      if (el) Plotly.purge(el);
    };
  }, []);

  if (!renderable) {
    return (
      <div
        style={{ height: `${height}px`, width: '100%' }}
        className={`flex items-center justify-center rounded-lg border border-dashed border-slate-800 bg-slate-950/40 px-4 text-center text-xs text-slate-400 ${className}`}
      >
        {emptyMessage}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      style={{ height: `${height}px`, width: '100%' }}
      className={className}
    />
  );
};
