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
      className={`bg-[#0f1623] border border-slate-800/90 rounded-lg flex flex-col overflow-hidden ${
        fullscreen ? 'fixed inset-3 z-50 shadow-2xl border-slate-700' : ''
      } ${className}`}
    >
      <div className="flex items-center justify-between gap-3 px-4 py-2.5 border-b border-slate-800/80 bg-[#0c121d] min-h-[40px]">
        <div className="flex items-center gap-2 min-w-0">
          {draggable && !fullscreen && (
            <span className="text-slate-500 hover:text-slate-300 cursor-grab shrink-0" title="Drag card to reorder">
              <Move className="w-3.5 h-3.5" />
            </span>
          )}
          <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 min-w-0">
            <h3 className="text-xs font-display font-semibold text-slate-100 truncate">
              {title}
            </h3>
            {subtitle && (
              <span className="hidden xl:inline text-[11px] text-slate-400 truncate">
                {subtitle}
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {rightControls}
          {onExportCsv && (
            <button
              onClick={onExportCsv}
              className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-teal-300 transition-colors"
              title="Export CSV"
            >
              <Download className="w-3.5 h-3.5" />
            </button>
          )}
          {onToggleSpan && !fullscreen && (
            <button
              onClick={onToggleSpan}
              className={`p-1 rounded hover:bg-slate-800 transition-colors ${spanWide ? 'text-teal-400' : 'text-slate-400 hover:text-slate-200'}`}
              title={spanWide ? 'Reset card width' : 'Expand card width'}
            >
              <Columns className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            onClick={() => setFullscreen((f) => !f)}
            className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-100 transition-colors"
            title={fullscreen ? 'Exit full-screen' : 'Full-screen'}
          >
            {fullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
          {!fullscreen && (
            <button
              onClick={() => setCollapsed((c) => !c)}
              className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-100 transition-colors"
              title={collapsed ? 'Expand' : 'Collapse'}
            >
              {collapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
            </button>
          )}
          {onRemove && !fullscreen && (
            <button
              onClick={onRemove}
              className="p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-red-400 transition-colors"
              title="Close card"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {!collapsed && (
        <div className={`${noPadding ? 'p-0' : 'p-3.5'} flex-1 overflow-auto`}>{children}</div>
      )}
    </div>
  );

  if (fullscreen) {
    return (
      <>
        <div className="fixed inset-0 bg-black/80 backdrop-blur-xs z-40" onClick={() => setFullscreen(false)} />
        {panelBody}
      </>
    );
  }
  return panelBody;
};
