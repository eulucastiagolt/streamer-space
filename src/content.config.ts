import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

const blog = defineCollection({
  loader: glob({ base: './src/content/blog', pattern: '**/*.md' }),
  schema: z.object({
    title: z.string().trim().min(1),
    description: z.string().trim().min(1),
    cover: z.string().trim().min(1).optional(),
    audio: z.string().trim().min(1).optional(),
    publishedAt: z.coerce.date(),
    draft: z.boolean().default(false),
  }),
});

const teaste = defineCollection({
  loader: glob({ base: './src/content/teaste', pattern: '**/*.{md,mdx}' }),
  schema: z.object({
    title: z.string(),
  }),
});

export const collections = { blog, teaste };
