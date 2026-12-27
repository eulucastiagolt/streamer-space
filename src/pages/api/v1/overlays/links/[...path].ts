import type { APIRoute } from 'astro'
import { overlayApi } from '../../../../../lib/overlay-api.ts'
export const prerender = false
export const ALL: APIRoute = ({ request }) => overlayApi(request)
