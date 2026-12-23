import type { Proposal, ProposalInput, Provider } from './agent.ts';
import type { Db } from './db.ts';
import type { Page } from './enrich/fetch-site.ts';
import type { Service } from './key-test.ts';
import { fail } from './http.ts';
import type { Whatsapp } from './whatsapp/routes.ts';

export interface Extra { category?: string; photo?: string; claimed?: boolean; photos?: number; hours?: boolean }
export interface Signals { mobile: boolean; https: boolean; pixel: boolean | null; analytics: boolean | null; whatsapp: boolean }
export interface SeoReport {
  page: { title: string; description: string; h1: string[]; h2: string[] } | null;
  speed: {
    performance: number; seo: number; loading: string; screenshot?: string;
    /** Milliseconds, a score of movement and bytes; null when Google did not measure them. */
    lcp?: number | null; cls?: number | null; bytes?: number | null;
    heavy?: { url: string; bytes: number }[]; film?: { at: number; data: string }[];
  } | null;
}
export interface RawBusiness { name: string; address?: string; rating?: number; votes?: number; phone?: string; website?: string; extra?: Extra }
export interface Place { lat: number; lon: number; label: string }
export interface EnrichResult { status: 'ok' | 'failed'; whatsapp?: string; email?: string; instagram?: string; phone?: string; signals?: Signals }

export interface Deps {
  db: Db;
  env: { PUBLIC_URL: string; ADMIN_EMAIL?: string; localUser?: string };
  now: () => number;
  sendEmail: (to: string, code: string) => Promise<void>;
  geocode: (region: string) => Promise<Place | null>;
  searchMaps: (segment: string, place: Place) => Promise<{ items: RawBusiness[]; costUsd: number }>;
  enrich: (website: string) => Promise<EnrichResult>;
  /** Searching with the student's own key, and the secret that keeps those keys. */
  searchSerper?: (key: string, segment: string, place: Place) => Promise<RawBusiness[]>;
  secretKey?: string;
  seo?: (website: string) => Promise<SeoReport>;
  /** The agent: reads a company's page and writes a first message. */
  readSite?: (website: string) => Promise<Page>;
  writeProposal?: (input: ProposalInput, prefer?: Provider) => Promise<Proposal>;
  /** For the X-ray's public sources (BrasilAPI, registro.br, Instagram); the global fetch when absent. */
  lookup?: typeof fetch;
  testKey?: (service: Service) => Promise<unknown>;
  /** A picture of the Google result page for one search, and who is at its top. */
  serpPrint?: (keyword: string, place: Place) => Promise<import('./search/serp.ts').SerpPrint>;
  /** Absent when WA_SECRET is not set: the feature is then off. */
  whatsapp?: Whatsapp;
}

export interface Context { req: Request; url: URL; deps: Deps }
export type Route = (context: Context) => Promise<Response | null>;

export function createApp(deps: Deps, routes: Route[] = []): (req: Request) => Promise<Response> {
  return async (req) => {
    const url = new URL(req.url);
    // A browser always sends Origin on cross-site writes; refuse anything that is not us.
    const origin = req.headers.get('origin');
    if (req.method !== 'GET' && origin && origin !== new URL(deps.env.PUBLIC_URL).origin) return fail(403, 'Origem não permitida.');
    try {
      for (const route of routes) {
        const response = await route({ req, url, deps });
        if (response) return response;
      }
      return fail(404, 'Não encontrado.');
    } catch (error) {
      console.error(error);
      return fail(500, 'O Saqueador tropeçou. Tente de novo.');
    }
  };
}
