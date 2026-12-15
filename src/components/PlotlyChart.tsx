import Plotly from 'plotly.js-dist-min';
import React, { useEffect, useRef } from 'react';

interface PlotlyChartProps {
  data: any[];
  layout?: Record<string, any>;
  height?: number;
  className?: string;
  exportFilename?: string;
  onClickPoint?: (point: any) => void;
}

export const PlotlyChart: React.FC<PlotlyChartProps> = ({
  data,
  layout = {},
  height = 280,
  className = '',
  onClickPoint,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const el = containerRef.current as any;
    if (!el) return;

    const mergedLayout: Record<string, any> = {
      paper_bgcolor: 'rgba(8, 12, 18, 0)',
      plot_bgcolor: 'rgba(4, 7, 12, 0.72)',
      font: {
        family: "'JetBrains Mono', monospace",
        size: 10,
        color: '#8da2bc',
      },
      margin: { l: 44, r: 14, t: 18, b: 30 },
      autosize: true,
      xaxis: {
        gridcolor: '#111b27',
        zerolinecolor: '#1f3045',
        tickfont: { size: 9, color: '#7d93ad' },
        ...(layout.xaxis ?? {}),
      },
      yaxis: {
        gridcolor: '#111b27',
        zerolinecolor: '#1f3045',
        tickfont: { size: 9, color: '#7d93ad' },
        ...(layout.yaxis ?? {}),
      },
      legend: {
        orientation: 'h',
        y: 1.11,
        x: 0,
        font: { size: 9, color: '#cbd5e1' },
        bgcolor: 'rgba(0,0,0,0)',
        ...(layout.legend ?? {}),
      },
      hoverlabel: {
        bgcolor: '#060a0f',
        bordercolor: '#263a52',
        font: { family: "'JetBrains Mono', monospace", size: 10, color: '#f1f5f9' },
      },
      ...layout,
    };

    if (layout.xaxis) {
      mergedLayout.xaxis = {
        gridcolor: '#111b27',
        zerolinecolor: '#1f3045',
        tickfont: { size: 9, color: '#7d93ad' },
        ...layout.xaxis,
      };
    }
    if (layout.yaxis) {
      mergedLayout.yaxis = {
        gridcolor: '#111b27',
        zerolinecolor: '#1f3045',
        tickfont: { size: 9, color: '#7d93ad' },
        ...layout.yaxis,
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
  }, [data, layout, onClickPoint]);

  useEffect(() => {
    const el = containerRef.current;
    return () => {
      if (el) Plotly.purge(el);
    };
  }, []);

  return (
    <div
      ref={containerRef}
      style={{ height: `${height}px`, width: '100%' }}
      className={className}
    />
  );
};
