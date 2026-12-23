import Anthropic from '@anthropic-ai/sdk';
import OpenAI from 'openai';
import { AGENT_MODEL, OPENAI_MODEL } from './agent.ts';
import { sendVia } from './mailer.ts';

export type Service = 'ia' | 'openai' | 'dataforseo' | 'google' | 'brevo' | 'sendgrid';
type Vars = Record<string, string | undefined>;

/** One cheap real call per service, so a wrong key shows up in the panel and not in front of a student. */
export function keyTester(vars: Vars, adminEmail: string) {
  const tests: Record<Service, () => Promise<unknown>> = {
    ia: () => new Anthropic({ apiKey: vars.ANTHROPIC_API_KEY ?? null, maxRetries: 0 }).models.retrieve(AGENT_MODEL),
    openai: () => new OpenAI({ apiKey: vars.OPENAI_API_KEY ?? '', maxRetries: 0 }).models.retrieve(OPENAI_MODEL),
    dataforseo: async () => {
      const res = await fetch('https://api.dataforseo.com/v3/appendix/user_data', {
        headers: { authorization: `Basic ${btoa(`${vars.DATAFORSEO_LOGIN}:${vars.DATAFORSEO_PASSWORD}`)}` }, signal: AbortSignal.timeout(15_000),
      });
      if (((await res.json()) as any).tasks?.[0]?.status_code !== 20000) throw new Error('recusada');
    },
    google: async () => {
      const res = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?address=S%C3%A3o+Paulo&key=${encodeURIComponent(vars.GOOGLE_API_KEY ?? '')}`,
        { signal: AbortSignal.timeout(15_000) });
      if (((await res.json()) as any).status !== 'OK') throw new Error('recusada');
    },
    // A real message, so the key and the sender are both proven. No falling back here.
    brevo: () => sendVia('brevo', vars, adminEmail, '000000'),
    sendgrid: () => sendVia('sendgrid', vars, adminEmail, '000000'),
  };
  return (service: Service) => (Object.hasOwn(tests, service) ? tests[service]() : Promise.reject(new Error('unknown')));
}
