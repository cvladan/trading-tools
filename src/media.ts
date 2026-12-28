import type { CollectionEntry } from 'astro:content';

export type Tool = CollectionEntry<'tools'>;

export function screenshotUrl(tool: Tool, index = 0, annotated = true) {
  const folder = tool.data.group === 'indicator' ? 'charts' : 'userscripts';
  const { file } = tool.data.screenshots[index];
  return `/media/${folder}/${file}${annotated ? '-annotated' : ''}.webp`;
}
