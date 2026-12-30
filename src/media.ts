import type { CollectionEntry } from 'astro:content';

export type Tool = CollectionEntry<'tools'>;

export function screenshotUrl(tool: Tool, index = 0, annotated = true) {
  const folder = tool.data.group === 'indicator' ? 'charts' : 'userscripts';
  const { file } = tool.data.screenshots[index];
  return `/media/${folder}/${file}${annotated ? '-annotated' : ''}.webp`;
}

export function screenshotCredit(tool: Tool, index = 0) {
  if (tool.id === 'trade-nation-tweaks') return {text:'Fictional positions and market details'};
  if (tool.id === 'trade-nation-hotkeys' && index === 0) return {text:'Trade Nation CFD · Cropped chart'};
  if (tool.data.group === 'statistics') return {text:'Fictional transactions · Demo portfolio'};
  if (tool.data.group === 'broker') return {text:'Simulated chart and position · No order placed'};
  if (tool.id === 'tab-titles') return {text:'Chrome tab search · TradingView tabs'};
  return {text:'Historical example · Chart by TradingView', chart:true};
}

export function previewAttributes(tool: Tool, index = 0, annotated = true) {
  const example = tool.data.screenshots[index];
  return {
    'data-enlarge': screenshotUrl(tool, index, annotated),
    'data-tool-name': tool.data.name,
    'data-title': tool.data.name + ' · ' + example.label,
    'data-caption': example.description,
    'data-credit': screenshotCredit(tool, index).text,
    'data-guide': '/tools/' + tool.id + '/' + (tool.data.downloadAvailable ? '#setup' : '')
  };
}
