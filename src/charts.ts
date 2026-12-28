export interface Chart {
  file: string;
  label: string;
  description: string;
}

export const charts: Record<string, Chart[]> = {
  info: [{
    file: 'info',
    label: 'Apple · 1D',
    description: 'SVKO Info pairs the Trade Nation AAPL CFD with NASDAQ:AAPL. The table shows Apple’s next earnings date and the number of days left.'
  }],
  'symbol-mapper': [{
    file: 'symbol-mapper',
    label: 'Nvidia · 15 min',
    description: 'Map appears in the legend. It passes the Nasdaq ticker NVDA to connected indicators without drawing any lines on the NVDA.EX chart.'
  }],
  'real-volume': [
    {
      file: 'real-volume',
      label: 'Nvidia · 5 min',
      description: 'The columns show NASDAQ:NVDA volume. Real VWAP uses that volume to weight the price of the NVDA.EX CFD.'
    },
    {
      file: 'real-volume-index',
      label: 'USTEC · 5 min',
      description: 'The columns combine MNQ, NQ and QQQ volumes as an activity proxy. Real VWAP uses this proxy to weight the USTEC CFD price.'
    }
  ],
  'cfd-levels': [
    {
      file: 'cfd-levels',
      label: 'USTEC · 5 min',
      description: 'The white line marks the 0% basis at 28,000.5. The label beside the last candle puts the USTEC CFD 0.86% below that level.'
    },
    {
      file: 'cfd-levels-stock',
      label: 'Apple · 15 min',
      description: 'On Apple’s Nasdaq chart, the previous close of 342.43 sets the 0% level. The last candle sits just below the +1% line.'
    }
  ]
};

export function chartUrl(chart: Chart, annotated = true) {
  return `/media/charts/${chart.file}${annotated ? '-annotated' : ''}.webp`;
}
