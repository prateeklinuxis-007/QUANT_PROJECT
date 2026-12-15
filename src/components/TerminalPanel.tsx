import { ChevronDown, ChevronUp, Columns, Download, Maximize2, Minimize2, Move, X } from 'lucide-react';
import React, { useState } from 'react';

interface TerminalPanelProps {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  rightControls?: React.ReactNode;
  onExportCsv?: () => void;
  onRemove?: () => void;
  onToggleSpan?: () => void;
  spanWide?: boolean;
  defaultCollapsed?: boolean;
  draggable?: boolean;
  onDragStart?: () => void;
  onDragOver?: (e: React.DragEvent) => void;
  onDrop?: () => void;
  className?: string;
  noPadding?: boolean;
}

export const TerminalPanel: React.FC<TerminalPanelProps> = ({
  title,
  subtitle,
  children,
  rightControls,
  onExportCsv,
  onRemove,
  onToggleSpan,
  spanWide = false,
  defaultCollapsed = false,
  draggable = false,
  onDragStart,
  onDragOver,
  onDrop,
  className = '',
  noPadding = false,
}) => {
  const [collapsed, setCollapsed] = useState(defaultCollapsed);
  const [fullscreen, setFullscreen] = useState(false);

  const panelBody = (
    <div
      draggable={draggable && !fullscreen}
      onDragStart={onDragStart}
      onDragOver={onDragOver}
      onDrop={onDrop}
      className={`bg-[#080c12] border border-[#162231] flex flex-col ${
        fullscreen ? 'fixed inset-2 z-50 shadow-2xl border-[#253a54]' : ''
      } ${className}`}
    >
      <div className="flex items-center justify-between gap-2 px-2.5 py-1 border-b border-[#162231] bg-[#060a0f] min-h-[28px]">
        <div className="flex items-center gap-1.5 min-w-0">
          {draggable && !fullscreen && (
            <span className="text-slate-600 hover:text-slate-400 cursor-grab shrink-0" title="Drag panel to reorder">
              <Move className="w-3 h-3" />
            </span>
          )}
          <span className="text-[11px] font-mono text-amber-500/80 select-none shrink-0">::</span>
          <div className="flex items-baseline gap-2 min-w-0">
            <h3 className="text-[11px] font-mono font-semibold uppercase tracking-wider text-slate-200 truncate">
              {title}
            </h3>
            {subtitle && (
              <span className="hidden xl:inline text-[10px] font-mono text-slate-500 truncate">
                {subtitle}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {rightControls}
          {onExportCsv && (
            <button
              onClick={onExportCsv}
              className="p-0.5 text-slate-500 hover:text-teal-300 transition-colors"
              title="Export CSV"
            >
              <Download className="w-3 h-3" />
            </button>
          )}
          {onToggleSpan && !fullscreen && (
            <button
              onClick={onToggleSpan}
              className={`p-0.5 transition-colors ${spanWide ? 'text-amber-400' : 'text-slate-500 hover:text-slate-200'}`}
              title={spanWide ? 'Reset panel width' : 'Expand panel width (2x)'}
            >
              <Columns className="w-3 h-3" />
            </button>
          )}
          <button
            onClick={() => setFullscreen((f) => !f)}
            className="p-0.5 text-slate-500 hover:text-slate-100 transition-colors"
            title={fullscreen ? 'Exit full-screen' : 'Full-screen'}
          >
            {fullscreen ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
          </button>
          {!fullscreen && (
            <button
              onClick={() => setCollapsed((c) => !c)}
              className="p-0.5 text-slate-500 hover:text-slate-100 transition-colors"
              title={collapsed ? 'Expand' : 'Collapse'}
            >
              {collapsed ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
            </button>
          )}
          {onRemove && !fullscreen && (
            <button
              onClick={onRemove}
              className="p-0.5 text-slate-500 hover:text-red-400 transition-colors"
              title="Close panel"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {!collapsed && (
        <div className={`${noPadding ? 'p-0' : 'p-2'} flex-1 overflow-auto`}>{children}</div>
      )}
    </div>
  );

  if (fullscreen) {
    return (
      <>
        <div className="fixed inset-0 bg-black/85 z-40" onClick={() => setFullscreen(false)} />
        {panelBody}
      </>
    );
  }
  return panelBody;
};
