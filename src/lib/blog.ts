import { getCollection } from 'astro:content';

export const blogUrl = `${import.meta.env.BASE_URL.replace(/\/$/, '')}/blog/`;

export async function getPublishedPosts() {
  const posts = await getCollection('blog', ({ data }) => !data.draft);
  return posts.sort((a, b) => b.data.publishedAt.getTime() - a.data.publishedAt.getTime() || a.id.localeCompare(b.id));
}
