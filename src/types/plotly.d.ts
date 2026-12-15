declare module 'plotly.js-dist-min' {
  const Plotly: {
    react: (
      root: HTMLElement,
      data: any[],
      layout?: Record<string, any>,
      config?: Record<string, any>
    ) => Promise<void>;
    purge: (root: HTMLElement) => void;
    Plots: {
      resize: (root: HTMLElement) => void;
    };
    downloadImage: (
      root: HTMLElement,
      opts: { format: string; width: number; height: number; filename: string }
    ) => Promise<string>;
  };
  export default Plotly;
}
