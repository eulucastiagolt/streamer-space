import type { APIRoute } from 'astro';
import { deliverDiagnosticPart } from '../../../lib/diagnostics-v3';

export const prerender = false;

export const POST: APIRoute = deliverDiagnosticPart;
