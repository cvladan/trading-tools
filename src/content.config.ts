import { defineCollection } from 'astro:content';
import { z } from 'astro/zod';
import { glob } from 'astro/loaders';
const tools = defineCollection({
  loader: glob({ pattern: '*.md', base: './src/content/tools' }),
  schema: z.object({
    title: z.string(), name: z.string(), group: z.enum(['indicator', 'tradingview', 'broker', 'statistics']),
    downloadAvailable: z.boolean().default(true),
    summary: z.string(), label: z.string(), order: z.number(), markets: z.array(z.string()),
    source: z.string(), licence: z.string(),
    illustration: z.string().min(1),
    screenshots: z.array(z.object({
      file: z.string().regex(/^[a-z0-9-]+$/),
      section: z.string().min(1).optional(),
      label: z.string().min(1),
      description: z.string().min(1),
    })).min(1),
    publication: z.string().optional(), install: z.array(z.string()), related: z.array(z.string()),
  }),
});
export const collections = { tools };
